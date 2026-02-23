import { useState } from 'react';
import { useAppStore } from './store';
import { Settings, Key, Cpu, X } from 'lucide-react';

export interface SettingsModalProps {
  onClose: () => void;
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const { apiKey, setApiKey, model, setModel } = useAppStore();
  const [localKey, setLocalKey] = useState(apiKey);
  const [localModel, setLocalModel] = useState(model);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setApiKey(localKey);
    setModel(localModel);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <form 
        onSubmit={handleSave}
        className="bg-[#18181b] border border-[#27272a] rounded-xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="flex items-center justify-between p-4 border-b border-[#27272a]">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Settings className="w-5 h-5 text-[#ff3366]" />
            Configuration
          </h2>
          <button 
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        
        <div className="p-6 space-y-6">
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
              className="w-full bg-[#09090b] border border-[#27272a] rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[#ff3366] transition-all font-mono placeholder:text-gray-600"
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
              className="w-full bg-[#09090b] border border-[#27272a] rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[#ff3366] transition-all font-mono text-blue-400"
            />
          </div>
        </div>

        <div className="p-4 bg-[#09090b]/50 border-t border-[#27272a] flex justify-end gap-3">
          <button 
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-400 hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button 
            type="submit"
            className="px-4 py-2 text-sm bg-[#ff3366] hover:bg-[#ff1a53] text-white rounded-md font-medium transition-colors shadow-[0_0_15px_rgba(255,51,102,0.3)]"
          >
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
