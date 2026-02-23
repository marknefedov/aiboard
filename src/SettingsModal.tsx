import { useState } from 'react';
import { useAppStore, type ProviderType } from './store';
import { Settings, Key, Cpu, X, Server, Terminal, ExternalLink, ChevronDown, Copy, Check } from 'lucide-react';
import { useOpenCodeConnection } from './hooks/useOpenCodeConnection';
import { ConnectionStatus } from './components/ConnectionStatus';

interface SettingsModalProps {
  onClose: () => void;
}

export function SettingsModal({ onClose }: SettingsModalProps): React.ReactElement {
  const {
    apiKey, setApiKey, model, setModel,
    provider, setProvider,
    opencodeServerUrl, setOpencodeServerUrl,
    opencodeModel, setOpencodeModel,
  } = useAppStore();

  const [localKey, setLocalKey] = useState(apiKey);
  const [localModel, setLocalModel] = useState(model);
  const [localProvider, setLocalProvider] = useState<ProviderType>(provider);
  const [localServerUrl, setLocalServerUrl] = useState(opencodeServerUrl);
  const [localOpencodeModel, setLocalOpencodeModel] = useState(opencodeModel);
  const [copiedCommand, setCopiedCommand] = useState(false);

  // Delegate network logic to the extracted hook
  const { healthStatus, models, modelsLoading, checkHealth } = useOpenCodeConnection(
    localServerUrl,
    localProvider === 'opencode',
  );

  function handleSave(e: React.FormEvent): void {
    e.preventDefault();
    setProvider(localProvider);
    if (localProvider === 'openrouter') {
      setApiKey(localKey);
      setModel(localModel);
    } else {
      setOpencodeServerUrl(localServerUrl);
      setOpencodeModel(localOpencodeModel);
    }
    onClose();
  }

  const corsOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const serveCommand = `opencode serve --cors ${corsOrigin}`;

  async function handleCopyCommand(): Promise<void> {
    try {
      await navigator.clipboard.writeText(serveCommand);
      setCopiedCommand(true);
      setTimeout(() => setCopiedCommand(false), 2000);
    } catch {
      // Clipboard API may not be available
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSave}
        className="bg-bg-panel border border-border-dark rounded-xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between p-4 border-b border-border-dark">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Settings className="w-5 h-5 text-brand" />
            Configuration
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Provider Toggle */}
        <div className="px-6 pt-5 pb-2">
          <div className="flex rounded-lg border border-border-dark overflow-hidden">
            <button
              type="button"
              onClick={() => setLocalProvider('openrouter')}
              className={`flex-1 px-4 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                localProvider === 'openrouter'
                  ? 'bg-brand/15 text-brand border-r border-brand/30'
                  : 'bg-bg-dark text-gray-400 hover:text-gray-200 border-r border-border-dark'
              }`}
            >
              OpenRouter
            </button>
            <button
              type="button"
              onClick={() => setLocalProvider('opencode')}
              className={`flex-1 px-4 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                localProvider === 'opencode'
                  ? 'bg-brand/15 text-brand'
                  : 'bg-bg-dark text-gray-400 hover:text-gray-200'
              }`}
            >
              OpenCode
            </button>
          </div>
        </div>

        <div className="p-6 pt-4 space-y-5">
          {localProvider === 'openrouter'
            ? <OpenRouterSettings
                localKey={localKey}
                setLocalKey={setLocalKey}
                localModel={localModel}
                setLocalModel={setLocalModel}
              />
            : <OpenCodeSettings
                serveCommand={serveCommand}
                copiedCommand={copiedCommand}
                onCopyCommand={handleCopyCommand}
                localServerUrl={localServerUrl}
                setLocalServerUrl={setLocalServerUrl}
                healthStatus={healthStatus}
                onRetryHealth={() => checkHealth(localServerUrl)}
                models={models}
                modelsLoading={modelsLoading}
                localOpencodeModel={localOpencodeModel}
                setLocalOpencodeModel={setLocalOpencodeModel}
              />
          }
        </div>

        <div className="p-4 bg-bg-dark/50 border-t border-border-dark flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-400 hover:text-white transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 text-sm bg-brand hover:bg-brand-hover text-white rounded-md font-medium transition-colors shadow-[0_0_15px_rgba(255,51,102,0.3)] cursor-pointer"
          >
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}

// --- Sub-components ---

interface OpenRouterSettingsProps {
  localKey: string;
  setLocalKey: (key: string) => void;
  localModel: string;
  setLocalModel: (model: string) => void;
}

