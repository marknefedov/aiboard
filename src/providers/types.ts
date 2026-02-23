import type { Message, ContextUsage } from '../store';

export interface AIResponse {
  content: string;
  reasoning: string | null;
  usage: ContextUsage | null;
}

export interface FileContext {
  path: string;
  content: string;
  language: string;
}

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

export interface SendMessageParams {
  prompt: string;
  imageBase64: string | null;
  canvasJson: string;
  viewportContext: string;
  history: Message[];
  onUpdate?: (chunk: { content: string; reasoning: string | null }) => void;
  userImages?: string[];
  fileContexts?: FileContext[];
}

/** Provider-specific configuration injected from the caller */
export interface ProviderConfig {
  apiKey: string;
  model: string;
  opencodeServerUrl: string;
  opencodeModel: string;
}

export interface AIProvider {
  sendMessage(params: SendMessageParams, config: ProviderConfig): Promise<AIResponse>;
  retryMessage(history: Message[], errorDetail: string, config: ProviderConfig): Promise<AIResponse>;
  getContextLimit(config: ProviderConfig): Promise<number | null>;
}
