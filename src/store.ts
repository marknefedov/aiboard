import { create } from 'zustand';
import { persist } from 'zustand/middleware';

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
  };
}

interface AppState {
  apiKey: string;
  setApiKey: (key: string) => void;
  model: string;
  setModel: (model: string) => void;
  messages: Message[];
  addMessage: (msg: Message) => void;
  clearMessages: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      apiKey: '',
      setApiKey: (apiKey) => set({ apiKey }),
      model: 'moonshotai/kimi-k2.5',
      setModel: (model) => set({ model }),
      messages: [],
      addMessage: (msg) => set((state) => ({ messages: [...state.messages, msg] })),
      clearMessages: () => set({ messages: [] }),
    }),
    {
      name: 'researchai-storage',
      partialize: (state) => ({ apiKey: state.apiKey, model: state.model }), // Only persist keys and settings
    }
  )
);
