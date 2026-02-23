export type CanvasUpdateResult =
  | { ok: true; elements: any[] }
  | { ok: false; error: string };

/**
 * Extract and parse the `json canvas_update` block from AI markdown response.
 * Returns a structured result with either parsed elements or an error message.
 */
export function extractCanvasUpdate(markdown: string): CanvasUpdateResult | null {
  const regex = /```json\s+canvas_update\s*([\s\S]*?)```/g;
  const match = regex.exec(markdown);
  if (!match || !match[1]) return null; // No canvas_update block found — not an error

  try {
    const parsed = JSON.parse(match[1]);
    if (!Array.isArray(parsed)) {
      return { ok: false, error: 'canvas_update must be a JSON array, got: ' + typeof parsed };
    }
    return { ok: true, elements: parsed };
  } catch (e: any) {
    return { ok: false, error: `JSON parse error: ${e.message}` };
  }
}

export function cleanAssistantResponse(text: string): string {
  return text.replace(/```json\s+canvas_update\s*[\s\S]*?(```|$)/g, '').trim();
}
