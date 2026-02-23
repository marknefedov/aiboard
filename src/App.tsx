import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { Send, Settings as SettingsIcon, Loader2, Sparkles, MessageSquare, ImagePlus, X, Trash2, AtSign, FileCode } from 'lucide-react';
import { SettingsModal } from './SettingsModal';
import { useArchitect } from './useArchitect';
import { groupMessages } from './utils/messageGrouping';
import { MessageBubble, ContinuationGroup, StreamingMessageBubble } from './components/MessageBubble';
import { FileExplorer } from './components/FileExplorer';
import { useAppStore } from './store';

export default function App() {
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showFileExplorer, setShowFileExplorer] = useState(false);
  
  const { 
    prompt, setPrompt, isLoading, streamingMessage, messages, handleSubmit, apiKey, continuationTurn,
    pendingImages, handleImageSelect, removePendingImage,
    clearMessages, contextUsage, contextLimit, providerType,
  } = useArchitect(excalidrawAPI, setShowSettings);

  const { fileContexts, removeFileContext, clearFileContexts } = useAppStore();

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingMessage]);

  // Group continuation messages into collapsed display items
  const displayItems = useMemo(() => groupMessages(messages), [messages]);

  // Format token count for display (e.g., 1500 -> "1.5k", 128000 -> "128k")
  const formatTokens = useCallback((n: number) => {
    if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
    return String(n);
  }, []);

  // Context usage ratio for progress bar
  const usageRatio = useMemo(() => {
    if (!contextUsage || !contextLimit) return null;
    return Math.min(contextUsage.totalTokens / contextLimit, 1);
  }, [contextUsage, contextLimit]);

  // Color based on usage level
  const usageColor = useMemo(() => {
    if (usageRatio === null) return '';
    if (usageRatio >= 0.9) return '#ef4444';  // red
    if (usageRatio >= 0.7) return '#f59e0b';  // amber
    return '#22c55e';                          // green
  }, [usageRatio]);

  // Clear file contexts when clearing chat
  const handleClearMessages = useCallback(() => {
    clearMessages();
    clearFileContexts();
  }, [clearMessages, clearFileContexts]);

  return (
    <div className="flex h-screen w-screen bg-bg-dark text-gray-100 overflow-hidden font-sans">
      {/* Canvas Area (Left) */}
      <div className="flex-1 relative border-r border-border-dark shadow-[0_0_40px_rgba(0,0,0,0.5)] z-10 flex flex-col">
        <div className="absolute inset-0">
            <Excalidraw 
            excalidrawAPI={setExcalidrawAPI} 
            theme="dark"
            UIOptions={{
                canvasActions: { loadScene: false, export: false, saveAsImage: false }
            }}
            />
        </div>
      </div>

      {/* Chat Area (Right) */}
      <div className="w-[400px] flex flex-col bg-bg-panel z-20">
        <header className="border-b border-border-dark bg-bg-dark/40 backdrop-blur-sm">
          <div className="h-14 flex items-center justify-between px-4">
            <div className="flex items-center gap-2">
               <MessageSquare className="w-4 h-4 text-gray-400" />
               <span className="font-medium text-sm text-gray-200">AI Architect</span>
               {providerType === 'opencode' && (
                 <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20">
                   OpenCode
                 </span>
               )}
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  onClick={handleClearMessages}
                  disabled={isLoading}
                  className="p-1.5 hover:bg-border-dark rounded-md transition-colors text-gray-400 hover:text-white disabled:opacity-50 cursor-pointer"
                  title="Clear chat history (keeps canvas)"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button 
                onClick={() => setShowSettings(true)}
                className="p-1.5 hover:bg-border-dark rounded-md transition-colors text-gray-400 hover:text-white cursor-pointer"
              >
                <SettingsIcon className="w-4 h-4" />
              </button>
            </div>
          </div>
          {contextUsage && contextLimit && usageRatio !== null && (
            <div className="px-4 pb-2 -mt-1">
              <div className="flex items-center justify-between text-[10px] font-mono text-gray-500 mb-1">
                <span>Context</span>
                <span style={{ color: usageColor }}>
                  {formatTokens(contextUsage.totalTokens)} / {formatTokens(contextLimit)}
                </span>
              </div>
              <div className="h-1 w-full bg-border-dark rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500 ease-out"
                  style={{ width: `${usageRatio * 100}%`, backgroundColor: usageColor }}
                />
              </div>
            </div>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 scroll-smooth">
          {messages.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-3 opacity-50">
                <Sparkles className="w-8 h-8 text-gray-500" />
                <p className="text-sm text-gray-400 max-w-[250px]">
                  Describe an architecture or start drawing. I'll watch the canvas and help you design.
                </p>
            </div>
          )}
          {displayItems.map((item, di) => {
            if (item.type === 'message') {
              return <MessageBubble key={`msg-${item.index}`} msg={item.msg} />;
            }

            return <ContinuationGroup key={`cg-${di}`} steps={item.steps} />;
          })}
          {isLoading && !streamingMessage && (
            <div className="flex items-center gap-2 text-gray-500 text-sm p-3 bg-bg-panel mr-8 rounded-lg border border-border-dark w-fit">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{continuationTurn > 1 ? `Preparing step ${continuationTurn}...` : 'Analyzing canvas...'}</span>
            </div>
          )}
          {streamingMessage && (
             <StreamingMessageBubble streamingMessage={streamingMessage} continuationTurn={continuationTurn} />
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="p-4 bg-bg-dark/80 backdrop-blur-md border-t border-border-dark">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleImageSelect}
          />

          {/* Pending images preview */}
          {pendingImages.length > 0 && (
            <div className="flex gap-2 mb-2 flex-wrap">
              {pendingImages.map((img, i) => (
                <div key={i} className="relative group">
                  <img src={img} className="w-12 h-12 object-cover rounded-md border border-border-dark" />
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

          {/* File context chips (OpenCode only) */}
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
              {/* File reference button (OpenCode only) */}
              {providerType === 'opencode' && (
                <button
                  type="button"
                  onClick={() => setShowFileExplorer(true)}
                  disabled={isLoading}
                  className="p-1.5 text-gray-400 hover:text-brand hover:bg-brand/10 rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  title="Reference project files (@)"
                >
                  <AtSign className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoading}
                className="p-1.5 text-gray-400 hover:text-white hover:bg-border-dark rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                title="Attach images"
              >
                <ImagePlus className="w-4 h-4" />
              </button>
              <button 
                type="submit"
                disabled={!prompt.trim() || isLoading}
                className="p-1.5 bg-brand text-white rounded-lg hover:bg-brand-hover disabled:opacity-50 disabled:hover:bg-brand transition-colors shadow-[0_0_10px_rgba(255,51,102,0.4)] cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </div>
      </div>

      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {showFileExplorer && <FileExplorer onClose={() => setShowFileExplorer(false)} />}
    </div>
  );
}
