import type { ContextUsage } from '../store';

type CanvasUpdateResult =
  | { ok: true; elements: Record<string, unknown>[] }
  | { ok: false; error: string };

interface UsageData {
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export function parseUsage(data: UsageData | null | undefined): ContextUsage | null {
  if (!data?.usage) return null;
  return {
    promptTokens: data.usage.prompt_tokens ?? 0,
    completionTokens: data.usage.completion_tokens ?? 0,
    totalTokens: data.usage.total_tokens ?? (data.usage.prompt_tokens ?? 0) + (data.usage.completion_tokens ?? 0),
  };
}

export function extractThinking(content: string, reasoning: string | null): { content: string; reasoning: string | null } {
  if (reasoning || !content.includes('<think>')) {
    return { content, reasoning };
  }

  const startIdx = content.indexOf('<think>');
  const endIdx = content.indexOf('</think>', startIdx + 7);
  if (endIdx !== -1) {
    return {
      reasoning: content.substring(startIdx + 7, endIdx).trim(),
      content: (content.substring(0, startIdx) + content.substring(endIdx + 8)).trim(),
    };
  }

  return {
    reasoning: content.substring(startIdx + 7).trim(),
    content: content.substring(0, startIdx).trim(),
  };
}

/**
 * Extract and parse the `json canvas_update` block from AI markdown response.
 * Returns a structured result with either parsed elements or an error message.
 */
export function extractCanvasUpdate(markdown: string): CanvasUpdateResult | null {
  const regex = /```json\s+canvas_update\s*([\s\S]*?)```/g;
  const allElements: Record<string, unknown>[] = [];
  let match;
  let foundAny = false;

  while ((match = regex.exec(markdown)) !== null) {
    if (!match[1]) continue;
    foundAny = true;
    try {
      const parsed: unknown = JSON.parse(match[1]);
      if (!Array.isArray(parsed)) {
        return { ok: false, error: 'canvas_update must be a JSON array, got: ' + typeof parsed };
      }
      allElements.push(...(parsed as Record<string, unknown>[]));
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      return { ok: false, error: `JSON parse error: ${message}` };
    }
  }

  if (!foundAny) return null; // No canvas_update block found — not an error
  return { ok: true, elements: allElements };
}

export function cleanAssistantResponse(text: string): string {
  const cleaned = text.replace(/```json\s+canvas_update\s*[\s\S]*?(```|$)/g, '\n\n> 🎨 **Canvas Updated**\n\n');
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}
