import type { Message, ContextUsage } from '../store';

export type ActivityItem =
  | { type: 'tool'; id: string; name: string; title?: string; status: 'pending' | 'running' | 'completed' | 'error' }
  | { type: 'subtask'; id: string; agent?: string; description?: string }
  | { type: 'step-start'; id: string }
  | { type: 'step-finish'; id: string; reason?: string; cost?: number; tokens?: { input?: number; output?: number } }
  | { type: 'patch'; id: string; files: string[] }
  | { type: 'retry'; id: string; attempt?: number; error?: string };

export interface AIResponse {
  content: string;
  reasoning: string | null;
  usage: ContextUsage | null;
  activities?: ActivityItem[];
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
  onUpdate?: (chunk: { content: string; reasoning: string | null; activities?: ActivityItem[] }) => void;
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
  retryMessage(history: Message[], malformedResponse: string, errorDetail: string, config: ProviderConfig): Promise<AIResponse>;
  getContextLimit(config: ProviderConfig): Promise<number | null>;
}
