import { useState, useEffect, useRef, useMemo } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useAppStore } from './store';
import { extractCanvasUpdate, cleanAssistantResponse } from './utils/aiParsing';
import { getCanvasSnapshot, applyCanvasUpdate } from './utils/excalidrawHelpers';
import { OpenRouterProvider } from './providers/openrouter';
import { OpenCodeProvider } from './providers/opencode';
import type { AIProvider, ProviderConfig } from './providers/types';
import { useChatInput } from './hooks/useChatInput';

const MAX_RETRY_ATTEMPTS = 2;
const MAX_CONTINUATION_TURNS = 10;
const CONTINUATION_MARKER = '<!-- CONTINUE -->';

// Singleton provider instances
const openRouterProvider = new OpenRouterProvider();
const openCodeProvider = new OpenCodeProvider();

function getProvider(providerType: string): AIProvider {
  if (providerType === 'opencode') return openCodeProvider;
  return openRouterProvider;
}

function hasContinuationMarker(text: string): boolean {
  return text.includes(CONTINUATION_MARKER);
}

function stripContinuationMarker(text: string): string {
  return text.replace(CONTINUATION_MARKER, '').trim();
}

/**
 * Retry malformed canvas updates up to MAX_RETRY_ATTEMPTS times.
 * Accepts messages explicitly instead of reaching into the store.
 */
async function retryCanvasUpdate(
  errorDetail: string,
  api: ExcalidrawImperativeAPI,
  provider: AIProvider,
  messages: ReturnType<typeof useAppStore.getState>['messages'],
  config: ProviderConfig,
): Promise<string> {
  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    try {
      const { content: retryText } = await provider.retryMessage(messages, errorDetail, config);
      const retryResult = extractCanvasUpdate(retryText);

      if (retryResult === null) {
        errorDetail = `Retry ${attempt}: No canvas_update block found in response`;
        continue;
      }

      if (!retryResult.ok) {
        errorDetail = `Retry ${attempt}: ${retryResult.error}`;
        continue;
      }

      const applyResult = applyCanvasUpdate(retryResult.elements, api);

      if (applyResult.applied) {
        return ''; // Success on retry
      }

      errorDetail = `Retry ${attempt}: ${applyResult.error}`;
    } catch (retryError: unknown) {
      errorDetail = `Retry ${attempt} failed: ${retryError instanceof Error ? retryError.message : String(retryError)}`;
    }
  }

  return `*(Warning: Failed to apply canvas update after ${MAX_RETRY_ATTEMPTS + 1} attempts. Last error: ${errorDetail})*`;
}

/**
 * Try to apply a canvas update from an AI response. Handles parsing, hydration, and retry.
 */
async function tryApplyCanvasUpdate(
  responseText: string,
  api: ExcalidrawImperativeAPI,
  provider: AIProvider,
  messages: ReturnType<typeof useAppStore.getState>['messages'],
  config: ProviderConfig,
): Promise<{ warning: string; hadUpdate: boolean }> {
  const updateResult = extractCanvasUpdate(responseText);

  if (updateResult === null) return { warning: '', hadUpdate: false };

  if (updateResult.ok) {
    const applyResult = applyCanvasUpdate(updateResult.elements, api);

    if (applyResult.applied) return { warning: '', hadUpdate: true };

    return {
      warning: await retryCanvasUpdate(applyResult.error || 'Unknown hydration error', api, provider, messages, config),
      hadUpdate: true,
    };
  }

  return {
    warning: await retryCanvasUpdate(updateResult.error, api, provider, messages, config),
    hadUpdate: true,
  };
}

interface TurnContext {
  prompt: string;
  type: 'initial' | 'continuation' | 'validation';
  stepCount: number;
  userImages: string[];
}

