import { useState, useRef, useEffect, useMemo } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { Send, Settings as SettingsIcon, Loader2, Sparkles, MessageSquare, BrainCircuit, Layers, ImagePlus, X } from 'lucide-react';
import { SettingsModal } from './SettingsModal';
import { useArchitect, cleanAssistantResponse } from './useArchitect';
import type { Message } from './store';

/** A regular single message or a group of continuation steps */
type DisplayItem =
  | { type: 'message'; msg: Message; index: number }
  | { type: 'continuation-group'; steps: { msg: Message; index: number }[] };

export default function App() {
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  
  const { 
    prompt, setPrompt, isLoading, streamingMessage, messages, handleSubmit, apiKey, continuationTurn,
    pendingImages, addPendingImage, removePendingImage,
  } = useArchitect(excalidrawAPI, setShowSettings);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingMessage]);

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

  // Group continuation messages into collapsed display items
  const displayItems = useMemo((): DisplayItem[] => {
    const items: DisplayItem[] = [];
    let i = 0;
    while (i < messages.length) {
      const msg = messages[i];

      // Skip continuation user messages (system context — not user-authored)
      if (msg.role === 'user' && msg.isContinuation) {
        i++;
        continue;
      }

      // If this is a continuation assistant message, collect all steps into a group
      if (msg.role === 'assistant' && msg.isContinuation) {
        const steps: { msg: Message; index: number }[] = [];
        while (i < messages.length) {
          const m = messages[i];
          if (m.role === 'assistant' && m.isContinuation) {
            steps.push({ msg: m, index: i });
            i++;
          } else if (m.role === 'user' && m.isContinuation) {
            // Skip continuation system user messages within the group
            i++;
          } else {
            break;
          }
        }
        if (steps.length > 0) {
          items.push({ type: 'continuation-group', steps });
        }
        continue;
      }

      // Regular message (non-continuation user or assistant)
      items.push({ type: 'message', msg, index: i });
      i++;
    }
    return items;
  }, [messages]);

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
              const msg = item.msg;
              return (
                <div 
                  key={`msg-${item.index}`} 
                  className={`p-3 rounded-lg text-sm leading-relaxed ${
                    msg.role === 'user' 
                      ? 'bg-[#27272a] ml-8 border border-[#3f3f46]' 
                      : 'bg-[#ff3366]/10 border border-[#ff3366]/20 mr-8 text-gray-200'
                  }`}
                >
                  {msg.role === 'assistant' && <div className="text-xs font-semibold text-[#ff3366] mb-2">Architect</div>}
                  {msg.reasoning && (
                    <details className="mb-3 group">
                      <summary className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-400 hover:text-gray-200 transition-colors select-none">
                        <BrainCircuit className="w-3.5 h-3.5" />
                        <span>View thought process</span>
                      </summary>
                      <div className="mt-2 p-3 bg-[#18181b]/50 border border-[#27272a] rounded-md text-[12px] text-gray-400 font-mono italic whitespace-pre-wrap leading-relaxed">
                        {msg.reasoning}
                      </div>
                    </details>
                  )}
                  <div className="whitespace-pre-wrap font-mono text-[13px]">{msg.content}</div>
                </div>
              );
            }

            // Continuation group: show final step expanded, intermediate steps collapsed
            const { steps } = item;
            const finalStep = steps[steps.length - 1];
            const intermediateSteps = steps.slice(0, -1);

            return (
              <div key={`cg-${di}`} className="space-y-2">
                {/* Final step message — always visible */}
                <div className="p-3 rounded-lg text-sm leading-relaxed bg-[#ff3366]/10 border border-[#ff3366]/20 mr-8 text-gray-200">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-xs font-semibold text-[#ff3366]">Architect</div>
                    <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                      <Layers className="w-3 h-3" />
                      <span>Built in {steps.length} {steps.length === 1 ? 'step' : 'steps'}</span>
                    </div>
                  </div>

                  {/* Collapsed intermediate steps */}
                  {intermediateSteps.length > 0 && (
                    <details className="mb-3">
                      <summary className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-500 hover:text-gray-300 transition-colors select-none">
                        <Layers className="w-3.5 h-3.5" />
                        <span>View {intermediateSteps.length} intermediate {intermediateSteps.length === 1 ? 'step' : 'steps'}</span>
                      </summary>
                      <div className="mt-2 space-y-2">
                        {intermediateSteps.map((step, si) => (
                          <div key={si} className="p-2.5 bg-[#18181b]/60 border border-[#27272a] rounded-md">
                            <div className="text-[11px] font-medium text-gray-500 mb-1.5">Step {step.msg.continuationStep}</div>
                            {step.msg.reasoning && (
                              <details className="mb-2">
                                <summary className="flex items-center gap-1.5 cursor-pointer text-[11px] text-gray-500 hover:text-gray-300 transition-colors select-none">
                                  <BrainCircuit className="w-3 h-3" />
                                  <span>Thought process</span>
                                </summary>
                                <div className="mt-1.5 p-2 bg-[#09090b]/50 border border-[#27272a] rounded text-[11px] text-gray-500 font-mono italic whitespace-pre-wrap leading-relaxed">
                                  {step.msg.reasoning}
                                </div>
                              </details>
                            )}
                            <div className="whitespace-pre-wrap font-mono text-[12px] text-gray-400">{step.msg.content}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}

                  {/* Final step reasoning */}
                  {finalStep.msg.reasoning && (
                    <details className="mb-3 group">
                      <summary className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-400 hover:text-gray-200 transition-colors select-none">
                        <BrainCircuit className="w-3.5 h-3.5" />
                        <span>View thought process</span>
                      </summary>
                      <div className="mt-2 p-3 bg-[#18181b]/50 border border-[#27272a] rounded-md text-[12px] text-gray-400 font-mono italic whitespace-pre-wrap leading-relaxed">
                        {finalStep.msg.reasoning}
                      </div>
                    </details>
                  )}

                  {/* Final step content */}
                  <div className="whitespace-pre-wrap font-mono text-[13px]">{finalStep.msg.content}</div>
                </div>
              </div>
            );
          })}
          {isLoading && !streamingMessage && (
            <div className="flex items-center gap-2 text-gray-500 text-sm p-3 bg-[#18181b] mr-8 rounded-lg border border-[#27272a] w-fit">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{continuationTurn > 1 ? `Preparing step ${continuationTurn}...` : 'Analyzing canvas...'}</span>
            </div>
          )}
          {streamingMessage && (
             <div className="p-3 rounded-lg text-sm leading-relaxed bg-[#ff3366]/10 border border-[#ff3366]/20 mr-8 text-gray-200">
               <div className="flex items-center justify-between mb-2">
                 <div className="text-xs font-semibold text-[#ff3366]">
                   {continuationTurn > 1 ? `Architect (step ${continuationTurn})` : 'Architect (thinking...)'}
                 </div>
                 {continuationTurn > 1 && (
                   <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                     <Layers className="w-3 h-3" />
                     <span>Step {continuationTurn}</span>
                   </div>
                 )}
               </div>
               {streamingMessage.reasoning && (
                 <details className="mb-3 group" open>
                   <summary className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-400 hover:text-gray-200 transition-colors select-none">
                     <BrainCircuit className="w-3.5 h-3.5" />
                     <span className="animate-pulse">Thinking...</span>
                   </summary>
                   <div className="mt-2 p-3 bg-[#18181b]/50 border border-[#27272a] rounded-md text-[12px] text-gray-400 font-mono italic whitespace-pre-wrap leading-relaxed">
                     {streamingMessage.reasoning}
                   </div>
                 </details>
               )}
               <div className="whitespace-pre-wrap font-mono text-[13px]">
                   {cleanAssistantResponse(streamingMessage.content).replace(/<!--\s*CONTINUE\s*-->/g, '')}
                  <span className="inline-block w-1.5 h-4 bg-[#ff3366] ml-1 animate-pulse align-middle" />
               </div>
             </div>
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