import { useState } from 'react';
import { exportToBlob, convertToExcalidrawElements, restoreElements } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { useAppStore } from './store';
import { askOpenRouter, askOpenRouterRetry, blobToBase64 } from './ai';

const MAX_RETRY_ATTEMPTS = 2;
const MAX_CONTINUATION_TURNS = 10;
const CONTINUATION_MARKER = '<!-- CONTINUE -->';

// --- Parsing Utilities ---

export type CanvasUpdateResult =
  | { ok: true; elements: any[] }
  | { ok: false; error: string };

/**
 * Extract and parse the `json canvas_update` block from AI markdown response.
 * Returns a structured result with either parsed elements or an error message.
 */
export function extractCanvasUpdate(markdown: string): CanvasUpdateResult | null {
  const regex = /```json\s+canvas_update\s*([\s\S]*?)```/g;
  const match = regex.exec(markdown);
  if (!match || !match[1]) return null; // No canvas_update block found — not an error

  try {
    const parsed = JSON.parse(match[1]);
    if (!Array.isArray(parsed)) {
      return { ok: false, error: 'canvas_update must be a JSON array, got: ' + typeof parsed };
    }
    return { ok: true, elements: parsed };
  } catch (e: any) {
    return { ok: false, error: `JSON parse error: ${e.message}` };
  }
}

export function cleanAssistantResponse(text: string): string {
  return text.replace(/```json\s+canvas_update\s*[\s\S]*?(```|$)/g, '').trim();
}

// --- Canvas Snapshot (Task 3: enriched JSON + Task 5: viewport context) ---

export async function getCanvasSnapshot(api: ExcalidrawImperativeAPI) {
  const elements = api.getSceneElements();
  const appState = api.getAppState();
  let imageBlob: Blob | null = null;
  
  // Filter out elements with invalid dimensions that would crash exportToBlob
  const validElements = elements.filter((el: any) => {
    if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) return false;
    if (!Number.isFinite(el.width) || !Number.isFinite(el.height)) return false;
    // Linear elements (arrow/line) need at least 2 points
    if ((el.type === 'arrow' || el.type === 'line') && (!el.points || el.points.length < 2)) return false;
    // Non-linear elements need non-zero dimensions
    if (el.type !== 'arrow' && el.type !== 'line' && el.width === 0 && el.height === 0) return false;
    return true;
  });

  if (validElements.length > 0) {
    try {
      imageBlob = await exportToBlob({
        elements: validElements,
        mimeType: "image/jpeg",
        appState,
        quality: 0.8,
        files: api.getFiles()
      });
    } catch (err) {
      console.error("exportToBlob failed, continuing without screenshot:", err);
    }
  }

  // Task 3: Enriched JSON with relationship data
  const canvasJson = JSON.stringify(elements.map((e: any) => {
    const base: Record<string, any> = {
      type: e.type, id: e.id, x: e.x, y: e.y, width: e.width, height: e.height,
      strokeColor: e.strokeColor, backgroundColor: e.backgroundColor, 
      fillStyle: e.fillStyle, strokeWidth: e.strokeWidth,
    };

    // Text content
    if (e.text) base.text = e.text;
    if (e.containerId) base.containerId = e.containerId;
    if (e.fontSize) base.fontSize = e.fontSize;

    // Arrow/line relationship data
    if (e.startBinding) base.startBinding = e.startBinding;
    if (e.endBinding) base.endBinding = e.endBinding;
    if (e.points) base.points = e.points;
    if (e.startArrowhead !== undefined) base.startArrowhead = e.startArrowhead;
    if (e.endArrowhead !== undefined) base.endArrowhead = e.endArrowhead;

    // Shape relationship data
    if (e.boundElements && e.boundElements.length > 0) base.boundElements = e.boundElements;

    // Grouping
    if (e.groupIds && e.groupIds.length > 0) base.groupIds = e.groupIds;

    // Visual state (only if non-default)
    if (e.angle && e.angle !== 0) base.angle = e.angle;
    if (e.opacity !== undefined && e.opacity !== 100) base.opacity = e.opacity;
    if (e.roughness !== undefined) base.roughness = e.roughness;
    if (e.roundness) base.roundness = e.roundness;

    return base;
  }), null, 2);

  // Task 5: Viewport context
  const zoom = appState.zoom?.value ?? 1;
  const scrollX = appState.scrollX ?? 0;
  const scrollY = appState.scrollY ?? 0;
  const viewportWidth = appState.width ?? window.innerWidth;
  const viewportHeight = appState.height ?? window.innerHeight;

  // Compute visible scene bounds
  const visibleLeft = -scrollX;
  const visibleTop = -scrollY;
  const visibleRight = visibleLeft + viewportWidth / zoom;
  const visibleBottom = visibleTop + viewportHeight / zoom;

  const viewportContext = `\n\n[System Context: Viewport]\nThe user is currently viewing the canvas area from (${Math.round(visibleLeft)}, ${Math.round(visibleTop)}) to (${Math.round(visibleRight)}, ${Math.round(visibleBottom)}) at ${Math.round(zoom * 100)}% zoom. Place new elements within or near these bounds.`;

  return { elements, imageBlob, canvasJson, viewportContext };
}

