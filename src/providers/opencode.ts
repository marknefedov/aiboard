import { useAppStore, type Message, type ContextUsage } from '../store';
import { SYSTEM_PROMPT } from '../prompt';
import { extractThinking } from '../ai';
import type { AIProvider, AIResponse, SendMessageParams } from './types';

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

export class OpenCodeProvider implements AIProvider {
  private sessionId: string | null = null;

  private getServerUrl(): string {
    return useAppStore.getState().opencodeServerUrl || 'http://localhost:4096';
  }

  private async ensureSession(): Promise<string> {
    if (this.sessionId) return this.sessionId;

    const serverUrl = this.getServerUrl();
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

  async sendMessage(params: SendMessageParams): Promise<AIResponse> {
    const serverUrl = this.getServerUrl();
    const { opencodeModel } = useAppStore.getState();

    if (!opencodeModel) {
      throw new Error('No OpenCode model selected. Please configure a model in Settings.');
    }

    // Parse provider/model from the combined ID (e.g. "anthropic/claude-sonnet-4")
    const [providerID, ...modelParts] = opencodeModel.split('/');
    const modelID = modelParts.join('/');

    const sessionId = await this.ensureSession();

    // Build text parts array
    const parts: any[] = [];

    // Add system prompt as context-only text
    parts.push({ type: 'text' as const, text: `[System Instructions]\n${SYSTEM_PROMPT}` });

    // Add file contexts if any
    if (params.fileContexts?.length) {
      const fileBlock = params.fileContexts
        .map(f => `[Referenced File: ${f.path}]\n\`\`\`${f.language}\n${f.content}\n\`\`\``)
        .join('\n\n');
      parts.push({ type: 'text' as const, text: fileBlock });
    }

    // Add canvas JSON context
    if (params.canvasJson) {
      parts.push({
        type: 'text' as const,
        text: `\n\n[System Context: Current Canvas JSON]\n\`\`\`json\n${params.canvasJson}\n\`\`\``,
      });
    }

    // Add viewport context
    if (params.viewportContext) {
      parts.push({ type: 'text' as const, text: params.viewportContext });
    }

    // Add canvas screenshot as file part
    if (params.imageBase64) {
      parts.push({
        type: 'file' as const,
        mime: 'image/png',
        filename: 'canvas-screenshot.png',
        url: params.imageBase64,
      });
    }

    // Add user-attached images
    if (params.userImages?.length) {
      for (const img of params.userImages) {
        parts.push({
          type: 'file' as const,
          mime: 'image/png',
          filename: 'user-image.png',
          url: img,
        });
      }
    }

    // Add the user prompt
    parts.push({ type: 'text' as const, text: params.prompt });

    if (params.onUpdate) {
      // Streaming path: use prompt_async + SSE events
      return this.sendStreamingMessage(serverUrl, sessionId, providerID, modelID, parts, params.onUpdate);
    }

    // Non-streaming path: use synchronous prompt
    const res = await fetch(`${serverUrl}/session/${sessionId}/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: { providerID, modelID },
        system: SYSTEM_PROMPT,
        parts: [{ type: 'text', text: this.buildFullPrompt(params) }],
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
    let responseUsage: ContextUsage | null = null;
    if (info?.tokens) {
      responseUsage = {
        promptTokens: info.tokens.input ?? 0,
        completionTokens: info.tokens.output ?? 0,
        totalTokens: (info.tokens.input ?? 0) + (info.tokens.output ?? 0),
      };
    }

    const result = extractThinking(textContent, reasoningContent || null);
    return { ...result, usage: responseUsage };
  }

  private async sendStreamingMessage(
    serverUrl: string,
    sessionId: string,
    providerID: string,
    modelID: string,
    parts: any[],
    onUpdate: (chunk: { content: string; reasoning: string | null }) => void,
  ): Promise<AIResponse> {
    // Start SSE event listener BEFORE sending the prompt
    const eventSource = new EventSource(`${serverUrl}/event`);

    let fullContent = '';
    let fullReasoning = '';
    let usage: ContextUsage | null = null;
    let assistantMessageId: string | null = null;
    let resolvePromise: (value: AIResponse) => void;
    let rejectPromise: (reason: any) => void;

    const promise = new Promise<AIResponse>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

    const cleanup = () => {
      eventSource.close();
    };

    eventSource.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        const payload = parsed.payload ?? parsed;

        // Handle message part updates (streaming text/reasoning)
        if (payload.type === 'message.part.updated') {
          const part = payload.properties?.part;
          if (!part) return;

          // Only process parts for our session
          if (part.sessionID !== sessionId) return;

          if (part.type === 'text') {
            fullContent = part.text || '';
            const result = extractThinking(fullContent, fullReasoning || null);
            onUpdate(result);
          } else if (part.type === 'reasoning') {
            fullReasoning = part.text || '';
            const result = extractThinking(fullContent, fullReasoning || null);
            onUpdate(result);
          }
        }

        // Handle message completion
        if (payload.type === 'message.updated') {
          const info = payload.properties?.info;
          if (!info || info.sessionID !== sessionId || info.role !== 'assistant') return;
          assistantMessageId = info.id;

          if (info.tokens) {
            usage = {
              promptTokens: info.tokens.input ?? 0,
              completionTokens: info.tokens.output ?? 0,
              totalTokens: (info.tokens.input ?? 0) + (info.tokens.output ?? 0),
            };
          }

          // Check if the message is complete (has time.completed)
          if (info.time?.completed) {
            cleanup();
            const result = extractThinking(fullContent, fullReasoning || null);
            resolvePromise({ ...result, usage });
          }
        }

        // Handle session idle (another signal that processing is done)
        if (payload.type === 'session.idle') {
          if (payload.properties?.sessionID === sessionId && assistantMessageId) {
            cleanup();
            const result = extractThinking(fullContent, fullReasoning || null);
            resolvePromise({ ...result, usage });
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
      } catch {
        // Ignore JSON parse errors from SSE
      }
    };

    eventSource.onerror = () => {
      cleanup();
      // If we already have content, resolve with what we have
      if (fullContent) {
        const result = extractThinking(fullContent, fullReasoning || null);
        resolvePromise!({ ...result, usage });
      } else {
        rejectPromise!(new Error('Lost connection to OpenCode server'));
      }
    };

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
      if (fullContent) {
        const result = extractThinking(fullContent, fullReasoning || null);
        resolvePromise!({ ...result, usage });
      } else {
        rejectPromise!(new Error('OpenCode request timed out'));
      }
    }, 300_000);

    return promise.finally(() => clearTimeout(timeout));
  }

  private buildFullPrompt(params: SendMessageParams): string {
    let prompt = '';

    if (params.fileContexts?.length) {
      prompt += params.fileContexts
        .map(f => `[Referenced File: ${f.path}]\n\`\`\`${f.language}\n${f.content}\n\`\`\``)
        .join('\n\n') + '\n\n';
    }

    if (params.canvasJson) {
      prompt += `\n\n[System Context: Current Canvas JSON]\n\`\`\`json\n${params.canvasJson}\n\`\`\``;
    }

    if (params.viewportContext) {
      prompt += `\n${params.viewportContext}`;
    }

    prompt += `\n\n${params.prompt}`;
    return prompt;
  }

  async retryMessage(history: Message[], errorDetail: string): Promise<AIResponse> {
    const retryPrompt = `Your previous canvas_update JSON was malformed and could not be applied. Error: ${errorDetail}\n\nPlease re-output ONLY the corrected \`\`\`json canvas_update\`\`\` block. Do not repeat your explanation — just the fixed JSON.`;

    return this.sendMessage({
      prompt: retryPrompt,
      imageBase64: null,
      canvasJson: '',
      viewportContext: '',
      history,
    });
  }

  async getContextLimit(): Promise<number | null> {
    const { opencodeModel, opencodeServerUrl } = useAppStore.getState();
    if (!opencodeModel) return null;

    try {
      const data = await fetchOpenCodeModels(opencodeServerUrl || 'http://localhost:4096');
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