function OpenRouterSettings({ localKey, setLocalKey, localModel, setLocalModel }: OpenRouterSettingsProps): React.ReactElement {
  return (
    <>
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-300 flex items-center gap-2">
          <Key className="w-4 h-4" />
          OpenRouter API Key
        </label>
        <input
          type="password"
          value={localKey}
          onChange={(e) => setLocalKey(e.target.value)}
          placeholder="sk-or-v1-..."
          className="w-full bg-bg-dark border border-border-dark rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all font-mono placeholder:text-gray-600"
        />
        <p className="text-xs text-gray-500">Stored locally in your browser.</p>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-300 flex items-center gap-2">
          <Cpu className="w-4 h-4" />
          Model (OpenRouter ID)
        </label>
        <input
          type="text"
          value={localModel}
          onChange={(e) => setLocalModel(e.target.value)}
          placeholder="moonshotai/kimi-k2.5"
          className="w-full bg-bg-dark border border-border-dark rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all font-mono text-blue-400"
        />
      </div>
    </>
  );
}

interface OpenCodeSettingsProps {
  serveCommand: string;
  copiedCommand: boolean;
  onCopyCommand: () => void;
  localServerUrl: string;
  setLocalServerUrl: (url: string) => void;
  healthStatus: ReturnType<typeof useOpenCodeConnection>['healthStatus'];
  onRetryHealth: () => void;
  models: ReturnType<typeof useOpenCodeConnection>['models'];
  modelsLoading: boolean;
  localOpencodeModel: string;
  setLocalOpencodeModel: (model: string) => void;
}

function OpenCodeSettings({
  serveCommand, copiedCommand, onCopyCommand,
  localServerUrl, setLocalServerUrl,
  healthStatus, onRetryHealth,
  models, modelsLoading,
  localOpencodeModel, setLocalOpencodeModel,
}: OpenCodeSettingsProps): React.ReactElement {
  return (
    <>
      {/* Getting Started instructions */}
      <div className="rounded-lg border border-border-dark bg-bg-dark/60 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-gray-300">
          <Terminal className="w-4 h-4 text-brand" />
          Getting Started
        </div>
        <p className="text-xs text-gray-400 leading-relaxed">
          Run this command in your project directory to connect OpenCode to this app:
        </p>
        <div className="relative group">
          <pre className="bg-bg-dark border border-border-dark rounded-md px-3 py-2.5 text-xs font-mono text-green-400 overflow-x-auto whitespace-nowrap pr-10">
            {serveCommand}
          </pre>
          <button
            type="button"
            onClick={onCopyCommand}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-500 hover:text-white hover:bg-border-dark transition-all opacity-0 group-hover:opacity-100 cursor-pointer"
            title="Copy command"
          >
            {copiedCommand ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
        <a
          href="https://opencode.ai/docs"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-brand transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          opencode.ai/docs
        </a>
      </div>

      {/* Server URL */}
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-300 flex items-center gap-2">
          <Server className="w-4 h-4" />
          Server URL
        </label>
        <input
          type="text"
          value={localServerUrl}
          onChange={(e) => setLocalServerUrl(e.target.value)}
          placeholder="http://localhost:4096"
          className="w-full bg-bg-dark border border-border-dark rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all font-mono text-blue-400"
        />
        <ConnectionStatus healthStatus={healthStatus} onRetry={onRetryHealth} />
      </div>

      {/* Model Dropdown */}
      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-300 flex items-center gap-2">
          <Cpu className="w-4 h-4" />
          Model
        </label>
        {models.length > 0 ? (
          <div className="relative">
            <select
              value={localOpencodeModel}
              onChange={(e) => setLocalOpencodeModel(e.target.value)}
              className="w-full bg-bg-dark border border-border-dark rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all font-mono text-blue-400 appearance-none cursor-pointer"
            >
              <option value="">Select a model...</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.providerName} / {m.label}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
          </div>
        ) : (
          <input
            type="text"
            value={localOpencodeModel}
            onChange={(e) => setLocalOpencodeModel(e.target.value)}
            placeholder={modelsLoading ? 'Loading models...' : 'anthropic/claude-sonnet-4'}
            disabled={modelsLoading}
            className="w-full bg-bg-dark border border-border-dark rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all font-mono text-blue-400 placeholder:text-gray-600 disabled:opacity-50"
          />
        )}
        <p className="text-xs text-gray-500">
          {models.length > 0
            ? 'Populated from your OpenCode config.'
            : 'Connect to the server to load available models.'}
        </p>
      </div>
    </>
  );
}
