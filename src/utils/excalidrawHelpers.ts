import { exportToBlob, convertToExcalidrawElements, restoreElements } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

type ExcalidrawSkeleton = Record<string, unknown> & { id?: string; type?: string };

/** Convert a Blob to a base64 data URL string */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

interface CanvasSnapshot {
  imageBase64: string | null;
  canvasJson: string;
  viewportContext: string;
}

export async function getCanvasSnapshot(api: ExcalidrawImperativeAPI): Promise<CanvasSnapshot> {
  const elements = api.getSceneElements();
  const appState = api.getAppState();
  let imageBase64: string | null = null;
  
  // Filter out elements with invalid dimensions that would crash exportToBlob
  const validElements = elements.filter((el: ExcalidrawElement) => {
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
      const imageBlob = await exportToBlob({
        elements: validElements,
        mimeType: "image/jpeg",
        appState: {
          viewBackgroundColor: appState.viewBackgroundColor,
          exportBackground: true,
          exportWithDarkMode: appState.theme === 'dark',
        },
        quality: 0.8,
        files: api.getFiles()
      });
      if (imageBlob) {
        imageBase64 = await blobToBase64(imageBlob);
      }
    } catch (err) {
      console.error("exportToBlob failed, continuing without screenshot:", err);
    }
  }

  // Task 3: Enriched JSON with relationship data
  const ALLOWED_KEYS = [
    'type', 'id', 'x', 'y', 'width', 'height', 'strokeColor', 'backgroundColor',
    'fillStyle', 'strokeWidth', 'text', 'containerId', 'fontSize', 'startBinding',
    'endBinding', 'points', 'startArrowhead', 'endArrowhead', 'boundElements',
    'groupIds', 'angle', 'opacity', 'roughness', 'roundness'
  ];

  const canvasJson = JSON.stringify(elements.map((e: ExcalidrawElement) => {
    const base: Record<string, unknown> = {};
    const rec = e as unknown as Record<string, unknown>;
    for (const key of ALLOWED_KEYS) {
      if (rec[key] !== undefined) {
        // Skip default states to save tokens
        if (key === 'angle' && e.angle === 0) continue;
        if (key === 'opacity' && e.opacity === 100) continue;
        if ((key === 'boundElements' || key === 'groupIds') && (!rec[key] || (rec[key] as unknown[]).length === 0)) continue;
        if (key === 'width' && e.type !== 'arrow' && e.type !== 'line' && e.width === 0) continue;
        if (key === 'height' && e.type !== 'arrow' && e.type !== 'line' && e.height === 0) continue;

        base[key] = rec[key];
      }
    }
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

  return { imageBase64, canvasJson, viewportContext };
}

function hydrateNewElements(
  newSkeletons: ExcalidrawSkeleton[], 
  existingMap: Map<string, ExcalidrawElement>
): { elements: ExcalidrawElement[]; error?: string } {
  // Collect existing elements referenced by new arrow/line bindings so
  // convertToExcalidrawElements can resolve start/end bindings correctly.
  const referencedIds = new Set<string>();
  for (const sk of newSkeletons) {
    if (sk.type === 'arrow' || sk.type === 'line') {
      const start = sk.start as { id?: string } | undefined;
      const end = sk.end as { id?: string } | undefined;
      if (start?.id && existingMap.has(start.id)) referencedIds.add(start.id);
      if (end?.id && existingMap.has(end.id)) referencedIds.add(end.id);
    }
  }
  const contextElements = Array.from(referencedIds).map(id => existingMap.get(id)!);
  const newSkeletonIds = new Set(newSkeletons.map((s) => s.id).filter(Boolean));

  // Pass context elements + new skeletons so arrow bindings resolve
  const skeletonsWithContext = [...contextElements, ...newSkeletons];

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const allHydrated = convertToExcalidrawElements(skeletonsWithContext as any[], { regenerateIds: false }) as ExcalidrawElement[];
    // Filter out the context elements — they're already in mergedMap
    return { 
      elements: allHydrated.filter(el => newSkeletonIds.has(el.id) || !existingMap.has(el.id)) 
    };
  } catch (convertError: unknown) {
    console.warn("Element hydration convertError:", convertError);
    // Fallback: try restoreElements for more lenient hydration
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const restored = restoreElements(newSkeletons as any[], null, { 
        refreshDimensions: true, 
        repairBindings: true 
      }) as ExcalidrawElement[];
      return { elements: restored };
    } catch {
      return { 
        elements: [],
        error: `Element hydration failed: ${convertError instanceof Error ? convertError.message : String(convertError)}` 
      };
    }
  }
}

/**
 * Hydrate AI-generated skeleton elements into valid Excalidraw elements.
 * Splits elements into new (hydrated via convertToExcalidrawElements) and 
 * modifications to existing elements (spread-merged).
 */
export function applyCanvasUpdate(
  aiElements: ExcalidrawSkeleton[],
  api: ExcalidrawImperativeAPI
): { applied: boolean; error?: string } {
  try {
    let existingElements = api.getSceneElements();

    const hasClearCanvas = aiElements.some(el => el.type === 'clear_canvas');
    
    if (hasClearCanvas) {
      // Clear the canvas by keeping no existing elements
      existingElements = [];
      // Remove clear_canvas from the elements to process
      aiElements = aiElements.filter(el => el.type !== 'clear_canvas');
    }

    if (aiElements.length === 0) {
      if (hasClearCanvas) {
        api.updateScene({ elements: [] });
      }
      return { applied: true }; // No changes or just cleared
    }

    const existingMap = new Map<string, ExcalidrawElement>(
      existingElements.map(el => [el.id, el])
    );

    // Separate into modifications/deletions vs new elements
    const modifications: ExcalidrawSkeleton[] = [];
    const newSkeletons: ExcalidrawSkeleton[] = [];

    for (const el of aiElements) {
      if (el.id && existingMap.has(el.id)) {
        modifications.push(el);
      } else {
        newSkeletons.push(el);
      }
    }

    // Start with existing elements, apply modifications
    const mergedMap = new Map<string, ExcalidrawElement>(
      existingElements.map(el => [el.id, el])
    );

    for (const mod of modifications) {
      if (!mod.id) continue;
      const existing = mergedMap.get(mod.id);
      if (existing) {
        mergedMap.set(mod.id, { ...existing, ...mod } as ExcalidrawElement);
      }
    }

    // Hydrate new elements using convertToExcalidrawElements
    if (newSkeletons.length > 0) {
      const { elements: hydratedNew, error } = hydrateNewElements(newSkeletons, existingMap);
      
      if (error) {
        return { applied: false, error };
      }

      // Add hydrated elements to the map
      for (const el of hydratedNew) {
        mergedMap.set(el.id, el);
      }
    }

    // Apply the final scene update
    const finalElements = Array.from(mergedMap.values());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    api.updateScene({ elements: finalElements as any });

    return { applied: true };
  } catch (err: unknown) {
    return { applied: false, error: `Scene update failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}
