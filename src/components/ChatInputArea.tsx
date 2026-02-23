import { Send, ImagePlus, X, AtSign, FileCode } from 'lucide-react';
import type { FileContext } from '../domain/IAIProvider';

interface ChatInputAreaProps {
  prompt: string;
  setPrompt: (value: string) => void;
  handleSubmit: (e?: React.FormEvent) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  handleImageSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  pendingImages: string[];
  removePendingImage: (index: number) => void;
  fileContexts: FileContext[];
  removeFileContext: (index: number) => void;
  providerType: string;
  apiKey: string;
  onShowFileExplorer: () => void;
}

export function ChatInputArea({
  prompt,
  setPrompt,
  handleSubmit,
  fileInputRef,
  handleImageSelect,
  pendingImages,
  removePendingImage,
  fileContexts,
  removeFileContext,
  providerType,
  apiKey,
  onShowFileExplorer,
}: ChatInputAreaProps): React.ReactElement {
  return (
    <div className="p-4 bg-bg-dark/80 backdrop-blur-md border-t border-border-dark">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleImageSelect}
      />

      {pendingImages.length > 0 && (
        <div className="flex gap-2 mb-2 flex-wrap">
          {pendingImages.map((img, i) => (
            <div key={i} className="relative group">
              <img src={img} className="w-12 h-12 object-cover rounded-md border border-border-dark" alt="Pending upload" />
              <button
                type="button"
                onClick={() => removePendingImage(i)}
                className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-red-500 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              >
                <X className="w-2.5 h-2.5 text-white" />
              </button>
            </div>
          ))}
        </div>
      )}

      {fileContexts.length > 0 && (
        <div className="flex gap-1.5 mb-2 flex-wrap">
          {fileContexts.map((file, i) => (
            <div
              key={`${file.path}-${i}`}
              className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-brand/10 border border-brand/20 text-[11px] font-mono text-brand group"
            >
              <FileCode className="w-3 h-3 flex-shrink-0" />
              <span className="truncate max-w-[140px]" title={file.path}>
                {file.path.split('/').pop()}
              </span>
              <button
                type="button"
                onClick={() => removeFileContext(i)}
                className="text-brand/50 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="relative">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            providerType === 'openrouter' && !apiKey
              ? "Configure API Key first..."
              : "Describe architectural changes..."
          }
          className="w-full bg-bg-panel border border-border-dark rounded-xl pl-4 pr-20 py-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all resize-none font-mono text-gray-200 placeholder:text-gray-600 shadow-inner"
          rows={3}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit();
            }
          }}
        />
        <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
          {providerType === 'opencode' && (
            <button
              type="button"
              onClick={onShowFileExplorer}
              className="p-1.5 text-gray-400 hover:text-brand hover:bg-brand/10 rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
              title="Reference project files (@)"
            >
              <AtSign className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="p-1.5 text-gray-400 hover:text-white hover:bg-border-dark rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
            title="Attach images"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
          <button
            type="submit"
            disabled={!prompt.trim()}
            className="p-1.5 bg-brand text-white rounded-lg hover:bg-brand-hover disabled:opacity-50 disabled:hover:bg-brand transition-colors shadow-[0_0_10px_rgba(255,51,102,0.4)] cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
