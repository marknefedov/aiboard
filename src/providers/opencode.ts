import { extractThinking } from '../utils/aiParsing';
import { type Message } from '../store';
import { SYSTEM_PROMPT } from '../prompt';
import { SSEClient } from '../infrastructure/SSEClient';
import { formatFileContexts, parseOpenCodeTokens, type IAIProvider, type AIResponse, type ActivityItem, type SendMessageParams, type ProviderConfig } from './types';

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

export class OpenCodeProvider implements IAIProvider {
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
    onUpdate: (chunk: { content: string; reasoning: string | null; activities?: ActivityItem[] }) => void,
  ): Promise<AIResponse> {
    return new Promise<AIResponse>((resolve, reject) => {
      const sseClient = new SSEClient(sessionId, onUpdate, resolve, reject);

      sseClient.start(serverUrl);

      fetch(`${serverUrl}/session/${sessionId}/prompt_async`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: { providerID, modelID },
          parts,
        }),
      }).then(async (res) => {
        if (!res.ok) {
          sseClient.cleanup();
          const err = await res.json().catch(() => ({}));
          reject(new Error(`OpenCode error: ${err?.data?.message || err?.errors?.[0]?.message || res.status}`));
        }
      }).catch((err) => {
        sseClient.cleanup();
        reject(err);
      });

      // Timeout
      setTimeout(() => {
        sseClient.handleError(new Error('OpenCode request timed out'));
      }, 300_000);
    });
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
