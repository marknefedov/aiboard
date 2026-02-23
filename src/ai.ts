import { useAppStore, type Message } from './store';
import { SYSTEM_PROMPT } from './prompt';

function extractThinking(content: string, reasoning: string | null) {
  if (!reasoning && content.includes('<think>')) {
    const thinkMatch = content.match(/<think>([\s\S]*?)(?:<\/think>|$)/);
    if (thinkMatch) {
      return {
        reasoning: thinkMatch[1].trim(),
        content: content.replace(/<think>[\s\S]*?(?:<\/think>|$)/, '').trim()
      };
    }
  }
  return { content, reasoning };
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
function buildMessagesPayload(
  history: Message[],
  currentPrompt: string,
  imageBase64: string | null,
  canvasJson: string,
  viewportContext: string,
  userImages?: string[],
): any[] {
  const messages: any[] = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  // Add conversation history (exclude the current user message which was already added to store)
  // We skip the last message since it's the current prompt we're about to send
  const pastMessages = history.slice(0, -1);

  for (const msg of pastMessages) {
    if (msg.role === 'user') {
      const parts: any[] = [
        { type: 'text', text: msg.content },
      ];
      // Include stored canvas snapshot image if available
      if (msg.imageBase64) {
        parts.push({
          type: 'image_url',
          image_url: { url: msg.imageBase64, detail: 'low' } // 'low' for history to save tokens
        });
      }
      // Include user-attached images from history
      if (msg.userImages) {
        for (const img of msg.userImages) {
          parts.push({
            type: 'image_url',
            image_url: { url: img, detail: 'low' }
          });
        }
      }
      messages.push({ role: 'user', content: parts });
    } else {
      // For assistant messages, use rawContent (includes canvas_update blocks) so AI knows what it drew
      messages.push({ role: 'assistant', content: msg.rawContent || msg.content });
    }
  }

  // Build current user message with full-detail image + canvas JSON + viewport
  const currentParts: any[] = [
    { type: 'text', text: currentPrompt },
    { type: 'text', text: `\n\n[System Context: Current Canvas JSON]\n\`\`\`json\n${canvasJson}\n\`\`\`` },
  ];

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

  return messages;
}

export async function askOpenRouter(
  prompt: string,
  imageBase64: string | null,
  canvasJson: string,
  viewportContext: string,
  history: Message[],
  onUpdate?: (chunk: { content: string; reasoning: string | null }) => void,
  userImages?: string[],
): Promise<{ content: string; reasoning: string | null }> {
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

  let fullContent = "";
  let fullReasoning = "";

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
          } catch (e) {
            // Partial JSON or other parse error, ignore
          }
        }
      }
    }
    
    return extractThinking(fullContent, fullReasoning || null);
  }

  // Non-streaming fallback
  const data = await response.json();
  const message = data.choices[0].message;
  return extractThinking(message.content || "", message.reasoning || null);
}

/**
 * Send a retry/correction request to the AI when canvas_update JSON was malformed.
 * This is a non-streaming, single-turn correction that asks the AI to fix its output.
 */
export async function askOpenRouterRetry(
  history: Message[],
  errorDetail: string,
): Promise<{ content: string; reasoning: string | null }> {
  const { apiKey, model } = useAppStore.getState();

  if (!apiKey) {
    throw new Error('API key not configured.');
  }

  const messages: any[] = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  // Include full history for context
  for (const msg of history) {
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: msg.content });
    } else {
      messages.push({ role: 'assistant', content: msg.rawContent || msg.content });
    }
  }

  // Add the correction request
  messages.push({
    role: 'user',
    content: `Your previous canvas_update JSON was malformed and could not be applied. Error: ${errorDetail}\n\nPlease re-output ONLY the corrected \`\`\`json canvas_update\`\`\` block. Do not repeat your explanation — just the fixed JSON.`
  });

  const payload = {
    model,
    stream: false,
    messages,
    temperature: 0.3, // Lower temperature for correction attempts
  };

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
    throw new Error(errorData.error?.message || 'Retry request failed');
  }

  const data = await response.json();
  const message = data.choices[0].message;
  return extractThinking(message.content || "", message.reasoning || null);
}
