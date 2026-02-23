import { useEffect, useMemo } from 'react';
import { Sparkles, Activity } from 'lucide-react';
import { MessageBubble, ContinuationGroup, StreamingMessageBubble, QueuedMessageBubble } from './MessageBubble';
import { groupMessages } from '../utils/messageGrouping';
import type { Message, QueuedMessage } from '../store';
import type { ActivityItem } from '../domain/IAIProvider';

interface MessageListProps {
  messages: Message[];
  queuedMessages: QueuedMessage[];
  isLoading: boolean;
  streamingMessage: { content: string; reasoning: string | null; activities?: ActivityItem[] } | null;
  continuationTurn: number;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
}

export function MessageList({
  messages,
  queuedMessages,
  isLoading,
  streamingMessage,
  continuationTurn,
  messagesEndRef,
}: MessageListProps): React.ReactElement {
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingMessage, messagesEndRef]);

  const displayItems = useMemo(() => groupMessages(messages), [messages]);

  return (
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
        <div className="flex items-center gap-2 text-gray-400 text-sm p-3 bg-brand/5 border border-brand/20 mr-8 rounded-lg w-fit shadow-sm shadow-brand/5 animate-border-glow">
          <Activity className="w-4 h-4 animate-pulse text-brand" />
          <span className="font-mono text-[13px]">
            {continuationTurn > 1 ? `Preparing step ${continuationTurn}...` : 'Analyzing workspace...'}
          </span>
          <span className="inline-flex gap-[3px] ml-1">
            <span className="w-1 h-1 rounded-full bg-brand/70 animate-dot-bounce" />
            <span className="w-1 h-1 rounded-full bg-brand/70 animate-dot-bounce-d1" />
            <span className="w-1 h-1 rounded-full bg-brand/70 animate-dot-bounce-d2" />
          </span>
        </div>
      )}

      {streamingMessage && (
        <StreamingMessageBubble streamingMessage={streamingMessage} continuationTurn={continuationTurn} />
      )}

      {queuedMessages.map((msg) => (
        <QueuedMessageBubble key={msg.id} msg={msg} />
      ))}

      <div ref={messagesEndRef} />
    </div>
  );
}
