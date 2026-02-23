import { type Message, type ContextUsage } from '../store';
import { extractThinking, parseUsage } from '../utils/aiParsing';
import { SYSTEM_PROMPT } from '../prompt';
import { formatFileContexts, type IAIProvider, type AIResponse, type SendMessageParams, type ProviderConfig } from './types';

type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail: string } };

type OpenRouterMessage = {
  role: string;
  content: string | MessagePart[];
};

interface OpenRouterPayload {
  model: string;
  stream: boolean;
  messages: OpenRouterMessage[];
  temperature: number;
}

/** Build the OpenRouter messages array from conversation history */
function buildMessagesPayload(
  history: Message[],
  currentPrompt: string | null,
  imageBase64: string | null,
  canvasJson: string | null,
  viewportContext: string | null,
  userImages?: string[],
): OpenRouterMessage[] {
  const messages: OpenRouterMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  for (const msg of history) {
    if (msg.role === 'user') {
      const parts: MessagePart[] = [
        { type: 'text', text: msg.content },
      ];
      if (msg.metadata?.imageBase64) {
        parts.push({
          type: 'image_url',
          image_url: { url: msg.metadata.imageBase64, detail: 'low' },
        });
      }
      if (msg.metadata?.userImages) {
        for (const img of msg.metadata.userImages) {
          parts.push({
            type: 'image_url',
            image_url: { url: img, detail: 'low' },
          });
        }
      }
      messages.push({ role: 'user', content: parts });
    } else {
      messages.push({ role: 'assistant', content: msg.metadata?.rawContent || msg.content });
    }
  }

  if (currentPrompt !== null) {
    const currentParts: MessagePart[] = [
      { type: 'text', text: currentPrompt },
    ];

    if (canvasJson) {
      currentParts.push({ type: 'text', text: `\n\n[System Context: Current Canvas JSON]\n\`\`\`json\n${canvasJson}\n\`\`\`` });
    }
    if (viewportContext) {
      currentParts.push({ type: 'text', text: viewportContext });
    }
    if (imageBase64) {
      currentParts.push({
        type: 'image_url',
        image_url: { url: imageBase64, detail: 'auto' },
      });
    }
    if (userImages) {
      for (const img of userImages) {
        currentParts.push({
          type: 'image_url',
          image_url: { url: img, detail: 'auto' },
        });
      }
    }

    messages.push({ role: 'user', content: currentParts });
  }

  return messages;
}

async function fetchOpenRouter(payload: OpenRouterPayload, apiKey: string) {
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

export class OpenRouterProvider implements IAIProvider {
  async sendMessage(params: SendMessageParams, config: ProviderConfig): Promise<AIResponse> {
    const { apiKey, model } = config;

    if (!apiKey) {
      throw new Error('API key not configured.');
    }

    // Build file context prefix if files are attached
    const filePrefix = params.fileContexts?.length
      ? formatFileContexts(params.fileContexts) + '\n\n'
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

  async retryMessage(history: Message[], malformedResponse: string, errorDetail: string, config: ProviderConfig): Promise<AIResponse> {
    const { apiKey, model } = config;

    if (!apiKey) {
      throw new Error('API key not configured.');
    }

        const historyWithMalformed = [
      ...history,
      { role: "assistant" as const, content: malformedResponse, metadata: { rawContent: malformedResponse } }
    ];

    const messages = buildMessagesPayload(
      historyWithMalformed,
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

  async getContextLimit(config: ProviderConfig): Promise<number | null> {
    const { apiKey, model } = config;
    if (!apiKey || !model) return null;
    try {
      const response = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });
      if (!response.ok) return null;
      const data = await response.json();
      const found = data.data?.find((m: { id: string; context_length?: number }) => m.id === model);
      return found?.context_length ?? null;
    } catch {
      return null;
    }
  }
}
