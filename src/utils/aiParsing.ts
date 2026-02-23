export type CanvasUpdateResult =
  | { ok: true; elements: any[] }
  | { ok: false; error: string };

/**
 * Extract and parse the `json canvas_update` block from AI markdown response.
 * Returns a structured result with either parsed elements or an error message.
 */
export function extractCanvasUpdate(markdown: string): CanvasUpdateResult | null {
  const regex = /```json\s+canvas_update\s*([\s\S]*?)```/g;
  const allElements: any[] = [];
  let match;
  let foundAny = false;

  while ((match = regex.exec(markdown)) !== null) {
    if (!match[1]) continue;
    foundAny = true;
    try {
      const parsed = JSON.parse(match[1]);
      if (!Array.isArray(parsed)) {
        return { ok: false, error: 'canvas_update must be a JSON array, got: ' + typeof parsed };
      }
      allElements.push(...parsed);
    } catch (e: any) {
      return { ok: false, error: `JSON parse error: ${e.message}` };
    }
  }

  if (!foundAny) return null; // No canvas_update block found — not an error
  return { ok: true, elements: allElements };
}

export function cleanAssistantResponse(text: string): string {
  return text.replace(/```json\s+canvas_update\s*[\s\S]*?(```|$)/g, '').trim();
}
