export * from '../domain/IAIProvider';
import type { FileContext } from '../domain/IAIProvider';
import type { ContextUsage } from '../store';

/** Format file contexts into a markdown block for inclusion in AI prompts */
export function formatFileContexts(files: FileContext[]): string {
  return files
    .map(f => `[Referenced File: ${f.path}]\n\`\`\`${f.language}\n${f.content}\n\`\`\``)
    .join('\n\n');
}

/** Build a ContextUsage object from OpenCode token info */
export function parseOpenCodeTokens(tokens: { input?: number; output?: number }): ContextUsage {
  const input = tokens.input ?? 0;
  const output = tokens.output ?? 0;
  return {
    promptTokens: input,
    completionTokens: output,
    totalTokens: input + output,
  };
}
