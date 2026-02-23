import { useAppStore, type Message, type ContextUsage } from './store';
import { SYSTEM_PROMPT } from './prompt';

export interface AIResponse {
  content: string;
  reasoning: string | null;
  usage: ContextUsage | null;
}

/** Fetch context length for the current model from OpenRouter */
export async function fetchModelContextLength(apiKey: string, modelId: string): Promise<number | null> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    if (!response.ok) return null;
    const data = await response.json();
    const model = data.data?.find((m: any) => m.id === modelId);
    return model?.context_length ?? null;
  } catch {
    return null;
  }
}

export function parseUsage(data: any): ContextUsage | null {
  if (!data?.usage) return null;
  return {
    promptTokens: data.usage.prompt_tokens ?? 0,
    completionTokens: data.usage.completion_tokens ?? 0,
    totalTokens: data.usage.total_tokens ?? (data.usage.prompt_tokens ?? 0) + (data.usage.completion_tokens ?? 0),
  };
}

export function extractThinking(content: string, reasoning: string | null) {
  if (reasoning || !content.includes('<think>')) {
    return { content, reasoning };
  }

  const startIdx = content.indexOf('<think>');
  const endIdx = content.indexOf('</think>', startIdx + 7);
  if (endIdx !== -1) {
    return {
      reasoning: content.substring(startIdx + 7, endIdx).trim(),
      content: (content.substring(0, startIdx) + content.substring(endIdx + 8)).trim()
    };
  }
  
  return {
    reasoning: content.substring(startIdx + 7).trim(),
    content: content.substring(0, startIdx).trim()
  };
}

/** Convert a Blob to a base64 data URL string */
export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** Build the OpenRouter messages array from conversation history */
export function buildMessagesPayload(
  history: Message[],
  currentPrompt: string | null,
  imageBase64: string | null,
  canvasJson: string | null,
  viewportContext: string | null,
  userImages?: string[],
): any[] {
  const messages: any[] = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  for (const msg of history) {
    if (msg.role === 'user') {
      const parts: any[] = [
        { type: 'text', text: msg.content },
      ];
      // Include stored canvas snapshot image if available
      if (msg.metadata?.imageBase64) {
        parts.push({
          type: 'image_url',
          image_url: { url: msg.metadata.imageBase64, detail: 'low' } // 'low' for history to save tokens
        });
      }
      // Include user-attached images from history
      if (msg.metadata?.userImages) {
        for (const img of msg.metadata.userImages) {
          parts.push({
            type: 'image_url',
            image_url: { url: img, detail: 'low' }
          });
        }
      }
      messages.push({ role: 'user', content: parts });
    } else {
      // For assistant messages, use rawContent (includes canvas_update blocks) so AI knows what it drew
      messages.push({ role: 'assistant', content: msg.metadata?.rawContent || msg.content });
    }
  }

  // Build current user message with full-detail image + canvas JSON + viewport
  if (currentPrompt !== null) {
    const currentParts: any[] = [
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
        image_url: { url: imageBase64, detail: 'auto' }
      });
    }

    // Include current user-attached images at full detail
    if (userImages) {
      for (const img of userImages) {
        currentParts.push({
          type: 'image_url',
          image_url: { url: img, detail: 'auto' }
        });
      }
    }

    messages.push({ role: 'user', content: currentParts });
  }

  return messages;
}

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

export async function askOpenRouter(
  prompt: string,
  imageBase64: string | null,
  canvasJson: string,
  viewportContext: string,
  history: Message[],
  onUpdate?: (chunk: { content: string; reasoning: string | null }) => void,
  userImages?: string[],
): Promise<AIResponse> {
  const { apiKey, model } = useAppStore.getState();

  if (!apiKey) {
    throw new Error('API key not configured.');
  }

  const messagesPayload = buildMessagesPayload(history, prompt, imageBase64, canvasJson, viewportContext, userImages);

  const payload = {
    model,
    stream: !!onUpdate,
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
              
              if (onUpdate) {
                onUpdate(extractThinking(fullContent, fullReasoning || null));
              }
            }
            // Capture usage from the final chunk (OpenRouter includes it on the last event)
            usage = parseUsage(data) ?? usage;
          } catch (e) {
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

/**
 * Send a retry/correction request to the AI when canvas_update JSON was malformed.
 * This is a non-streaming, single-turn correction that asks the AI to fix its output.
 */
export async function askOpenRouterRetry(
  history: Message[],
  errorDetail: string,
): Promise<AIResponse> {
  const { apiKey, model } = useAppStore.getState();

  if (!apiKey) {
    throw new Error('API key not configured.');
  }

  // Use the shared payload builder, passing the error as the new prompt without visual context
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
    temperature: 0.3, // Lower temperature for correction attempts
  };

  const response = await fetchOpenRouter(payload, apiKey);

  const data = await response.json();
  const message = data.choices[0].message;
  const usage = parseUsage(data);
  const result = extractThinking(message.content || "", message.reasoning || null);
  return { ...result, usage };
}
