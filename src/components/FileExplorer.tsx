import { useState, useCallback, useRef, useEffect } from 'react';
import { Search, FileCode, X, Loader2, FolderOpen, Plus } from 'lucide-react';
import { useAppStore } from '../store';
import { searchOpenCodeFiles, readOpenCodeFile } from '../providers/opencode';

interface FileExplorerProps {
  onClose: () => void;
}

function getLanguageFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx',
    py: 'python', rs: 'rust', go: 'go', java: 'java',
    rb: 'ruby', php: 'php', c: 'c', cpp: 'cpp', h: 'c',
    cs: 'csharp', swift: 'swift', kt: 'kotlin',
    json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml',
    md: 'markdown', html: 'html', css: 'css', scss: 'scss',
    sql: 'sql', sh: 'bash', bash: 'bash', zsh: 'bash',
    dockerfile: 'dockerfile', xml: 'xml', svg: 'svg',
  };
  return map[ext] || ext || 'text';
}

function FileRowAction({ isLoading, attached }: { isLoading: boolean; attached: boolean }): React.ReactElement {
  if (isLoading) {
    return <Loader2 className="w-4 h-4 animate-spin text-gray-400 flex-shrink-0" />;
  }
  if (attached) {
    return <span className="text-[11px] text-brand/60 flex-shrink-0">Added</span>;
  }
  return <Plus className="w-4 h-4 text-gray-500 flex-shrink-0" />;
}

interface ResultsPanelProps {
  results: string[];
  query: string;
  searching: boolean;
  loading: string | null;
  isAttached: (path: string) => boolean;
  onSelectFile: (path: string) => void;
}

function ResultsPanel({ results, query, searching, loading, isAttached, onSelectFile }: ResultsPanelProps): React.ReactElement {
  if (results.length === 0 && query.trim() && !searching) {
    return (
      <div className="p-6 text-center text-sm text-gray-500">
        No files found matching &quot;{query}&quot;
      </div>
    );
  }

  if (results.length === 0) {
    return (
      <div className="p-6 text-center text-sm text-gray-500">
        Type to search files in your OpenCode project
      </div>
    );
  }

  return (
    <div className="py-1">
      {results.map((path) => {
        const attached = isAttached(path);
        const isLoading = loading === path;
        const fileName = path.split('/').pop() || path;
        const dirPath = path.split('/').slice(0, -1).join('/');

        return (
          <button
            key={path}
            type="button"
            onClick={() => !attached && !isLoading && onSelectFile(path)}
            disabled={attached || isLoading}
            className={`w-full text-left px-4 py-2 flex items-center gap-3 transition-colors cursor-pointer ${
              attached
                ? 'bg-brand/5 text-gray-500'
                : 'hover:bg-border-dark/50 text-gray-200'
            } disabled:cursor-default`}
          >
            <FileCode className={`w-4 h-4 flex-shrink-0 ${attached ? 'text-brand/50' : 'text-gray-500'}`} />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-mono truncate">{fileName}</div>
              {dirPath && (
                <div className="text-[11px] text-gray-500 font-mono truncate">{dirPath}</div>
              )}
            </div>
            <FileRowAction isLoading={isLoading} attached={attached} />
          </button>
        );
      })}
    </div>
  );
}

export function FileExplorer({ onClose }: FileExplorerProps): React.ReactElement {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState<string | null>(null); // path currently loading
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { opencodeServerUrl, addFileContext, fileContexts } = useAppStore();

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const files = await searchOpenCodeFiles(opencodeServerUrl, q, 30);
      setResults(files);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  }, [opencodeServerUrl]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => doSearch(value), 250);
  };

  const handleSelectFile = async (path: string) => {
    // Check if already attached
    if (fileContexts.some(f => f.path === path)) return;

    setLoading(path);
    try {
      const file = await readOpenCodeFile(opencodeServerUrl, path);
      if (file && file.type === 'text') {
        addFileContext({
          path,
          content: file.content,
          language: getLanguageFromPath(path),
        });
      }
    } catch {
      // Silently fail - file might be binary or inaccessible
    } finally {
      setLoading(null);
    }
  };

  const isAttached = (path: string) => fileContexts.some(f => f.path === path);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-bg-panel border border-border-dark rounded-xl shadow-2xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-200 flex flex-col max-h-[70vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border-dark">
          <h2 className="text-sm font-semibold flex items-center gap-2 text-gray-200">
            <FolderOpen className="w-4 h-4 text-brand" />
            Reference Project Files
          </h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="p-3 border-b border-border-dark">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search files by name..."
              className="w-full bg-bg-dark border border-border-dark rounded-md pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-brand transition-all font-mono placeholder:text-gray-600"
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
              }}
            />
            {searching && (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-gray-400" />
            )}
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto min-h-0">
          <ResultsPanel
            results={results}
            query={query}
            searching={searching}
            loading={loading}
            isAttached={isAttached}
            onSelectFile={handleSelectFile}
          />
        </div>

        {/* Footer with attached count */}
        {fileContexts.length > 0 && (
          <div className="p-3 border-t border-border-dark bg-bg-dark/40 flex items-center justify-between">
            <span className="text-xs text-gray-400">
              {fileContexts.length} file{fileContexts.length !== 1 ? 's' : ''} attached
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1 text-xs bg-brand hover:bg-brand-hover text-white rounded font-medium transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
