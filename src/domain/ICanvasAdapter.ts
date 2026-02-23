export interface CanvasSnapshot {
  imageBase64: string | null;
  canvasJson: string;
  viewportContext: string;
}

export interface CanvasUpdateResult {
  applied: boolean;
  error?: string;
}

export interface ICanvasAdapter {
  getSnapshot(): Promise<CanvasSnapshot>;
  applyUpdate(elements: any[]): CanvasUpdateResult;
}
