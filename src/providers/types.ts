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

export interface AIProvider {
  sendMessage(params: SendMessageParams): Promise<AIResponse>;
  retryMessage(history: Message[], errorDetail: string): Promise<AIResponse>;
  getContextLimit(): Promise<number | null>;
}