interface UseArchitectReturn {
  prompt: string;
  setPrompt: (value: string) => void;
  isLoading: boolean;
  streamingMessage: { content: string; reasoning: string | null } | null;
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

// --- Main Hook ---

export function useArchitect(
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  setShowSettings: (show: boolean) => void
): UseArchitectReturn {
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState<{ content: string; reasoning: string | null } | null>(null);
  const [continuationTurn, setContinuationTurn] = useState(0);

  // Delegate input state to the extracted hook
  const chatInput = useChatInput();

  const {
    messages, addMessage, clearMessages: storeClearMessages,
    apiKey, model, provider: providerType,
    opencodeModel, opencodeServerUrl,
    setContextUsage, setContextLimit, contextUsage, contextLimit,
  } = useAppStore();

  const provider = useMemo(() => getProvider(providerType), [providerType]);

  /** Snapshot of provider config from the store, passed to all provider calls */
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

  function clearMessages(): void {
    storeClearMessages();
    if (providerType === 'opencode') {
      openCodeProvider.resetSession();
    }
  }

  /**
   * Helper to process a single turn (initial, continuation, or validation)
   */
  async function processTurn(
    ctx: TurnContext
  ): Promise<{ shouldContinue: boolean; hadCanvasUpdate: boolean }> {
    if (!excalidrawAPI) return { shouldContinue: false, hadCanvasUpdate: false };

    const { imageBase64, canvasJson, viewportContext } = await getCanvasSnapshot(excalidrawAPI);

    if (ctx.type === 'validation' && !imageBase64) {
      return { shouldContinue: false, hadCanvasUpdate: false };
    }

    // Read history BEFORE adding the current user message, so the provider
    // receives it only once (via `prompt`) instead of duplicated in `history`.
    const currentMessages = useAppStore.getState().messages;
    const currentFileContexts = useAppStore.getState().fileContexts;

    addMessage({
      role: 'user',
      content: ctx.prompt,
      metadata: {
        imageBase64: imageBase64 || undefined,
        userImages: ctx.type === 'initial' && ctx.userImages.length > 0 ? ctx.userImages : undefined,
        isContinuation: ctx.type !== 'initial',
        continuationStep: ctx.stepCount,
      },
    });

    setStreamingMessage({ content: '', reasoning: null });
    const { content: responseText, reasoning, usage } = await provider.sendMessage({
      prompt: ctx.prompt,
      imageBase64,
      canvasJson,
      viewportContext,
      history: currentMessages,
      onUpdate: (update) => {
        setIsLoading(false);
        setStreamingMessage(update);
      },
      userImages: ctx.type === 'initial' && ctx.userImages.length > 0 ? ctx.userImages : undefined,
      fileContexts: ctx.type === 'initial' ? currentFileContexts : undefined,
    }, providerConfig);
    setStreamingMessage(null);

    if (usage) {
      setContextUsage(usage);
    }

    // Pass messages explicitly to avoid hidden store dependency
    const latestMessages = useAppStore.getState().messages;
    const { warning: canvasWarning, hadUpdate: hadCanvasUpdate } = await tryApplyCanvasUpdate(
      responseText, excalidrawAPI, provider, latestMessages, providerConfig,
    );

    const shouldContinue = hasContinuationMarker(responseText);

    const cleanedContent = cleanAssistantResponse(responseText);
    const strippedContent = stripContinuationMarker(cleanedContent);
    const defaultMsg = ctx.type === 'validation' ? '*Validated the canvas.*' : '*Updated the canvas.*';
    const displayContent = canvasWarning
      ? `${strippedContent || defaultMsg}\n\n${canvasWarning}`
      : (strippedContent || defaultMsg);

    addMessage({
      role: 'assistant',
      content: displayContent,
      reasoning: reasoning || undefined,
      metadata: {
        rawContent: responseText,
        isContinuation: ctx.type !== 'validation' && (ctx.type !== 'initial' || shouldContinue),
        continuationStep: ctx.type === 'validation' ? undefined : ctx.stepCount,
      },
    });

    return { shouldContinue, hadCanvasUpdate };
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

    const currentPrompt = chatInput.prompt;
    chatInput.setPrompt('');
    setIsLoading(true);
    setContinuationTurn(0);

    const currentUserImages = [...chatInput.pendingImages];
    chatInput.clearPendingImages();

    try {
      let turnCount = 0;
      let shouldContinue = true;
      let isFirstTurn = true;
      let anyCanvasUpdate = false;

      while (shouldContinue && turnCount < MAX_CONTINUATION_TURNS) {
        turnCount++;
        setContinuationTurn(turnCount);
        setIsLoading(true);

        const turnPrompt = isFirstTurn
          ? currentPrompt
          : `[System: Your previous canvas_update (step ${turnCount - 1}) has been applied successfully. You are now on step ${turnCount}/${MAX_CONTINUATION_TURNS}. Here is a fresh screenshot and JSON of the updated canvas. Continue building the architecture — add the next batch of elements. Remember: do NOT re-output elements you already placed unless modifying them.]`;

        const result = await processTurn({
          prompt: turnPrompt,
          type: isFirstTurn ? 'initial' : 'continuation',
          stepCount: turnCount,
          userImages: currentUserImages,
        });
        shouldContinue = result.shouldContinue;
        if (result.hadCanvasUpdate) anyCanvasUpdate = true;

        isFirstTurn = false;

        if (shouldContinue) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }

      // Post-loop validation turn
      if (anyCanvasUpdate) {
        await new Promise(resolve => setTimeout(resolve, 500));
        setContinuationTurn(turnCount + 1);
        setIsLoading(true);

        const valPrompt = `[System: All canvas updates have been applied. Here is a fresh screenshot of the final result. Please validate: are all components visible, properly spaced, and correctly connected? Are labels readable? Is the layout clean? If you see any issues, output a corrective \`\`\`json canvas_update\`\`\` block. If everything looks good, briefly confirm to the user that the diagram is complete.]`;

        await processTurn({
          prompt: valPrompt,
          type: 'validation',
          stepCount: turnCount + 1,
          userImages: [],
        });
      }

    } catch (error: unknown) {
      addMessage({ role: 'assistant', content: `**Error:** ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setIsLoading(false);
      setContinuationTurn(0);
    }
  }

  return {
    prompt: chatInput.prompt,
    setPrompt: chatInput.setPrompt,
    isLoading,
    streamingMessage,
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
