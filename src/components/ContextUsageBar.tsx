import { useMemo } from 'react';
import type { ContextUsage } from '../store';
import { formatTokens, computeUsageRatio, getUsageColor } from '../utils/metrics';

interface ContextUsageBarProps {
  contextUsage: ContextUsage;
  contextLimit: number;
}

export function ContextUsageBar({ contextUsage, contextLimit }: ContextUsageBarProps): React.ReactElement {
  const ratio = useMemo(
    () => computeUsageRatio(contextUsage.totalTokens, contextLimit),
    [contextUsage.totalTokens, contextLimit],
  );

  const color = useMemo(() => getUsageColor(ratio), [ratio]);

  return (
    <div className="px-4 pb-2 -mt-1">
      <div className="flex items-center justify-between text-[10px] font-mono text-gray-500 mb-1">
        <span>Context</span>
        <span style={{ color }}>
          {formatTokens(contextUsage.totalTokens)} / {formatTokens(contextLimit)}
        </span>
      </div>
      <div className="h-1 w-full bg-border-dark rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500 ease-out"
          style={{ width: `${ratio * 100}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
