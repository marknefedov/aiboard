import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { FileContext, ActivityItem } from './providers/types';

export interface Message {
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  metadata?: {
    rawContent?: string;    // Unstripped AI response (includes canvas_update blocks) for history
    imageBase64?: string;   // Canvas snapshot at time of user message for multi-turn context
    userImages?: string[];  // User-attached images (base64 data URLs)
    isContinuation?: boolean; // True for intermediate turns in a multi-step canvas update
    continuationStep?: number; // Which step number (1-indexed) in a multi-step sequence
    continuationTotal?: number; // Total steps completed when task finished
    taskStatus?: 'continuing' | 'completed' | 'validating'; // Status of the multi-step task at this message
    activities?: ActivityItem[];
  };
}

export interface ContextUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export type ProviderType = 'openrouter' | 'opencode';

export interface QueuedMessage {
  id: string;
  prompt: string;
  images: string[];
  fileContexts: FileContext[];
}

interface AppState {
  // Provider selection
  provider: ProviderType;
  setProvider: (provider: ProviderType) => void;

  // OpenRouter config
  apiKey: string;
  setApiKey: (key: string) => void;
  model: string;
  setModel: (model: string) => void;

  // OpenCode config
  opencodeServerUrl: string;
  setOpencodeServerUrl: (url: string) => void;
  opencodeModel: string;
  setOpencodeModel: (model: string) => void;

  // Chat state
  messages: Message[];
  addMessage: (msg: Message) => void;
  clearMessages: () => void;
  contextUsage: ContextUsage | null;
  setContextUsage: (usage: ContextUsage | null) => void;
  contextLimit: number | null;
  setContextLimit: (limit: number | null) => void;

  // Agent execution state
  queuedMessages: QueuedMessage[];
  enqueueMessage: (msg: QueuedMessage) => void;
  dequeueMessage: () => QueuedMessage | undefined;
  isLoading: boolean;
  setIsLoading: (loading: boolean) => void;
  continuationTurn: number;
  setContinuationTurn: (turn: number) => void;
  streamingMessage: { content: string; reasoning: string | null; activities?: ActivityItem[] } | null;
  setStreamingMessage: (msg: { content: string; reasoning: string | null; activities?: ActivityItem[] } | null) => void;

  // File contexts (OpenCode only)
  fileContexts: FileContext[];
  addFileContext: (file: FileContext) => void;
  removeFileContext: (index: number) => void;
  clearFileContexts: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      // Provider
      provider: 'openrouter',
      setProvider: (provider) => set({ provider }),

      // OpenRouter
      apiKey: '',
      setApiKey: (apiKey) => set({ apiKey }),
      model: 'moonshotai/kimi-k2.5',
      setModel: (model) => set({ model }),

      // OpenCode
      opencodeServerUrl: 'http://localhost:4096',
      setOpencodeServerUrl: (opencodeServerUrl) => set({ opencodeServerUrl }),
      opencodeModel: '',
      setOpencodeModel: (opencodeModel) => set({ opencodeModel }),

      // Chat
      messages: [],
      addMessage: (msg) => set((state) => ({ messages: [...state.messages, msg] })),
      clearMessages: () => set({ 
        messages: [], 
        contextUsage: null,
        queuedMessages: [],
        isLoading: false,
        continuationTurn: 0,
        streamingMessage: null
      }),
      contextUsage: null,
      setContextUsage: (contextUsage) => set({ contextUsage }),
      contextLimit: null,
      setContextLimit: (contextLimit) => set({ contextLimit }),

      // Agent execution state
      queuedMessages: [],
      enqueueMessage: (msg) => set((state) => ({ queuedMessages: [...state.queuedMessages, msg] })),
      dequeueMessage: () => {
        let msg: QueuedMessage | undefined;
        set((state) => {
          msg = state.queuedMessages[0];
          return { queuedMessages: state.queuedMessages.slice(1) };
        });
        return msg;
      },
      isLoading: false,
      setIsLoading: (isLoading) => set({ isLoading }),
      continuationTurn: 0,
      setContinuationTurn: (continuationTurn) => set({ continuationTurn }),
      streamingMessage: null,
      setStreamingMessage: (streamingMessage) => set({ streamingMessage }),

      // File contexts
      fileContexts: [],
      addFileContext: (file) => set((state) => ({ fileContexts: [...state.fileContexts, file] })),
      removeFileContext: (index) => set((state) => ({
        fileContexts: state.fileContexts.filter((_, i) => i !== index),
      })),
      clearFileContexts: () => set({ fileContexts: [] }),
    }),
    {
      name: 'researchai-storage',
      partialize: (state) => ({
        apiKey: state.apiKey,
        model: state.model,
        provider: state.provider,
        opencodeServerUrl: state.opencodeServerUrl,
        opencodeModel: state.opencodeModel,
      }),
    }
  )
);
