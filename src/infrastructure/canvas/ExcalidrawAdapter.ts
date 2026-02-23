import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { getCanvasSnapshot, applyCanvasUpdate } from '../../utils/excalidrawHelpers';
import type { ICanvasAdapter, CanvasSnapshot, CanvasUpdateResult } from '../../domain/ICanvasAdapter';

export class ExcalidrawAdapter implements ICanvasAdapter {
  private api: ExcalidrawImperativeAPI;

  constructor(api: ExcalidrawImperativeAPI) {
    this.api = api;
  }

  async getSnapshot(): Promise<CanvasSnapshot> {
    return getCanvasSnapshot(this.api);
  }

  applyUpdate(elements: any[]): CanvasUpdateResult {
    return applyCanvasUpdate(elements, this.api);
  }
}
