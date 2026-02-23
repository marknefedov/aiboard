import { useState, useEffect, useRef, useMemo } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useAppStore } from './store';
import { extractCanvasUpdate, cleanAssistantResponse } from './utils/aiParsing';
import { getCanvasSnapshot, applyCanvasUpdate } from './utils/excalidrawHelpers';
import { OpenRouterProvider } from './providers/openrouter';
import { OpenCodeProvider } from './providers/opencode';
import type { AIProvider } from './providers/types';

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

/**
 * Check if a response contains the continuation marker.
 */
function hasContinuationMarker(text: string): boolean {
  return text.includes(CONTINUATION_MARKER);
}

/**
 * Strip the continuation marker from displayed text.
 */
function stripContinuationMarker(text: string): string {
  return text.replace(CONTINUATION_MARKER, '').trim();
}

/**
 * Retry malformed canvas updates up to MAX_RETRY_ATTEMPTS times.
 */
async function retryCanvasUpdate(
  errorDetail: string,
  api: ExcalidrawImperativeAPI,
  provider: AIProvider,
): Promise<string> {
  const currentMessages = useAppStore.getState().messages;

  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    try {
      const { content: retryText } = await provider.retryMessage(currentMessages, errorDetail);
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
    } catch (retryError: any) {
      errorDetail = `Retry ${attempt} failed: ${retryError.message}`;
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
): Promise<{ warning: string; hadUpdate: boolean }> {
  const updateResult = extractCanvasUpdate(responseText);

  if (updateResult === null) return { warning: '', hadUpdate: false }; // No canvas_update block — not an error

  if (updateResult.ok) {
    const applyResult = applyCanvasUpdate(updateResult.elements, api);

    if (applyResult.applied) return { warning: '', hadUpdate: true };

    return { warning: await retryCanvasUpdate(applyResult.error || 'Unknown hydration error', api, provider), hadUpdate: true };
  }

  return { warning: await retryCanvasUpdate(updateResult.error, api, provider), hadUpdate: true };
}

export interface TurnContext {
  prompt: string;
  type: 'initial' | 'continuation' | 'validation';
  stepCount: number;
  userImages: string[];
}

// --- Main Hook ---

export function useArchitect(
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  setShowSettings: (show: boolean) => void
) {
  const [prompt, setPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState<{ content: string; reasoning: string | null } | null>(null);
  const [continuationTurn, setContinuationTurn] = useState(0); // 0 = not in continuation, 1+ = current step number
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  
  const {
    messages, addMessage, clearMessages: storeClearMessages,
    apiKey, model, provider: providerType,
    opencodeModel,
    setContextUsage, setContextLimit, contextUsage, contextLimit,
  } = useAppStore();

  // Get the active provider instance
  const provider = useMemo(() => getProvider(providerType), [providerType]);

  // Fetch model context length when model/apiKey/provider changes
  const fetchedModelRef = useRef<string | null>(null);
  useEffect(() => {
    const currentModelKey = providerType === 'opencode'
      ? `opencode:${opencodeModel}`
      : `openrouter:${model}:${apiKey}`;

    if (!currentModelKey || fetchedModelRef.current === currentModelKey) return;

    // For OpenRouter, need apiKey; for OpenCode, need model
    if (providerType === 'openrouter' && !apiKey) return;
    if (providerType === 'opencode' && !opencodeModel) return;

    fetchedModelRef.current = currentModelKey;
    setContextLimit(null);
    provider.getContextLimit().then((limit) => {
      if (limit !== null) setContextLimit(limit);
    });
  }, [apiKey, model, providerType, opencodeModel, setContextLimit, provider]);

  function addPendingImage(base64: string): void {
    setPendingImages(prev => [...prev, base64]);
  }

  function removePendingImage(index: number): void {
    setPendingImages(prev => prev.filter((_, i) => i !== index));
  }

  // Enhanced clearMessages that also resets OpenCode session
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

    // Capture fresh canvas snapshot for every turn (AI sees latest state)
    const { imageBase64, canvasJson, viewportContext } = await getCanvasSnapshot(excalidrawAPI);

    // If validation turn but no image, we can't validate
    if (ctx.type === 'validation' && !imageBase64) {
      return { shouldContinue: false, hadCanvasUpdate: false };
    }

    // Add user message
    addMessage({ 
      role: 'user', 
      content: ctx.prompt,
      metadata: {
        imageBase64: imageBase64 || undefined,
        userImages: ctx.type === 'initial' && ctx.userImages.length > 0 ? ctx.userImages : undefined,
        isContinuation: ctx.type !== 'initial',
        continuationStep: ctx.stepCount
      }
    });

    // Get current messages for API call AFTER adding user message
    const currentMessages = useAppStore.getState().messages;
    const currentFileContexts = useAppStore.getState().fileContexts;

    // Stream the AI response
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
    });
    setStreamingMessage(null);

    // Update context usage tracking
    if (usage) {
      setContextUsage(usage);
    }

    // Apply canvas update (with retry logic)
    const { warning: canvasWarning, hadUpdate: hadCanvasUpdate } = await tryApplyCanvasUpdate(responseText, excalidrawAPI, provider);

    // Check for continuation marker BEFORE stripping it
    const shouldContinue = hasContinuationMarker(responseText);

    // Build display content
    const cleanedContent = cleanAssistantResponse(responseText);
    const strippedContent = stripContinuationMarker(cleanedContent);
    const defaultMsg = ctx.type === 'validation' ? '*Validated the canvas.*' : '*Updated the canvas.*';
    const displayContent = canvasWarning
      ? `${strippedContent || defaultMsg}\n\n${canvasWarning}`
      : (strippedContent || defaultMsg);

    // Add assistant message
    addMessage({
      role: 'assistant',
      content: displayContent,
      reasoning: reasoning || undefined,
      metadata: {
        rawContent: responseText,
        isContinuation: ctx.type !== 'validation' && (ctx.type !== 'initial' || shouldContinue), 
        continuationStep: ctx.type === 'validation' ? undefined : ctx.stepCount,
      }
    });

    return { shouldContinue, hadCanvasUpdate };
  }

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          addPendingImage(reader.result);
        }
      };
      reader.readAsDataURL(file);
    }
    // Reset input so the same file can be re-selected
    e.target.value = '';
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!prompt.trim() || !excalidrawAPI) return;

    // Check provider-specific config
    if (providerType === 'openrouter' && !apiKey) {
      setShowSettings(true);
      return;
    }
    if (providerType === 'opencode' && !opencodeModel) {
      setShowSettings(true);
      return;
    }

    const currentPrompt = prompt;
    setPrompt('');
    setIsLoading(true);
    setContinuationTurn(0);

    const currentUserImages = [...pendingImages];
    setPendingImages([]);

    try {
      // --- Multi-turn continuation loop ---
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
          userImages: currentUserImages
        });
        shouldContinue = result.shouldContinue;
        if (result.hadCanvasUpdate) anyCanvasUpdate = true;
        
        isFirstTurn = false;

        if (shouldContinue) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }

      // --- Post-loop validation turn ---
      if (anyCanvasUpdate) {
        await new Promise(resolve => setTimeout(resolve, 500));
        setContinuationTurn(turnCount + 1);
        setIsLoading(true);
        
        const valPrompt = `[System: All canvas updates have been applied. Here is a fresh screenshot of the final result. Please validate: are all components visible, properly spaced, and correctly connected? Are labels readable? Is the layout clean? If you see any issues, output a corrective \`\`\`json canvas_update\`\`\` block. If everything looks good, briefly confirm to the user that the diagram is complete.]`;
        
        await processTurn({
          prompt: valPrompt,
          type: 'validation',
          stepCount: turnCount + 1,
          userImages: []
        });
      }

    } catch (error: any) {
      addMessage({ role: 'assistant', content: `**Error:** ${error.message}` });
    } finally {
      setIsLoading(false);
      setContinuationTurn(0);
    }
  };

  return {
    prompt,
    setPrompt,
    isLoading,
    streamingMessage,
    messages,
    handleSubmit,
    apiKey,
    continuationTurn,
    pendingImages,
    handleImageSelect,
    removePendingImage,
    clearMessages,
    contextUsage,
    contextLimit,
    providerType,
  };
}
