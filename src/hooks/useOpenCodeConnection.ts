import { useState, useEffect, useCallback } from 'react';
import { checkOpenCodeHealth, fetchOpenCodeModels } from '../providers/opencode';

interface ModelOption {
  id: string;
  label: string;
  providerName: string;
}

interface HealthResult {
  healthy: boolean;
  version: string;
}

export type HealthStatus = HealthResult | 'loading' | null;

interface UseOpenCodeConnectionReturn {
  healthStatus: HealthStatus;
  models: ModelOption[];
  modelsLoading: boolean;
  checkHealth: (url: string) => Promise<void>;
}

/**
 * Manages OpenCode server connection state: health checks and model loading.
 * Extracted from SettingsModal to decouple network logic from UI.
 */
export function useOpenCodeConnection(serverUrl: string, isActive: boolean): UseOpenCodeConnectionReturn {
  const [healthStatus, setHealthStatus] = useState<HealthStatus>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);

  const loadModels = useCallback(async (url: string) => {
    setModelsLoading(true);
    try {
      const data = await fetchOpenCodeModels(url);
      const opts: ModelOption[] = [];
      const connectedSet = new Set(data.connected);
      for (const prov of data.providers) {
        if (!connectedSet.has(prov.id)) continue;
        if (!prov.models) continue;
        for (const [modelKey, modelData] of Object.entries(prov.models)) {
          opts.push({
            id: `${prov.id}/${modelData.id || modelKey}`,
            label: modelData.name || modelKey,
            providerName: prov.name || prov.id,
          });
        }
      }
      setModels(opts);
    } catch {
      setModels([]);
    } finally {
      setModelsLoading(false);
    }
  }, []);

  const checkHealth = useCallback(async (url: string) => {
    setHealthStatus('loading');
    const result = await checkOpenCodeHealth(url);
    setHealthStatus(result);
    if (result?.healthy) {
      loadModels(url);
    }
  }, [loadModels]);

  // Auto-check health when active and URL changes
  useEffect(() => {
    if (isActive) {
      checkHealth(serverUrl);
    }
  }, [isActive, serverUrl, checkHealth]);

  return { healthStatus, models, modelsLoading, checkHealth };
}
