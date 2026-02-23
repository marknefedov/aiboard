import { useState } from 'react';

interface UseChatInputReturn {
  prompt: string;
  setPrompt: (value: string) => void;
  pendingImages: string[];
  removePendingImage: (index: number) => void;
  clearPendingImages: () => void;
  handleImageSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

/**
 * Manages chat input state: prompt text and pending image attachments.
 * Extracted from useArchitect to separate UI input state from agent workflow logic.
 */
export function useChatInput(): UseChatInputReturn {
  const [prompt, setPrompt] = useState('');
  const [pendingImages, setPendingImages] = useState<string[]>([]);

  function addPendingImage(base64: string): void {
    setPendingImages(prev => [...prev, base64]);
  }

  function removePendingImage(index: number): void {
    setPendingImages(prev => prev.filter((_, i) => i !== index));
  }

  function clearPendingImages(): void {
    setPendingImages([]);
  }

  function handleImageSelect(e: React.ChangeEvent<HTMLInputElement>): void {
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
  }

  return {
    prompt,
    setPrompt,
    pendingImages,
    removePendingImage,
    clearPendingImages,
    handleImageSelect,
  };
}
