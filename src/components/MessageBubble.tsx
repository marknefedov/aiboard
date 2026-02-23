import { BrainCircuit, Layers } from 'lucide-react';
import type { Message } from '../store';
import { cleanAssistantResponse } from '../utils/aiParsing';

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

export function StreamingMessageBubble({ 
  streamingMessage, 
  continuationTurn 
}: { 
  streamingMessage: { content: string; reasoning: string | null };
  continuationTurn: number;
}): React.ReactElement {
  return (
    <div className="p-3 rounded-lg text-sm leading-relaxed bg-brand/10 border border-brand/20 mr-8 text-gray-200">
      <div className="flex items-center justify-between mb-2">
        <div className="text-xs font-semibold text-brand">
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
        <ThoughtProcess reasoning={streamingMessage.reasoning} isThinking />
      )}
      <div className="whitespace-pre-wrap font-mono text-[13px]">
        {cleanAssistantResponse(streamingMessage.content).replace(/<!--\s*CONTINUE\s*-->/g, '')}
        <span className="inline-block w-1.5 h-4 bg-brand ml-1 animate-pulse align-middle" />
      </div>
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
        {finalStep.msg.reasoning && <ThoughtProcess reasoning={finalStep.msg.reasoning} />}

        {/* Final step content */}
        <div className="whitespace-pre-wrap font-mono text-[13px]">{finalStep.msg.content}</div>
      </div>
    </div>
  );
}
