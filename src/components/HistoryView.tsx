import { useMemo, useState } from 'react';
import { ArrowUpRight, Search, Trash2 } from 'lucide-react';
import type { ConversationThread } from '../types/api';

interface HistoryViewProps {
  threads: ConversationThread[];
  onOpenThread: (threadId: string, turnId?: string) => void;
  onClearHistory: () => void;
  onStartPlayground: () => void;
}

export function HistoryView({
  threads,
  onOpenThread,
  onClearHistory,
  onStartPlayground,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads
      .flatMap((thread) =>
        thread.turns.map((turn) => ({
          threadId: thread.id,
          turnId: turn.id,
          query: turn.query,
          tools: Array.from(new Set(turn.toolCalls.map((t) => t.name))),
          iterations: turn.iterations,
          durationMs: turn.durationMs,
          status: turn.status,
          createdAt: turn.createdAt,
        }))
      )
      .filter((row) => {
        if (!q) return true;
        return (
          row.query.toLowerCase().includes(q) ||
          row.tools.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [threads, search]);

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-10 py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Query History
            </h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Saved locally in your browser from previous Playground requests.
            </p>
          </div>
          {rows.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear history</span>
            </button>
          )}
        </div>

        {threads.length === 0 ? (
          <div className="border border-slate-200 bg-white rounded-lg p-10 text-center space-y-3">
            <h2 className="text-base font-semibold text-slate-900">No saved queries yet</h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Queries executed in the Playground will appear here along with the tools called, loop
              count, and timing.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onStartPlayground}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
              >
                Open Playground
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by query or tool name…"
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
              />
            </div>

            <div className="overflow-x-auto border-y border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 px-4 font-medium">Query</th>
                    <th className="py-2.5 px-4 font-medium">Tools invoked</th>
                    <th className="py-2.5 px-4 font-medium text-right">Loops</th>
                    <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 px-4 text-center text-sm text-slate-500">
                        No matching queries found.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => (
                      <tr key={row.turnId} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 max-w-xs">
                          <div className="text-slate-900 font-medium truncate">{row.query}</div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                            {new Date(row.createdAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 font-mono">
                          {row.tools.length > 0 ? row.tools.join(', ') : 'none'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 font-mono tabular-nums text-right">
                          {row.iterations}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 font-mono tabular-nums text-right">
                          {typeof row.durationMs === 'number'
                            ? `${(row.durationMs / 1000).toFixed(2)}s`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                          <span
                            className={
                              row.status === 'completed'
                                ? 'text-emerald-700'
                                : row.status === 'error'
                                  ? 'text-red-700'
                                  : 'text-slate-600'
                            }
                          >
                            {row.status === 'completed'
                              ? 'Completed'
                              : row.status === 'error'
                                ? 'Error'
                                : 'Running'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenThread(row.threadId, row.turnId)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                          >
                            <span>Open</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
