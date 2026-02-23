import { useState, useEffect, useRef, useMemo } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useAppStore } from './store';
import { extractCanvasUpdate, cleanAssistantResponse } from './utils/aiParsing';
import { getCanvasSnapshot, applyCanvasUpdate } from './utils/excalidrawHelpers';
import { OpenRouterProvider } from './providers/openrouter';
import { OpenCodeProvider } from './providers/opencode';
import type { AIProvider, ProviderConfig, FileContext, ActivityItem } from './providers/types';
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
  initialMalformedResponse: string,
  initialErrorDetail: string,
  api: ExcalidrawImperativeAPI,
  provider: AIProvider,
  messages: ReturnType<typeof useAppStore.getState>['messages'],
  config: ProviderConfig,
): Promise<{ warning: string; fixedResponse?: string }> {
  let currentMalformed = initialMalformedResponse;
  let currentError = initialErrorDetail;

  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    try {
      const { content: retryText } = await provider.retryMessage(messages, currentMalformed, currentError, config);
      const retryResult = extractCanvasUpdate(retryText);

      if (retryResult === null) {
        currentError = `Retry ${attempt}: No canvas_update block found in response`;
        currentMalformed = retryText;
        continue;
      }

      if (!retryResult.ok) {
        currentError = `Retry ${attempt}: ${retryResult.error}`;
        currentMalformed = retryText;
        continue;
      }

      const applyResult = applyCanvasUpdate(retryResult.elements, api);

      if (applyResult.applied) {
        return { warning: '', fixedResponse: retryText }; // Success on retry
      }

      currentError = `Retry ${attempt}: ${applyResult.error}`;
      currentMalformed = retryText;
    } catch (retryError: unknown) {
      currentError = `Retry ${attempt} failed: ${retryError instanceof Error ? retryError.message : String(retryError)}`;
    }
  }

  return { warning: `*(Warning: Failed to apply canvas update after ${MAX_RETRY_ATTEMPTS + 1} attempts. Last error: ${currentError})*` };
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
): Promise<{ warning: string; hadUpdate: boolean; fixedResponse?: string }> {
  const updateResult = extractCanvasUpdate(responseText);

  if (updateResult === null) return { warning: '', hadUpdate: false };

  if (updateResult.ok) {
    const applyResult = applyCanvasUpdate(updateResult.elements, api);
    if (applyResult.applied) return { warning: '', hadUpdate: true };

    const retryStatus = await retryCanvasUpdate(responseText, applyResult.error || 'Unknown hydration error', api, provider, messages, config);
    return {
      warning: retryStatus.warning,
      hadUpdate: true,
      fixedResponse: retryStatus.fixedResponse,
    };
  }

  const retryStatus = await retryCanvasUpdate(responseText, updateResult.error, api, provider, messages, config);
  return {
    warning: retryStatus.warning,
    hadUpdate: true,
    fixedResponse: retryStatus.fixedResponse,
  };
}

interface TurnContext {
  prompt: string;
  type: 'initial' | 'continuation' | 'validation';
  stepCount: number;
  userImages: string[];
  fileContexts: FileContext[];
}

export interface QueuedMessage {
  id: string;
  prompt: string;
  images: string[];
  fileContexts: FileContext[];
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

// --- Main Hook ---

export function useArchitect(
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  setShowSettings: (show: boolean) => void
): UseArchitectReturn {
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState<{ content: string; reasoning: string | null; activities?: ActivityItem[] } | null>(null);
  const [continuationTurn, setContinuationTurn] = useState(0);

  const processingRef = useRef(false);
  const queueRef = useRef<QueuedMessage[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);

  // Delegate input state to the extracted hook
  const chatInput = useChatInput();

  const {
    messages, addMessage, clearMessages: storeClearMessages,
    apiKey, model, provider: providerType,
    opencodeModel, opencodeServerUrl,
    setContextUsage, setContextLimit, contextUsage, contextLimit,
    fileContexts: storeFileContexts, clearFileContexts,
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
    queueRef.current = [];
    setQueuedMessages([]);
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

    setStreamingMessage({ content: "", reasoning: null, activities: [] });
    const { content: responseText, reasoning, usage, activities } = await provider.sendMessage({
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
      fileContexts: ctx.type === 'initial' && ctx.fileContexts.length > 0 ? ctx.fileContexts : undefined,
    }, providerConfig);
    setStreamingMessage(null);
    setIsLoading(true); // Show loading indicator during canvas application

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

    let taskStatus: 'continuing' | 'completed' | 'validating' | undefined;
    if (ctx.type === 'validation') {
      taskStatus = 'completed';
    } else if (shouldContinue) {
      taskStatus = 'continuing';
    } else if (ctx.type === 'continuation' && !shouldContinue) {
      taskStatus = 'completed'; // Finished during a continuation step without validation (if no canvas update)
    } else if (ctx.type === 'initial' && !shouldContinue) {
      taskStatus = 'completed'; // Single-shot completion
    }

    addMessage({
      role: 'assistant',
      content: displayContent,
      reasoning: reasoning || undefined,
      metadata: {
        rawContent: responseText,
        isContinuation: ctx.type !== 'validation' && (ctx.type !== 'initial' || shouldContinue),
        continuationStep: ctx.type === 'validation' ? undefined : ctx.stepCount,
        continuationTotal: taskStatus === 'completed' ? ctx.stepCount : undefined,
        taskStatus,
        activities,
      },
    });

    return { shouldContinue, hadCanvasUpdate };
  }

  async function executeTask(task: QueuedMessage): Promise<void> {
    processingRef.current = true;
    setIsLoading(true);
    setContinuationTurn(0);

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
          ? task.prompt
          : `[System: Your previous canvas_update (step ${turnCount - 1}) has been applied successfully. You are now on step ${turnCount}/${MAX_CONTINUATION_TURNS}. Here is a fresh screenshot and JSON of the updated canvas. Continue building the architecture — add the next batch of elements. Remember: do NOT re-output elements you already placed unless modifying them.]`;

        const result = await processTurn({
          prompt: turnPrompt,
          type: isFirstTurn ? 'initial' : 'continuation',
          stepCount: turnCount,
          userImages: isFirstTurn ? task.images : [],
          fileContexts: isFirstTurn ? task.fileContexts : [],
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
          fileContexts: [],
        });
      }

    } catch (error: unknown) {
      addMessage({ role: 'assistant', content: `**Error:** ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setIsLoading(false);
      setContinuationTurn(0);
      
      const nextTask = queueRef.current.shift();
      setQueuedMessages([...queueRef.current]);
      
      if (nextTask) {
        // Yield to microtask queue to avoid deep stack, then process next
        Promise.resolve().then(() => executeTask(nextTask));
      } else {
        processingRef.current = false;
      }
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

    if (processingRef.current) {
      queueRef.current.push(newTask);
      setQueuedMessages([...queueRef.current]);
    } else {
      executeTask(newTask);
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
