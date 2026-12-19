import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Check,
  ExternalLink,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { MarkdownAnswer } from './MarkdownAnswer';
import type {
  ConversationTurn,
  PublicLlmConfig,
  ToolName,
  ToolTraceStep,
} from '../types/api';

interface PlaygroundViewProps {
  config: PublicLlmConfig | null;
  turns: ConversationTurn[];
  isRunning: boolean;
  activeStatus: string;
  enabledTools: ToolName[];
  maxIterations: number;
  inspectorTurnId: string | null;
  onToggleTool: (tool: ToolName) => void;
  onChangeMaxIterations: (value: number) => void;
  onSendQuery: (query: string) => void;
  onStopQuery: () => void;
  onSelectInspectorTurn: (id: string | null) => void;
  onOpenApiDocs: () => void;
  onOpenToolsTester: () => void;
}

const STARTER_QUERIES = [
  'Summarize recent arXiv papers on speculative decoding for LLMs.',
  'What does PubMed report on lipid nanoparticle stability in mRNA vaccines?',
  'Explain retrieval-augmented generation using Wikipedia and note recent trends.',
];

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

function ToolTraceList({ steps }: { steps: ToolTraceStep[] }) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  if (steps.length === 0) return null;

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="mb-4 border-y border-slate-200 divide-y divide-slate-100">
      {steps.map((step, idx) => {
        const isOpen = expandedIds.has(step.id);
        const queryLabel =
          typeof step.args.query === 'string'
            ? step.args.query
            : JSON.stringify(step.args);

        return (
          <div key={step.id} className="py-2.5">
            <button
              type="button"
              onClick={() => toggle(step.id)}
              className="w-full flex items-center justify-between gap-4 text-left group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                  {idx + 1}.
                </span>
                <span className="font-mono text-xs font-medium text-slate-900 shrink-0">
                  {step.name}
                </span>
                <span className="text-xs text-slate-500 truncate">
                  {queryLabel}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums shrink-0">
                <span>{step.status === 'ok' ? `${step.items.length} results` : 'fallback'}</span>
                <span aria-hidden="true">·</span>
                <span>{step.durationMs}ms</span>
              </div>
            </button>

            {isOpen && (
              <div className="mt-3 pl-6 space-y-3">
                <div>
                  <div className="text-[12px] font-medium text-slate-600 mb-1">
                    Arguments
                  </div>
                  <pre className="text-xs font-mono bg-slate-900 text-slate-100 rounded-md p-3 overflow-x-auto">
                    {JSON.stringify(step.args, null, 2)}
                  </pre>
                </div>

                {step.items.length > 0 && (
                  <div>
                    <div className="text-[12px] font-medium text-slate-600 mb-1.5">
                      Sources
                    </div>
                    <ul className="space-y-2">
                      {step.items.map((item, itemIdx) => {
                        const href = safeExternalUrl(item.url);
                        return (
                          <li key={`${step.id}-${itemIdx}`} className="text-xs">
                            <div className="flex items-start justify-between gap-2">
                              {href ? (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-blue-700 hover:underline inline-flex items-center gap-1"
                                >
                                  <span>{item.title}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              ) : (
                                <span className="font-medium text-slate-800">{item.title}</span>
                              )}
                            </div>
                            {item.meta && (
                              <div className="text-slate-500 mt-0.5">{item.meta}</div>
                            )}
                            {item.snippet && (
                              <p className="text-slate-600 mt-0.5 line-clamp-2">
                                {item.snippet}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                <div>
                  <div className="text-[12px] font-medium text-slate-600 mb-1">
                    Tool message content
                  </div>
                  <pre className="text-xs font-mono bg-slate-50 border border-slate-200 text-slate-700 rounded-md p-3 overflow-x-auto whitespace-pre-wrap max-h-56">
                    {step.output}
                  </pre>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PlaygroundView({
  config,
  turns,
  isRunning,
  activeStatus,
  enabledTools,
  maxIterations,
  inspectorTurnId,
  onToggleTool,
  onChangeMaxIterations,
  onSendQuery,
  onStopQuery,
  onSelectInspectorTurn,
  onOpenApiDocs,
  onOpenToolsTester,
}: PlaygroundViewProps) {
  const [draft, setDraft] = useState('');
  const [copiedJson, setCopiedJson] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, isRunning, activeStatus]);

  const inspectorTurn = inspectorTurnId
    ? turns.find((t) => t.id === inspectorTurnId) ?? null
    : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || isRunning) return;
    setDraft('');
    onSendQuery(cleaned);
  };

  const handleCopyJson = async () => {
    if (!inspectorTurn?.rawResult) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(inspectorTurn.rawResult, null, 2));
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1600);
    } catch {
      // Clipboard may be unavailable in restricted frames
    }
  };

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Main Conversation Column */}
      <div className="flex flex-col flex-1 min-w-0 min-h-0">
        {/* Workspace Toolbar */}
        <div className="px-4 sm:px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1.5">Tools</span>
            {(config?.tools ?? []).map((tool) => {
              const active = enabledTools.includes(tool.name);
              return (
                <button
                  key={tool.name}
                  type="button"
                  onClick={() => onToggleTool(tool.name)}
                  aria-pressed={active}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {tool.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label className="flex items-center gap-2 text-xs text-slate-600 whitespace-nowrap">
              <span>Max loops</span>
              <select
                value={maxIterations}
                onChange={(e) => onChangeMaxIterations(Number(e.target.value))}
                className="font-mono text-xs bg-white border border-slate-200 rounded-md px-2 py-1 text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                {[2, 4, 6, 8, 10].map((num) => (
                  <option key={num} value={num}>
                    {num}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Scrollable Message Thread */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-10 py-8">
          <div className="max-w-3xl mx-auto">
            {config && !config.hasApiKey && (
              <div className="mb-8 border border-slate-200 bg-white rounded-lg p-5">
                <div className="text-sm font-semibold text-slate-900">
                  Environment key required to run the LLM loop
                </div>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                  The API server reads your credentials from environment variables only. Set{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-900">
                    OPENROUTER_API_KEY
                  </code>{' '}
                  (recommended for{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-900">
                    {config.model}
                  </code>
                  ) or{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-900">
                    OPENAI_API_KEY
                  </code>{' '}
                  in Settings → Secrets (or your local <code className="font-mono text-xs">.env</code>).
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={onOpenToolsTester}
                    className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Test live research tools now
                  </button>
                  <button
                    type="button"
                    onClick={onOpenApiDocs}
                    className="px-3.5 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    View API Reference
                  </button>
                </div>
              </div>
            )}

            {turns.length === 0 ? (
              <div className="py-10 sm:py-16">
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 text-balance">
                  Query your multi-tool research agent
                </h1>
                <p className="mt-3 text-[15px] text-slate-600 max-w-xl leading-relaxed">
                  Each prompt runs your server-side tool loop via{' '}
                  <code className="font-mono text-[13px] text-slate-900">POST /api/query/stream</code>,
                  dispatching calls across DuckDuckGo, Wikipedia, arXiv, and PubMed until the model
                  has enough evidence to answer.
                </p>

                <div className="mt-8 border-t border-slate-200 divide-y divide-slate-200">
                  {STARTER_QUERIES.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => onSendQuery(prompt)}
                      disabled={isRunning}
                      className="w-full py-3.5 flex items-center justify-between gap-4 text-left text-sm text-slate-700 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <span>{prompt}</span>
                      <ArrowUp className="w-4 h-4 text-slate-400 rotate-45 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-10">
                {turns.map((turn) => (
                  <article key={turn.id} className="space-y-4">
                    {/* User Query */}
                    <div className="flex items-start justify-between gap-4">
                      <h2 className="text-lg font-semibold text-slate-900 leading-snug">
                        {turn.query}
                      </h2>
                      <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0 mt-1">
                        {new Date(turn.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {/* Tool Call Trace */}
                    <ToolTraceList steps={turn.toolCalls} />

                    {/* Running State */}
                    {turn.status === 'running' && (
                      <div className="flex items-center gap-2.5 text-sm text-slate-600 py-2">
                        <Loader2 className="w-4 h-4 animate-spin text-slate-500 shrink-0" />
                        <span>{activeStatus || 'Running tool loop…'}</span>
                      </div>
                    )}

                    {/* Error State */}
                    {turn.status === 'error' && (
                      <div className="border border-red-200 bg-red-50/60 rounded-lg p-4 text-sm text-red-900">
                        <div className="font-medium">
                          {turn.errorCode === 'MISSING_API_KEY'
                            ? 'API key not configured'
                            : 'Request failed'}
                        </div>
                        <p className="mt-1 text-red-800 leading-relaxed">{turn.error}</p>
                      </div>
                    )}

                    {/* Final Answer */}
                    {turn.status === 'completed' && (
                      <div className="space-y-4">
                        <MarkdownAnswer content={turn.answer || 'No response text returned.'} />

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-slate-500">
                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                            <span>{turn.model || config?.model}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {turn.iterations} {turn.iterations === 1 ? 'loop' : 'loops'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {turn.toolCalls.length}{' '}
                              {turn.toolCalls.length === 1 ? 'tool call' : 'tool calls'}
                            </span>
                            {typeof turn.durationMs === 'number' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{(turn.durationMs / 1000).toFixed(2)}s</span>
                              </>
                            )}
                            {turn.usage && turn.usage.totalTokens > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{turn.usage.totalTokens.toLocaleString()} tokens</span>
                              </>
                            )}
                          </div>

                          {turn.rawResult && (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectInspectorTurn(
                                  inspectorTurnId === turn.id ? null : turn.id
                                )
                              }
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                            >
                              <Code2 className="w-3.5 h-3.5" />
                              <span>{inspectorTurnId === turn.id ? 'Hide JSON' : 'Inspect JSON'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Sticky Composer */}
        <div className="px-4 sm:px-6 lg:px-10 py-4 bg-white border-t border-slate-200 shrink-0">
          <form onSubmit={handleSubmit} className="max-w-3xl mx-auto">
            <div className="flex items-end gap-2 bg-[#F8FAFC] border border-slate-200 rounded-lg px-3.5 py-2.5 focus-within:border-slate-400 focus-within:bg-white transition-colors">
              <textarea
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
                placeholder="Ask a research question or test a tool-calling query…"
                className="flex-1 resize-none bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none max-h-36 py-1 leading-relaxed"
              />
              {isRunning ? (
                <button
                  type="button"
                  onClick={onStopQuery}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1D4ED8] text-white rounded-md hover:bg-blue-800 transition-colors cursor-pointer disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed shrink-0 whitespace-nowrap"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>Enter to send · Shift+Enter for new line</span>
              <span className="font-mono">{config?.model || 'nvidia/nemotron-3.5-lightning:free'}</span>
            </div>
          </form>
        </div>
      </div>

      {/* Collapsible JSON Inspector Panel */}
      {inspectorTurn?.rawResult && (
        <aside className="hidden lg:flex flex-col w-[420px] border-l border-slate-200 bg-white shrink-0 min-h-0">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900">Response payload</h3>
              <p className="text-xs text-slate-500 font-mono truncate">
                POST /api/query
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCopyJson}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                {copiedJson ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedJson ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectInspectorTurn(null)}
                aria-label="Close inspector"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4 bg-slate-950">
            <pre className="text-xs font-mono text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
              {JSON.stringify(inspectorTurn.rawResult, null, 2)}
            </pre>
          </div>
        </aside>
      )}
    </div>
  );
}
