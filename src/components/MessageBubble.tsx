import { BrainCircuit, Layers, Clock, FileCode, Image as ImageIcon, Terminal, Check, Loader2, AlertCircle, Activity } from 'lucide-react';
import type { Message } from '../store';
import type { ToolCall } from '../providers/types';
import { cleanAssistantResponse } from '../utils/aiParsing';
import type { QueuedMessage } from '../useArchitect';

function ThoughtProcess({ reasoning, isThinking }: { reasoning: string, isThinking?: boolean }): React.ReactElement | null {
  if (!reasoning) return null;
  return (
    <details className="mb-3 group" open={isThinking}>
      <summary className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-400 hover:text-gray-200 transition-colors select-none">
        <BrainCircuit className="w-3.5 h-3.5" />
        {isThinking ? (
          <span className="animate-pulse">Thinking...</span>
        ) : (
          <span>View thought process</span>
        )}
      </summary>
      <div className="mt-2 p-3 bg-bg-panel/50 border border-border-dark rounded-md text-[12px] text-gray-400 font-mono italic whitespace-pre-wrap leading-relaxed">
        {reasoning}
      </div>
    </details>
  );
}


function ToolActivity({ tools, isStreaming }: { tools?: ToolCall[], isStreaming?: boolean }): React.ReactElement | null {
  if (!tools || tools.length === 0) return null;
  return (
    <div className="mb-3 space-y-1.5">
      {tools.map((tool) => (
        <div key={tool.id} className="flex items-start gap-2 text-[11px] font-mono text-gray-400 bg-bg-panel/50 p-1.5 rounded border border-border-dark border-dashed">
          <div className="mt-0.5 flex-shrink-0">
            {tool.status === 'running' || tool.status === 'pending' ? (
              <Loader2 className="w-3 h-3 text-brand animate-spin" />
            ) : tool.status === 'error' ? (
              <AlertCircle className="w-3 h-3 text-red-500" />
            ) : (
              <Check className="w-3 h-3 text-green-500/70" />
            )}
          </div>
          <div className="flex-1 break-all flex flex-col gap-0.5">
            <span className={tool.status === 'error' ? 'text-red-400' : 'text-gray-300'}>
               {tool.title || tool.name}
            </span>
            {isStreaming && (tool.status === 'running' || tool.status === 'pending') && (
              <span className="text-gray-500 text-[10px]">Processing...</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function CompletedToolActivity({ tools }: { tools?: ToolCall[] }): React.ReactElement | null {
  if (!tools || tools.length === 0) return null;
  return (
    <details className="mb-3 group">
      <summary className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-500 hover:text-gray-300 transition-colors select-none">
        <Terminal className="w-3.5 h-3.5" />
        <span>View system activity ({tools.length})</span>
      </summary>
      <div className="mt-2 space-y-1.5 p-2 bg-bg-panel/40 border border-border-dark rounded-md">
        {tools.map((tool) => (
          <div key={tool.id} className="flex items-start gap-2 text-[11px] font-mono text-gray-400">
             <div className="mt-0.5 flex-shrink-0 opacity-70">
              {tool.status === 'error' ? (
                <AlertCircle className="w-3 h-3 text-red-500" />
              ) : (
                <Check className="w-3 h-3 text-gray-400" />
              )}
            </div>
            <div className="flex-1 break-all">
              <span className={tool.status === 'error' ? 'text-red-400' : 'text-gray-400'}>
                 {tool.title || tool.name}
              </span>
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

export function StreamingMessageBubble({ 
  streamingMessage, 
  continuationTurn 
}: { 
  streamingMessage: { content: string; reasoning: string | null; tools?: ToolCall[] };
  continuationTurn: number;
}): React.ReactElement {
  return (
    <div className="p-3 rounded-lg text-sm leading-relaxed bg-brand/10 border border-brand/20 mr-8 text-gray-200">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-brand">
          <Activity className="w-3.5 h-3.5 animate-pulse" />
          <span>{continuationTurn > 1 ? `Architect (step ${continuationTurn})` : 'Architect (synthesizing...)'}</span>
        </div>
        {continuationTurn > 1 && (
          <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
            <Layers className="w-3 h-3" />
            <span>Step {continuationTurn}</span>
          </div>
        )}
      </div>
      {streamingMessage.tools && streamingMessage.tools.length > 0 && <ToolActivity tools={streamingMessage.tools} isStreaming />}
      {streamingMessage.reasoning && (
        <ThoughtProcess reasoning={streamingMessage.reasoning} isThinking />
      )}
      <div className="whitespace-pre-wrap font-mono text-[13px]">
        {cleanAssistantResponse(streamingMessage.content).replace(/<!--\s*CONTINUE\s*-->/g, '')}
        <span className="inline-block w-1.5 h-4 bg-brand ml-1 animate-pulse align-middle" />
      </div>
    </div>
  );
}

export function QueuedMessageBubble({ msg }: { msg: QueuedMessage }): React.ReactElement {
  return (
    <div className="p-3 rounded-lg text-sm leading-relaxed bg-border-dark/50 ml-8 border border-border-dark border-dashed opacity-80">
      <div className="flex items-center gap-2 mb-2">
        <Clock className="w-3.5 h-3.5 text-gray-500 animate-pulse" />
        <span className="text-xs font-medium text-gray-500">Queued...</span>
      </div>
      
      <div className="whitespace-pre-wrap font-mono text-[13px] text-gray-400">
        {msg.prompt || <em>(No prompt text)</em>}
      </div>

      {(msg.images.length > 0 || msg.fileContexts.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {msg.images.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-bg-dark border border-border-dark text-[11px] text-gray-400">
              <ImageIcon className="w-3 h-3" />
              <span>{msg.images.length} image{msg.images.length > 1 ? 's' : ''}</span>
            </div>
          )}
          {msg.fileContexts.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-bg-dark border border-border-dark text-[11px] text-gray-400">
              <FileCode className="w-3 h-3" />
              <span>{msg.fileContexts.length} file{msg.fileContexts.length > 1 ? 's' : ''}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function MessageBubble({ msg }: { msg: Message }): React.ReactElement {
  return (
    <div 
      className={`p-3 rounded-lg text-sm leading-relaxed ${
        msg.role === 'user' 
          ? 'bg-border-dark ml-8 border border-[#3f3f46]' 
          : 'bg-brand/10 border border-brand/20 mr-8 text-gray-200'
      }`}
    >
      {msg.role === 'assistant' && <div className="text-xs font-semibold text-brand mb-2">Architect</div>}
      {msg.metadata?.tools && msg.metadata.tools.length > 0 && <CompletedToolActivity tools={msg.metadata.tools as ToolCall[]} />}
      {msg.reasoning && <ThoughtProcess reasoning={msg.reasoning} />}
      <div className="whitespace-pre-wrap font-mono text-[13px]">{msg.content}</div>
    </div>
  );
}

export function ContinuationGroup({ steps }: { steps: { msg: Message; index: number }[] }): React.ReactElement {
  const finalStep = steps[steps.length - 1];
  const intermediateSteps = steps.slice(0, -1);

  return (
    <div className="space-y-2">
      {/* Final step message — always visible */}
      <div className="p-3 rounded-lg text-sm leading-relaxed bg-brand/10 border border-brand/20 mr-8 text-gray-200">
        <div className="flex items-center justify-between mb-2">
          <div className="text-xs font-semibold text-brand">Architect</div>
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
                <div key={si} className="p-2.5 bg-bg-panel/60 border border-border-dark rounded-md">
                  <div className="text-[11px] font-medium text-gray-500 mb-1.5">Step {step.msg.metadata?.continuationStep}</div>
                  {step.msg.reasoning && (
                    <details className="mb-2">
                      <summary className="flex items-center gap-1.5 cursor-pointer text-[11px] text-gray-500 hover:text-gray-300 transition-colors select-none">
                        <BrainCircuit className="w-3 h-3" />
                        <span>Thought process</span>
                      </summary>
                      <div className="mt-1.5 p-2 bg-bg-dark/50 border border-border-dark rounded text-[11px] text-gray-500 font-mono italic whitespace-pre-wrap leading-relaxed">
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
        {finalStep.msg.metadata?.tools && finalStep.msg.metadata.tools.length > 0 && <CompletedToolActivity tools={finalStep.msg.metadata.tools as ToolCall[]} />}
        {finalStep.msg.reasoning && <ThoughtProcess reasoning={finalStep.msg.reasoning} />}

        {/* Final step content */}
        <div className="whitespace-pre-wrap font-mono text-[13px]">{finalStep.msg.content}</div>
      </div>
    </div>
  );
}
