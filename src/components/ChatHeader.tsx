import { SettingsIcon, MessageSquare, Trash2 } from 'lucide-react';
import { ContextUsageBar } from './ContextUsageBar';
import type { ContextUsage } from '../store';

interface ChatHeaderProps {
  providerType: string;
  hasMessages: boolean;
  isLoading: boolean;
  contextUsage: ContextUsage | null;
  contextLimit: number | null;
  onClearMessages: () => void;
  onShowSettings: () => void;
}

export function ChatHeader({
  providerType,
  hasMessages,
  isLoading,
  contextUsage,
  contextLimit,
  onClearMessages,
  onShowSettings,
}: ChatHeaderProps): React.ReactElement {
  return (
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
          {hasMessages && (
            <button
              onClick={onClearMessages}
              disabled={isLoading}
              className="p-1.5 hover:bg-border-dark rounded-md transition-colors text-gray-400 hover:text-white disabled:opacity-50 cursor-pointer"
              title="Clear chat history (keeps canvas)"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={onShowSettings}
            className="p-1.5 hover:bg-border-dark rounded-md transition-colors text-gray-400 hover:text-white cursor-pointer"
          >
            <SettingsIcon className="w-4 h-4" />
          </button>
        </div>
      </div>
      {contextUsage && contextLimit && (
        <ContextUsageBar contextUsage={contextUsage} contextLimit={contextLimit} />
      )}
    </header>
  );
}
