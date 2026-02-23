import { Wifi, WifiOff, Loader2 } from 'lucide-react';
import type { HealthStatus } from '../hooks/useOpenCodeConnection';

interface ConnectionStatusProps {
  healthStatus: HealthStatus;
  onRetry: () => void;
}

export function ConnectionStatus({ healthStatus, onRetry }: ConnectionStatusProps): React.ReactElement {
  if (healthStatus === 'loading') {
    return (
      <div className="flex items-center gap-2 text-xs">
        <Loader2 className="w-3 h-3 animate-spin text-gray-400" />
        <span className="text-gray-400">Connecting...</span>
      </div>
    );
  }

  if (healthStatus?.healthy) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <Wifi className="w-3 h-3 text-green-400" />
        <span className="text-green-400">
          Connected to OpenCode (v{healthStatus.version})
        </span>
      </div>
    );
  }

  if (healthStatus === null) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <WifiOff className="w-3 h-3 text-gray-500" />
        <span className="text-gray-500">Not checked</span>
      </div>
    );
  }

  // Failed connection
  return (
    <div className="flex items-center gap-2 text-xs">
      <WifiOff className="w-3 h-3 text-red-400" />
      <span className="text-red-400">Not connected</span>
      <button
        type="button"
        onClick={onRetry}
        className="ml-auto text-gray-400 hover:text-white text-xs underline cursor-pointer"
      >
        Retry
      </button>
    </div>
  );
}
