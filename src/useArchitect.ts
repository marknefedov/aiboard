import { useEffect, useRef, useMemo } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useAppStore, type QueuedMessage } from './store';
import { OpenRouterProvider } from './providers/openrouter';
import { OpenCodeProvider } from './providers/opencode';
import type { IAIProvider, ProviderConfig, ActivityItem } from './domain/IAIProvider';
import { useChatInput } from './hooks/useChatInput';
import { TaskOrchestrator } from './application/TaskOrchestrator';
import { ExcalidrawAdapter } from './infrastructure/canvas/ExcalidrawAdapter';

// Singleton provider instances
const openRouterProvider = new OpenRouterProvider();
const openCodeProvider = new OpenCodeProvider();

function getProvider(providerType: string): IAIProvider {
  if (providerType === 'opencode') return openCodeProvider;
  return openRouterProvider;
}

interface UseArchitectReturn {
  prompt: string;
  setPrompt: (value: string) => void;
  isLoading: boolean;
  streamingMessage: { content: string; reasoning: string | null; activities?: ActivityItem[] } | null;
  queuedMessages: QueuedMessage[];
  messages: ReturnType<typeof useAppStore.getState>['messages'];
  handleSubmit: (e?: React.FormEvent) => Promise<void>;
  apiKey: string;
  continuationTurn: number;
  pendingImages: string[];
  handleImageSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  removePendingImage: (index: number) => void;
  clearMessages: () => void;
  contextUsage: ReturnType<typeof useAppStore.getState>['contextUsage'];
  contextLimit: ReturnType<typeof useAppStore.getState>['contextLimit'];
  providerType: ReturnType<typeof useAppStore.getState>['provider'];
}

export function useArchitect(
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  setShowSettings: (show: boolean) => void
): UseArchitectReturn {
  const chatInput = useChatInput();

  const {
    messages, clearMessages: storeClearMessages,
    apiKey, model, provider: providerType,
    opencodeModel, opencodeServerUrl,
    setContextLimit, contextUsage, contextLimit,
    fileContexts: storeFileContexts, clearFileContexts,
    queuedMessages, enqueueMessage,
    isLoading, continuationTurn, streamingMessage
  } = useAppStore();

  const provider = useMemo(() => getProvider(providerType), [providerType]);

  const providerConfig: ProviderConfig = useMemo(() => ({
    apiKey,
    model,
    opencodeServerUrl,
    opencodeModel,
  }), [apiKey, model, opencodeServerUrl, opencodeModel]);

  // Fetch model context length when model/apiKey/provider changes
  const fetchedModelRef = useRef<string | null>(null);
  useEffect(() => {
    const currentModelKey = providerType === 'opencode'
      ? `opencode:${opencodeModel}`
      : `openrouter:${model}:${apiKey}`;

    if (!currentModelKey || fetchedModelRef.current === currentModelKey) return;

    if (providerType === 'openrouter' && !apiKey) return;
    if (providerType === 'opencode' && !opencodeModel) return;

    fetchedModelRef.current = currentModelKey;
    setContextLimit(null);
    provider.getContextLimit(providerConfig).then((limit) => {
      if (limit !== null) setContextLimit(limit);
    });
  }, [apiKey, model, providerType, opencodeModel, setContextLimit, provider, providerConfig]);

  const orchestratorRef = useRef<TaskOrchestrator | null>(null);

  useEffect(() => {
    const adapter = excalidrawAPI ? new ExcalidrawAdapter(excalidrawAPI) : null;
    orchestratorRef.current = new TaskOrchestrator(provider, adapter, providerConfig);
  }, [provider, excalidrawAPI, providerConfig]);

  function clearMessages(): void {
    storeClearMessages();
    if (providerType === 'opencode') {
      openCodeProvider.resetSession();
    }
  }

  async function handleSubmit(e?: React.FormEvent): Promise<void> {
    if (e) e.preventDefault();
    if (!chatInput.prompt.trim() || !excalidrawAPI) return;

    if (providerType === 'openrouter' && !apiKey) {
      setShowSettings(true);
      return;
    }
    if (providerType === 'opencode' && !opencodeModel) {
      setShowSettings(true);
      return;
    }

    const newTask: QueuedMessage = {
      id: crypto.randomUUID(),
      prompt: chatInput.prompt,
      images: [...chatInput.pendingImages],
      fileContexts: [...storeFileContexts],
    };

    chatInput.setPrompt('');
    chatInput.clearPendingImages();
    clearFileContexts();

    enqueueMessage(newTask);

    if (orchestratorRef.current) {
      orchestratorRef.current.startNextTask();
    }
  }

  return {
    prompt: chatInput.prompt,
    setPrompt: chatInput.setPrompt,
    isLoading,
    streamingMessage,
    queuedMessages,
    messages,
    handleSubmit,
    apiKey,
    continuationTurn,
    pendingImages: chatInput.pendingImages,
    handleImageSelect: chatInput.handleImageSelect,
    removePendingImage: chatInput.removePendingImage,
    clearMessages,
    contextUsage,
    contextLimit,
    providerType,
  };
}
