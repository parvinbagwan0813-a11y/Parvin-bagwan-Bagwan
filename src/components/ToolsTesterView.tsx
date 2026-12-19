import { useState } from 'react';
import { ExternalLink, Loader2, Search } from 'lucide-react';
import type { PublicLlmConfig, ToolExecutionResult, ToolName } from '../types/api';

interface ToolsTesterViewProps {
  config: PublicLlmConfig | null;
}

function safeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function ToolsTesterView({ config }: ToolsTesterViewProps) {
  const tools = config?.tools ?? [];
  const [selectedTool, setSelectedTool] = useState<ToolName>('arxiv_search');
  const [query, setQuery] = useState('transformer speculative decoding');
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<ToolExecutionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeMeta = tools.find((t) => t.name === selectedTool) ?? tools[0];

  const handleSelectTool = (name: ToolName) => {
    setSelectedTool(name);
    setError(null);
    setResult(null);
    const meta = tools.find((t) => t.name === name);
    if (meta) setQuery(meta.sampleQuery);
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || isRunning) return;
    setIsRunning(true);
    setError(null);

    try {
      const response = await fetch(`/api/tools/${encodeURIComponent(selectedTool)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query.trim() }),
      });
      const data = (await response.json()) as ToolExecutionResult & { error?: string };
      if (!response.ok) {
        throw new Error(data.error || `Request failed with HTTP ${response.status}`);
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute tool.');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-10 py-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Research Tools
          </h1>
          <p className="mt-2 text-sm text-slate-600 max-w-2xl leading-relaxed">
            Test each registered tool directly against its live upstream API via{' '}
            <code className="font-mono text-xs text-slate-900">POST /api/tools/:name</code>. These
            tools work immediately without requiring an LLM API key.
          </p>
        </div>

        {/* Tool selector tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-4">
          {tools.map((tool) => {
            const active = tool.name === selectedTool;
            return (
              <button
                key={tool.name}
                type="button"
                onClick={() => handleSelectTool(tool.name)}
                className={`px-3.5 py-2 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {tool.label}
              </button>
            );
          })}
        </div>

        {activeMeta && (
          <div className="space-y-6">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
                <span className="text-slate-900 font-medium">{activeMeta.name}</span>
                <span aria-hidden="true">·</span>
                <span>{activeMeta.endpointLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{activeMeta.pythonEquivalent}</span>
              </div>
              <p className="text-sm text-slate-700">{activeMeta.description}</p>
            </div>

            <form onSubmit={handleRun} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter a search query…"
                className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
              />
              <button
                type="submit"
                disabled={isRunning || !query.trim()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#1D4ED8] text-white rounded-md hover:bg-blue-800 transition-colors cursor-pointer disabled:bg-slate-200 disabled:text-slate-400 whitespace-nowrap shrink-0"
              >
                {isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>{isRunning ? 'Searching…' : 'Run tool'}</span>
              </button>
            </form>

            {error && (
              <div className="border border-red-200 bg-red-50/60 rounded-lg p-4 text-sm text-red-900">
                {error}
              </div>
            )}

            {result && (
              <div className="space-y-6">
                <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums border-b border-slate-200 pb-2.5">
                  <span>
                    {result.items.length} {result.items.length === 1 ? 'result' : 'results'} from{' '}
                    {result.source}
                  </span>
                  <span>{result.durationMs}ms</span>
                </div>

                {result.items.length > 0 ? (
                  <ul className="divide-y divide-slate-200">
                    {result.items.map((item, idx) => {
                      const href = safeExternalUrl(item.url);
                      return (
                        <li key={`${item.url}-${idx}`} className="py-4 space-y-1.5">
                          <div className="flex items-start justify-between gap-4">
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[15px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1.5"
                              >
                                <span>{item.title}</span>
                                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                              </a>
                            ) : (
                              <h3 className="text-[15px] font-semibold text-slate-900">
                                {item.title}
                              </h3>
                            )}
                          </div>
                          {item.meta && (
                            <div className="text-xs text-slate-500">{item.meta}</div>
                          )}
                          <p className="text-sm text-slate-700 leading-relaxed max-w-3xl">
                            {item.snippet}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-600">{result.text}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