// --- Element Hydration (Task 1) ---

/**
 * Hydrate AI-generated skeleton elements into valid Excalidraw elements.
 * Splits elements into new (hydrated via convertToExcalidrawElements) and 
 * modifications to existing elements (spread-merged).
 */
function applyCanvasUpdate(
  aiElements: any[],
  existingElements: readonly ExcalidrawElement[],
  api: ExcalidrawImperativeAPI
): { applied: boolean; error?: string } {
  try {
    if (aiElements.length === 0) {
      // Clear canvas request
      api.updateScene({ 
        elements: existingElements.map(el => ({ ...el, isDeleted: true }) as any) 
      });
      return { applied: true };
    }

    const existingMap = new Map<string, ExcalidrawElement>(
      existingElements.map(el => [el.id, el])
    );

    // Separate into modifications/deletions vs new elements
    const modifications: any[] = [];
    const newSkeletons: any[] = [];

    for (const el of aiElements) {
      if (el.id && existingMap.has(el.id)) {
        modifications.push(el);
      } else {
        newSkeletons.push(el);
      }
    }

    // Start with existing elements, apply modifications
    const mergedMap = new Map<string, any>(
      existingElements.map(el => [el.id, el])
    );

    for (const mod of modifications) {
      const existing = mergedMap.get(mod.id);
      if (existing) {
        mergedMap.set(mod.id, { ...existing, ...mod });
      }
    }

    // Hydrate new elements using convertToExcalidrawElements
    let hydratedNew: ExcalidrawElement[] = [];
    if (newSkeletons.length > 0) {
      // Collect existing elements referenced by new arrow/line bindings so
      // convertToExcalidrawElements can resolve start/end bindings correctly.
      const referencedIds = new Set<string>();
      for (const sk of newSkeletons) {
        if (sk.type === 'arrow' || sk.type === 'line') {
          if (sk.start?.id && existingMap.has(sk.start.id)) referencedIds.add(sk.start.id);
          if (sk.end?.id && existingMap.has(sk.end.id)) referencedIds.add(sk.end.id);
        }
      }
      const contextElements = Array.from(referencedIds).map(id => existingMap.get(id)!);
      const newSkeletonIds = new Set(newSkeletons.map((s: any) => s.id).filter(Boolean));

      // Pass context elements + new skeletons so arrow bindings resolve
      const skeletonsWithContext = [...contextElements, ...newSkeletons];

      try {
        const allHydrated = convertToExcalidrawElements(skeletonsWithContext, { regenerateIds: false }) as ExcalidrawElement[];
        // Filter out the context elements — they're already in mergedMap
        hydratedNew = allHydrated.filter(el => newSkeletonIds.has(el.id) || !existingMap.has(el.id));
      } catch (convertError: any) {
        // Fallback: try restoreElements for more lenient hydration
        try {
          hydratedNew = restoreElements(newSkeletons, null, { 
            refreshDimensions: true, 
            repairBindings: true 
          }) as ExcalidrawElement[];
        } catch (restoreError: any) {
          return { 
            applied: false, 
            error: `Element hydration failed: ${convertError.message}` 
          };
        }
      }

      // Add hydrated elements to the map
      for (const el of hydratedNew) {
        mergedMap.set(el.id, el);
      }
    }

    // Apply the final scene update
    const finalElements = Array.from(mergedMap.values());
    api.updateScene({ elements: finalElements as any });

    return { applied: true };
  } catch (err: any) {
    return { applied: false, error: `Scene update failed: ${err.message}` };
  }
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
  
  const { messages, addMessage, apiKey } = useAppStore();

  const addPendingImage = (base64: string) => {
    setPendingImages(prev => [...prev, base64]);
  };

  const removePendingImage = (index: number) => {
    setPendingImages(prev => prev.filter((_, i) => i !== index));
  };

  /**
   * Try to apply a canvas update from an AI response. Handles parsing, hydration, and retry.
   * Returns a warning string if all attempts fail, or empty string on success.
   */
  async function tryApplyCanvasUpdate(
    responseText: string,
    api: ExcalidrawImperativeAPI
  ): Promise<string> {
    const updateResult = extractCanvasUpdate(responseText);

    if (updateResult === null) return ''; // No canvas_update block — not an error

    if (updateResult.ok) {
      const applyResult = applyCanvasUpdate(
        updateResult.elements,
        api.getSceneElements(),
        api
      );

      if (applyResult.applied) return '';

      // Hydration/apply failed — attempt retry
      return await retryCanvasUpdate(
        applyResult.error || 'Unknown hydration error',
        api
      );
    }

    // JSON parse failed — attempt retry
    return await retryCanvasUpdate(updateResult.error, api);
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

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!prompt.trim() || !excalidrawAPI) return;
    if (!apiKey) {
      setShowSettings(true);
      return;
    }

    const currentPrompt = prompt;
    setPrompt('');
    setIsLoading(true);
    setContinuationTurn(0);

    // Capture and clear pending user images
    const currentUserImages = [...pendingImages];
    setPendingImages([]);

    try {
      // --- Multi-turn continuation loop ---
      let turnCount = 0;
      let shouldContinue = true;
      let isFirstTurn = true;
      let hadCanvasUpdate = false; // Track if any canvas_update was applied across all turns

      while (shouldContinue && turnCount < MAX_CONTINUATION_TURNS) {
        turnCount++;
        setContinuationTurn(turnCount);
        setIsLoading(true);

        // Capture fresh canvas snapshot for every turn (AI sees latest state)
        const { imageBlob, canvasJson, viewportContext } = await getCanvasSnapshot(excalidrawAPI);

        let imageBase64: string | null = null;
        if (imageBlob) {
          try {
            imageBase64 = await blobToBase64(imageBlob);
          } catch (err) {
            console.error("Failed to convert canvas image to base64", err);
          }
        }

        // Build the prompt for this turn
        let turnPrompt: string;
        if (isFirstTurn) {
          // First turn: add the user's message to store, use their original prompt
          addMessage({ role: 'user', content: currentPrompt, imageBase64: imageBase64 || undefined, userImages: currentUserImages.length > 0 ? currentUserImages : undefined });
          turnPrompt = currentPrompt;
        } else {
          // Continuation turn: system context message telling AI its update was applied
          turnPrompt = `[System: Your previous canvas_update (step ${turnCount - 1}) has been applied successfully. You are now on step ${turnCount}/${MAX_CONTINUATION_TURNS}. Here is a fresh screenshot and JSON of the updated canvas. Continue building the architecture — add the next batch of elements. Remember: do NOT re-output elements you already placed unless modifying them.]`;
          // Add the continuation prompt as a user message so AI sees it in context
          addMessage({ role: 'user', content: turnPrompt, imageBase64: imageBase64 || undefined, isContinuation: true, continuationStep: turnCount });
        }

        // Get current messages for API call
        const currentMessages = useAppStore.getState().messages;

        // Stream the AI response
        setStreamingMessage({ content: '', reasoning: null });
        const { content: responseText, reasoning } = await askOpenRouter(
          turnPrompt,
          imageBase64,
          canvasJson,
          viewportContext,
          currentMessages,
          (update) => {
            setIsLoading(false);
            setStreamingMessage(update);
          },
          isFirstTurn && currentUserImages.length > 0 ? currentUserImages : undefined,
        );
        setStreamingMessage(null);

        // Apply canvas update (with retry logic)
        const canvasWarning = await tryApplyCanvasUpdate(responseText, excalidrawAPI);

        // Track if any turn had a canvas_update block
        if (extractCanvasUpdate(responseText) !== null) {
          hadCanvasUpdate = true;
        }

        // Check for continuation marker BEFORE stripping it
        shouldContinue = hasContinuationMarker(responseText);

        // Build display content
        const cleanedContent = cleanAssistantResponse(responseText);
        const strippedContent = stripContinuationMarker(cleanedContent);
        const displayContent = canvasWarning
          ? `${strippedContent || '*Updated the canvas.*'}\n\n${canvasWarning}`
          : (strippedContent || '*Updated the canvas.*');

        // Add assistant message to store
        addMessage({
          role: 'assistant',
          content: displayContent,
          rawContent: responseText,
          reasoning: reasoning || undefined,
          isContinuation: !isFirstTurn || shouldContinue, // mark as continuation if it's part of a multi-step sequence
          continuationStep: turnCount,
        });

        isFirstTurn = false;

        // Brief pause between turns to let the canvas settle before taking the next screenshot
        if (shouldContinue) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }

      // --- Post-loop validation turn ---
      // After all steps complete, send a fresh screenshot so the AI can visually validate its work.
      // Only do this if we actually applied a canvas_update during the loop.
      if (hadCanvasUpdate) {
        await new Promise(resolve => setTimeout(resolve, 500));

        const { imageBlob: valBlob, canvasJson: valJson, viewportContext: valViewport } = await getCanvasSnapshot(excalidrawAPI);

        let valBase64: string | null = null;
        if (valBlob) {
          try {
            valBase64 = await blobToBase64(valBlob);
          } catch (err) {
            console.error("Failed to convert validation image to base64", err);
          }
        }

        // Only run validation if we have a screenshot to show
        if (valBase64) {
          const valPrompt = `[System: All canvas updates have been applied. Here is a fresh screenshot of the final result. Please validate: are all components visible, properly spaced, and correctly connected? Are labels readable? Is the layout clean? If you see any issues, output a corrective \`\`\`json canvas_update\`\`\` block. If everything looks good, briefly confirm to the user that the diagram is complete.]`;
          addMessage({ role: 'user', content: valPrompt, imageBase64: valBase64, isContinuation: true, continuationStep: turnCount + 1 });

          const valMessages = useAppStore.getState().messages;

          setIsLoading(true);
          setStreamingMessage({ content: '', reasoning: null });
          const { content: valText, reasoning: valReasoning } = await askOpenRouter(
            valPrompt,
            valBase64,
            valJson,
            valViewport,
            valMessages,
            (update) => {
              setIsLoading(false);
              setStreamingMessage(update);
            }
          );
          setStreamingMessage(null);

          // Apply any corrective canvas update from validation
          const valWarning = await tryApplyCanvasUpdate(valText, excalidrawAPI);

          const valCleaned = cleanAssistantResponse(valText);
          const valStripped = stripContinuationMarker(valCleaned);
          const valDisplay = valWarning
            ? `${valStripped || '*Validated the canvas.*'}\n\n${valWarning}`
            : (valStripped || '*Validated the canvas.*');

          // Validation message is NOT marked as continuation — it's the final visible message
          addMessage({
            role: 'assistant',
            content: valDisplay,
            rawContent: valText,
            reasoning: valReasoning || undefined,
          });
        }
      }

    } catch (error: any) {
      addMessage({ role: 'assistant', content: `**Error:** ${error.message}` });
    } finally {
      setIsLoading(false);
      setContinuationTurn(0);
    }
  };

  /**
   * Retry malformed canvas updates up to MAX_RETRY_ATTEMPTS times.
   * Sends the error back to the AI and asks for a corrected JSON block.
   * Returns a warning string if all retries fail, or empty string on success.
   */
  async function retryCanvasUpdate(
    errorDetail: string,
    api: ExcalidrawImperativeAPI
  ): Promise<string> {
    const currentMessages = useAppStore.getState().messages;

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      try {
        const { content: retryText } = await askOpenRouterRetry(currentMessages, errorDetail);
        const retryResult = extractCanvasUpdate(retryText);

        if (retryResult === null) {
          errorDetail = `Retry ${attempt}: No canvas_update block found in response`;
          continue;
        }

        if (!retryResult.ok) {
          errorDetail = `Retry ${attempt}: ${retryResult.error}`;
          continue;
        }

        const applyResult = applyCanvasUpdate(
          retryResult.elements,
          api.getSceneElements(),
          api
        );

        if (applyResult.applied) {
          return ''; // Success on retry
        }

        errorDetail = `Retry ${attempt}: ${applyResult.error}`;
      } catch (retryError: any) {
        errorDetail = `Retry ${attempt} failed: ${retryError.message}`;
      }
    }

    // All retries exhausted — surface error to user
    return `*(Warning: Failed to apply canvas update after ${MAX_RETRY_ATTEMPTS + 1} attempts. Last error: ${errorDetail})*`;
  }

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
    addPendingImage,
    removePendingImage,
  };
}
