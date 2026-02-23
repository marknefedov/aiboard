import { useAppStore, type Message, type ContextUsage } from '../store';
import { buildMessagesPayload, extractThinking, parseUsage } from '../ai';
import type { AIProvider, AIResponse, SendMessageParams } from './types';

async function fetchOpenRouter(payload: any, apiKey: string) {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': window.location.origin,
      'X-Title': 'Collaborative SWE Arch Tool',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || 'Failed to fetch from OpenRouter');
  }

  return response;
}

export class OpenRouterProvider implements AIProvider {
  async sendMessage(params: SendMessageParams): Promise<AIResponse> {
    const { apiKey, model } = useAppStore.getState();

    if (!apiKey) {
      throw new Error('API key not configured.');
    }

    // Build file context prefix if files are attached
    const filePrefix = params.fileContexts?.length
      ? params.fileContexts.map(f =>
          `[Referenced File: ${f.path}]\n\`\`\`${f.language}\n${f.content}\n\`\`\``
        ).join('\n\n') + '\n\n'
      : '';

    const promptWithFiles = filePrefix + params.prompt;

    const messagesPayload = buildMessagesPayload(
      params.history,
      promptWithFiles,
      params.imageBase64,
      params.canvasJson,
      params.viewportContext,
      params.userImages,
    );

    const payload = {
      model,
      stream: !!params.onUpdate,
      messages: messagesPayload,
      temperature: 0.7,
    };

    const response = await fetchOpenRouter(payload, apiKey);

    let fullContent = "";
    let fullReasoning = "";
    let usage: ContextUsage | null = null;

    if (payload.stream && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.trim() === 'data: [DONE]') continue;
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
              const delta = data.choices[0]?.delta;
              if (delta) {
                if (delta.content) fullContent += delta.content;
                if (delta.reasoning) fullReasoning += delta.reasoning;

                if (params.onUpdate) {
                  params.onUpdate(extractThinking(fullContent, fullReasoning || null));
                }
              }
              usage = parseUsage(data) ?? usage;
            } catch {
              // Partial JSON or other parse error, ignore
            }
          }
        }
      }

      const result = extractThinking(fullContent, fullReasoning || null);
      return { ...result, usage };
    }

    // Non-streaming fallback
    const data = await response.json();
    const message = data.choices[0].message;
    usage = parseUsage(data);
    const result = extractThinking(message.content || "", message.reasoning || null);
    return { ...result, usage };
  }

  async retryMessage(history: Message[], errorDetail: string): Promise<AIResponse> {
    const { apiKey, model } = useAppStore.getState();

    if (!apiKey) {
      throw new Error('API key not configured.');
    }

    const messages = buildMessagesPayload(
      history,
      `Your previous canvas_update JSON was malformed and could not be applied. Error: ${errorDetail}\n\nPlease re-output ONLY the corrected \`\`\`json canvas_update\`\`\` block. Do not repeat your explanation — just the fixed JSON.`,
      null,
      null,
      null
    );

    const payload = {
      model,
      stream: false,
      messages,
      temperature: 0.3,
    };

    const response = await fetchOpenRouter(payload, apiKey);

    const data = await response.json();
    const message = data.choices[0].message;
    const usage = parseUsage(data);
    const result = extractThinking(message.content || "", message.reasoning || null);
    return { ...result, usage };
  }

  async getContextLimit(): Promise<number | null> {
    const { apiKey, model } = useAppStore.getState();
    if (!apiKey || !model) return null;
    try {
      const response = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });
      if (!response.ok) return null;
      const data = await response.json();
      const found = data.data?.find((m: any) => m.id === model);
      return found?.context_length ?? null;
    } catch {
      return null;
    }
  }
}
