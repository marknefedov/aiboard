import { useState, useRef, useEffect, useMemo } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { Send, Settings as SettingsIcon, Loader2, Sparkles, MessageSquare, ImagePlus, X } from 'lucide-react';
import { SettingsModal } from './SettingsModal';
import { useArchitect } from './useArchitect';
import { groupMessages } from './utils/messageGrouping';
import { MessageBubble, ContinuationGroup, StreamingMessageBubble } from './components/MessageBubble';

export default function App() {
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  
  const { 
    prompt, setPrompt, isLoading, streamingMessage, messages, handleSubmit, apiKey, continuationTurn,
    pendingImages, handleImageSelect, removePendingImage,
  } = useArchitect(excalidrawAPI, setShowSettings);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingMessage]);

  // Group continuation messages into collapsed display items
  const displayItems = useMemo(() => groupMessages(messages), [messages]);

  return (
    <div className="flex h-screen w-screen bg-[#09090b] text-gray-100 overflow-hidden font-sans">
      {/* Canvas Area (Left) */}
      <div className="flex-1 relative border-r border-[#27272a] shadow-[0_0_40px_rgba(0,0,0,0.5)] z-10 flex flex-col">
        <div className="absolute inset-0">
            <Excalidraw 
            excalidrawAPI={(api) => setExcalidrawAPI(api)} 
            theme="dark"
            UIOptions={{
                canvasActions: { loadScene: false, export: false, saveAsImage: false }
            }}
            />
        </div>
      </div>

      {/* Chat Area (Right) */}
      <div className="w-[400px] flex flex-col bg-[#18181b] z-20">
        <header className="h-14 border-b border-[#27272a] flex items-center justify-between px-4 bg-[#09090b]/40 backdrop-blur-sm">
          <div className="flex items-center gap-2">
             <MessageSquare className="w-4 h-4 text-gray-400" />
             <span className="font-medium text-sm text-gray-200">AI Architect</span>
          </div>
          <button 
            onClick={() => setShowSettings(true)}
            className="p-1.5 hover:bg-[#27272a] rounded-md transition-colors text-gray-400 hover:text-white cursor-pointer"
          >
            <SettingsIcon className="w-4 h-4" />
          </button>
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
            <div className="flex items-center gap-2 text-gray-500 text-sm p-3 bg-[#18181b] mr-8 rounded-lg border border-[#27272a] w-fit">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{continuationTurn > 1 ? `Preparing step ${continuationTurn}...` : 'Analyzing canvas...'}</span>
            </div>
          )}
          {streamingMessage && (
             <StreamingMessageBubble streamingMessage={streamingMessage} continuationTurn={continuationTurn} />
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="p-4 bg-[#09090b]/80 backdrop-blur-md border-t border-[#27272a]">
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
                  <img src={img} className="w-12 h-12 object-cover rounded-md border border-[#27272a]" />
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
          <form onSubmit={handleSubmit} className="relative">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={apiKey ? "Describe architectural changes..." : "Configure API Key first..."}
              className="w-full bg-[#18181b] border border-[#27272a] rounded-xl pl-4 pr-20 py-3 text-sm focus:outline-none focus:ring-1 focus:ring-[#ff3366] transition-all resize-none font-mono text-gray-200 placeholder:text-gray-600 shadow-inner"
              rows={3}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
            <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isLoading}
                className="p-1.5 text-gray-400 hover:text-white hover:bg-[#27272a] rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                title="Attach images"
              >
                <ImagePlus className="w-4 h-4" />
              </button>
              <button 
                type="submit"
                disabled={!prompt.trim() || isLoading}
                className="p-1.5 bg-[#ff3366] text-white rounded-lg hover:bg-[#ff1a53] disabled:opacity-50 disabled:hover:bg-[#ff3366] transition-colors shadow-[0_0_10px_rgba(255,51,102,0.4)] cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </div>
      </div>

      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </div>
  );
}