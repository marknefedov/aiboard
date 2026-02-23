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

export interface ProviderConfig {
  apiKey: string;
  model: string;
  opencodeServerUrl: string;
  opencodeModel: string;
}

export interface IAIProvider {
  sendMessage(params: SendMessageParams, config: ProviderConfig): Promise<AIResponse>;
  retryMessage(history: Message[], malformedResponse: string, errorDetail: string, config: ProviderConfig): Promise<AIResponse>;
  getContextLimit(config: ProviderConfig): Promise<number | null>;
}
