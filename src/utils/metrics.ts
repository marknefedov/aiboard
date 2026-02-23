/** Format a token count for compact display (e.g., 1500 -> "1.5k", 128000 -> "128k") */
export function formatTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

/** Compute context usage ratio, clamped to [0, 1] */
export function computeUsageRatio(totalTokens: number, contextLimit: number): number {
  return Math.min(totalTokens / contextLimit, 1);
}

/** Return a color string based on how full the context window is */
export function getUsageColor(ratio: number): string {
  if (ratio >= 0.9) return '#ef4444';  // red
  if (ratio >= 0.7) return '#f59e0b';  // amber
  return '#22c55e';                    // green
}
