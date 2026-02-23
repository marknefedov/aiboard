import { type Message, type ContextUsage } from '../store';
import { SYSTEM_PROMPT } from '../prompt';
import { extractThinking } from '../utils/aiParsing';
import { formatFileContexts, parseOpenCodeTokens, type AIProvider, type AIResponse, type SendMessageParams, type ProviderConfig } from './types';

/**
 * OpenCode provider that connects to a locally-running `opencode serve` instance.
 * Uses raw fetch against the documented REST API for browser compatibility.
 */

interface OpenCodeModel {
  id: string;
  providerID: string;
  name: string;
  limit: {
    context: number;
    output: number;
  };
}

/** Fetch available providers and models from the OpenCode server */
export async function fetchOpenCodeModels(serverUrl: string): Promise<{
  providers: { id: string; name: string; models: Record<string, OpenCodeModel> }[];
  connected: string[];
}> {
  const res = await fetch(`${serverUrl}/provider`, {
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`OpenCode server error: ${res.status}`);
  const data = await res.json();
  return {
    providers: data.all ?? [],
    connected: data.connected ?? [],
  };
}

/** Check server health */
export async function checkOpenCodeHealth(serverUrl: string): Promise<{ healthy: boolean; version: string } | null> {
  try {
    const res = await fetch(`${serverUrl}/global/health`, {
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Search files in the OpenCode project */
export async function searchOpenCodeFiles(
  serverUrl: string,
  query: string,
  limit = 20,
): Promise<string[]> {
  const params = new URLSearchParams({ query, limit: String(limit) });
  const res = await fetch(`${serverUrl}/find/file?${params}`, {
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) return [];
  return await res.json();
}

/** Read a file from the OpenCode project */
export async function readOpenCodeFile(
  serverUrl: string,
  path: string,
): Promise<{ content: string; type: string } | null> {
  const params = new URLSearchParams({ path });
  const res = await fetch(`${serverUrl}/file/content?${params}`, {
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return { content: data.content ?? '', type: data.type ?? 'text' };
}

type OpenCodePart =
  | { type: 'text'; text: string }
  | { type: 'file'; mime: string; filename: string; url: string };

export class OpenCodeProvider implements AIProvider {
  private sessionId: string | null = null;

  private getServerUrl(config: ProviderConfig): string {
    return config.opencodeServerUrl || 'http://localhost:4096';
  }

  private async ensureSession(config: ProviderConfig): Promise<string> {
    if (this.sessionId) return this.sessionId;

    const serverUrl = this.getServerUrl(config);
    const res = await fetch(`${serverUrl}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'ResearchAI Architecture Session' }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Failed to create OpenCode session: ${err?.data?.message || res.status}`);
    }
    const session = await res.json();
    this.sessionId = session.id;
    return session.id;
  }

  resetSession(): void {
    this.sessionId = null;
  }

  async sendMessage(params: SendMessageParams, config: ProviderConfig): Promise<AIResponse> {
    const serverUrl = this.getServerUrl(config);
    const { opencodeModel } = config;

    if (!opencodeModel) {
      throw new Error('No OpenCode model selected. Please configure a model in Settings.');
    }

    // Parse provider/model from the combined ID (e.g. "anthropic/claude-sonnet-4")
    const [providerID, ...modelParts] = opencodeModel.split('/');
    const modelID = modelParts.join('/');

    const sessionId = await this.ensureSession(config);

    // Build text parts array
    const parts: OpenCodePart[] = [];

    // Add system prompt as context-only text
    parts.push({ type: 'text', text: `[System Instructions]\n${SYSTEM_PROMPT}` });

    // Add file contexts if any
    if (params.fileContexts?.length) {
      parts.push({ type: 'text', text: formatFileContexts(params.fileContexts) });
    }

    // Add canvas JSON context
    if (params.canvasJson) {
      parts.push({
        type: 'text',
        text: `\n\n[System Context: Current Canvas JSON]\n\`\`\`json\n${params.canvasJson}\n\`\`\``,
      });
    }

    // Add viewport context
    if (params.viewportContext) {
      parts.push({ type: 'text', text: params.viewportContext });
    }

    // Add canvas screenshot as file part
    if (params.imageBase64) {
      parts.push({
        type: 'file',
        mime: params.imageBase64.split(';')[0].split(':')[1] || 'image/jpeg',
        filename: 'canvas-screenshot.jpg',
        url: params.imageBase64,
      });
    }

    // Add user-attached images
    if (params.userImages?.length) {
      for (let i = 0; i < params.userImages.length; i++) {
        const img = params.userImages[i];
        parts.push({
          type: 'file',
          mime: img.split(';')[0].split(':')[1] || 'image/jpeg',
          filename: `user-image-${i}.jpg`,
          url: img,
        });
      }
    }

    // Add the user prompt
    parts.push({ type: 'text', text: params.prompt });

    if (params.onUpdate) {
      // Streaming path: use prompt_async + SSE events
      return this.sendStreamingMessage(serverUrl, sessionId, providerID, modelID, parts, params.onUpdate);
    }

    // Non-streaming path: reuse the same parts array
    const res = await fetch(`${serverUrl}/session/${sessionId}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: { providerID, modelID },
        system: SYSTEM_PROMPT,
        parts,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenCode error: ${err?.data?.message || err?.errors?.[0]?.message || res.status}`);
    }

    const data = await res.json();

    // Extract text content from the response parts
    const responseParts = data.parts ?? [];
    let textContent = '';
    let reasoningContent = '';
    for (const p of responseParts) {
      if (p.type === 'text') textContent += p.text ?? '';
      if (p.type === 'reasoning') reasoningContent += p.text ?? '';
    }

    const info = data.info;
    const responseUsage = info?.tokens ? parseOpenCodeTokens(info.tokens) : null;

    const result = extractThinking(textContent, reasoningContent || null);
    return { ...result, usage: responseUsage };
  }

  private async sendStreamingMessage(
    serverUrl: string,
    sessionId: string,
    providerID: string,
    modelID: string,
    parts: OpenCodePart[],
    onUpdate: (chunk: { content: string; reasoning: string | null }) => void,
  ): Promise<AIResponse> {
    const textParts = new Map<string, string>();
    const reasoningParts = new Map<string, string>();
    const toolParts = new Map<string, { tool: string; title?: string; status: string }>();
    const messageRoles = new Map<string, string>(); // messageID -> role
    
    // Store parts temporarily until we know their message's role
    const pendingTextParts = new Map<string, { id: string; messageID: string; text: string }>();
    const pendingReasoningParts = new Map<string, { id: string; messageID: string; text: string }>();
    const pendingToolParts = new Map<string, { id: string; messageID: string; tool: string; title?: string; status: string }>();

    let usage: ContextUsage | null = null;
    let assistantMessageId: string | null = null;
    let resolvePromise: (value: AIResponse) => void;
    let rejectPromise: (reason: Error) => void;

    const promise = new Promise<AIResponse>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

    const abortController = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    const cleanup = () => {
      abortController.abort();
      if (reader) reader.cancel().catch(() => {});
    };

    /** Combine all text parts in insertion order, with tool status interleaved. */
    const getFullContent = (): string => {
      const texts = Array.from(textParts.values());
      // Append a summary line for any actively running tools
      const activeTools = Array.from(toolParts.values())
        .filter(t => t.status === 'pending' || t.status === 'running');
      if (activeTools.length > 0) {
        const toolLines = activeTools
          .map(t => `*Running: ${t.title || t.tool}...*`)
          .join('\n');
        texts.push(toolLines);
      }
      return texts.join('\n\n');
    };

    const getFullReasoning = (): string => {
      return Array.from(reasoningParts.values()).join('\n\n');
    };

    const buildUpdate = () => {
      const content = getFullContent();
      const reasoning = getFullReasoning();
      return extractThinking(content, reasoning || null);
    };

    const processPart = (partID: string, messageID: string, type: 'text' | 'reasoning' | 'tool', data: any) => {
      const role = messageRoles.get(messageID);
      if (role === 'assistant') {
        let updated = false;
        if (type === 'text') {
          textParts.set(partID, data.text || '');
          updated = true;
        } else if (type === 'reasoning') {
          reasoningParts.set(partID, data.text || '');
          updated = true;
        } else if (type === 'tool') {
          toolParts.set(partID, data);
          if (data.status === 'completed' || data.status === 'error') {
            toolParts.delete(partID);
          }
          updated = true;
        }
        if (updated) onUpdate(buildUpdate());
      } else if (!role) {
        // Buffer until we know the role
        if (type === 'text') pendingTextParts.set(partID, { id: partID, messageID, text: data.text || '' });
        else if (type === 'reasoning') pendingReasoningParts.set(partID, { id: partID, messageID, text: data.text || '' });
        else if (type === 'tool') pendingToolParts.set(partID, { id: partID, messageID, ...data });
      }
    };

    const flushPendingParts = (messageID: string) => {
      const role = messageRoles.get(messageID);
      if (role === 'assistant') {
        let updated = false;
        for (const [partID, p] of Array.from(pendingTextParts.entries())) {
          if (p.messageID === messageID) {
            textParts.set(partID, p.text);
            pendingTextParts.delete(partID);
            updated = true;
          }
        }
        for (const [partID, p] of Array.from(pendingReasoningParts.entries())) {
          if (p.messageID === messageID) {
            reasoningParts.set(partID, p.text);
            pendingReasoningParts.delete(partID);
            updated = true;
          }
        }
        for (const [partID, p] of Array.from(pendingToolParts.entries())) {
          if (p.messageID === messageID) {
            toolParts.set(partID, p);
            if (p.status === 'completed' || p.status === 'error') {
              toolParts.delete(partID);
            }
            pendingToolParts.delete(partID);
            updated = true;
          }
        }
        if (updated) onUpdate(buildUpdate());
      } else {
        // Discard pending parts for non-assistant messages
        for (const [partID, p] of Array.from(pendingTextParts.entries())) {
          if (p.messageID === messageID) pendingTextParts.delete(partID);
        }
        for (const [partID, p] of Array.from(pendingReasoningParts.entries())) {
          if (p.messageID === messageID) pendingReasoningParts.delete(partID);
        }
        for (const [partID, p] of Array.from(pendingToolParts.entries())) {
          if (p.messageID === messageID) pendingToolParts.delete(partID);
        }
      }
    };

    const handlePayload = (payload: any) => {
      // Handle message completion and role discovery
      if (payload.type === 'message.updated') {
        const info = payload.properties?.info;
        if (!info || info.sessionID !== sessionId) return;
        
        if (!messageRoles.has(info.id)) {
          messageRoles.set(info.id, info.role);
          flushPendingParts(info.id);
        }
        
        if (info.role === 'assistant') {
          assistantMessageId = info.id;
          if (info.tokens) usage = parseOpenCodeTokens(info.tokens);
          if (info.time?.completed) {
            cleanup();
            toolParts.clear();
            resolvePromise({ ...buildUpdate(), usage });
          }
        }
      }

      // Handle message part updates (streaming text/reasoning/tool)
      if (payload.type === 'message.part.updated') {
        const part = payload.properties?.part;
        if (!part || part.sessionID !== sessionId) return;

        if (part.type === 'text') {
          processPart(part.id, part.messageID, 'text', { text: part.text });
        } else if (part.type === 'reasoning') {
          processPart(part.id, part.messageID, 'reasoning', { text: part.text });
        } else if (part.type === 'tool') {
          const state = part.state;
          const status: string = state?.status || 'pending';
          const title: string | undefined = state?.title;
          processPart(part.id, part.messageID, 'tool', { tool: part.tool, title, status });
        }
      }

      // Handle session idle (another signal that processing is done)
      if (payload.type === 'session.idle') {
        if (payload.properties?.sessionID === sessionId && assistantMessageId) {
          cleanup();
          toolParts.clear();
          resolvePromise({ ...buildUpdate(), usage });
        }
      }

      // Handle errors
      if (payload.type === 'session.error') {
        if (payload.properties?.sessionID === sessionId) {
          cleanup();
          const errData = payload.properties?.error;
          rejectPromise(new Error(errData?.data?.message || 'OpenCode session error'));
        }
      }
    };

    const handleError = (err?: Error) => {
      cleanup();
      const content = getFullContent();
      // If we already have content, resolve with what we have
      if (content) {
        toolParts.clear();
        resolvePromise!({ ...buildUpdate(), usage });
      } else {
        rejectPromise!(err || new Error('Lost connection to OpenCode server'));
      }
    };

    // Start SSE event listener BEFORE sending the prompt using fetch to handle large payloads
    const startSSE = async () => {
      try {
        const res = await fetch(`${serverUrl}/event`, { signal: abortController.signal });
        if (!res.ok) throw new Error(`Failed to connect to SSE: ${res.status}`);
        if (!res.body) throw new Error('No SSE body');

        reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (line.trim() === '') continue;
            if (line.startsWith('data: ')) {
              const dataStr = line.slice(6).trim();
              if (!dataStr) continue;
              try {
                const parsed = JSON.parse(dataStr);
                const payload = parsed.payload ?? parsed;
                handlePayload(payload);
              } catch {
                // Ignore JSON parse errors from partial or malformed SSE chunks
              }
            }
          }
        }
      } catch (err: any) {
        if (err.name === 'AbortError') return;
        handleError(err);
      }
    };

    // We don't await startSSE() because it runs until the stream closes
    startSSE();

    // Now fire the async prompt
    const res = await fetch(`${serverUrl}/session/${sessionId}/prompt_async`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: { providerID, modelID },
        parts,
      }),
    });

    if (!res.ok) {
      cleanup();
      const err = await res.json().catch(() => ({}));
      throw new Error(`OpenCode error: ${err?.data?.message || err?.errors?.[0]?.message || res.status}`);
    }

    // Set a timeout fallback (5 minutes)
    const timeout = setTimeout(() => {
      cleanup();
      const content = getFullContent();
      if (content) {
        toolParts.clear();
        resolvePromise!({ ...buildUpdate(), usage });
      } else {
        rejectPromise!(new Error('OpenCode request timed out'));
      }
    }, 300_000);

    return promise.finally(() => clearTimeout(timeout));
  }

  async retryMessage(history: Message[], malformedResponse: string, errorDetail: string, config: ProviderConfig): Promise<AIResponse> {
    const retryPrompt = `Your previous canvas_update JSON was malformed:
${malformedResponse}

Error. Error: ${errorDetail}\n\nPlease re-output ONLY the corrected \`\`\`json canvas_update\`\`\` block. Do not repeat your explanation — just the fixed JSON.`;

    return this.sendMessage({
      prompt: retryPrompt,
      imageBase64: null,
      canvasJson: '',
      viewportContext: '',
      history,
    }, config);
  }

  async getContextLimit(config: ProviderConfig): Promise<number | null> {
    const { opencodeModel } = config;
    if (!opencodeModel) return null;

    try {
      const serverUrl = this.getServerUrl(config);
      const data = await fetchOpenCodeModels(serverUrl);
      for (const provider of data.providers) {
        for (const [, model] of Object.entries(provider.models)) {
          const fullId = `${provider.id}/${model.id}`;
          if (fullId === opencodeModel) {
            return model.limit?.context ?? null;
          }
        }
      }
      return null;
    } catch {
      return null;
    }
  }
}
