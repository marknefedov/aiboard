import type { Message } from '../store';

/** A regular single message or a group of continuation steps */
export type DisplayItem =
  | { type: 'message'; msg: Message; index: number }
  | { type: 'continuation-group'; steps: { msg: Message; index: number }[] };

/**
 * Group continuation messages into collapsed display items.
 */
export function groupMessages(messages: Message[]): DisplayItem[] {
  const items: DisplayItem[] = [];
  let i = 0;
  while (i < messages.length) {
    const msg = messages[i];

    // Skip continuation user messages (system context — not user-authored)
    if (msg.role === 'user' && msg.metadata?.isContinuation) {
      i++;
      continue;
    }

    // If this is a continuation assistant message, collect all steps into a group
    if (msg.role === 'assistant' && msg.metadata?.isContinuation) {
      const steps: { msg: Message; index: number }[] = [];
      while (i < messages.length) {
        const m = messages[i];
        if (m.role === 'assistant' && m.metadata?.isContinuation) {
          steps.push({ msg: m, index: i });
          i++;
        } else if (m.role === 'user' && m.metadata?.isContinuation) {
          // Skip continuation system user messages within the group
          i++;
        } else {
          break;
        }
      }
      if (steps.length > 0) {
        items.push({ type: 'continuation-group', steps });
      }
      continue;
    }

    // Regular message (non-continuation user or assistant)
    items.push({ type: 'message', msg, index: i });
    i++;
  }
  return items;
}
