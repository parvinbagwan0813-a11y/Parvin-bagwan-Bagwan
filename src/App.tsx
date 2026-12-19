import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  History,
  Menu,
  MessageSquare,
  Plus,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import { ApiReferenceView } from './components/ApiReferenceView';
import { HistoryView } from './components/HistoryView';
import { PlaygroundView } from './components/PlaygroundView';
import { ToolsTesterView } from './components/ToolsTesterView';
import type {
  ConversationThread,
  ConversationTurn,
  PublicLlmConfig,
  StreamEvent,
  ToolName,
} from './types/api';

type AppView = 'playground' | 'tools' | 'api' | 'history';

const STORAGE_KEY = 'toolloop_threads_v1';
const ALL_TOOLS: ToolName[] = [
  'duckduckgo_search',
  'wikipedia_search',
  'arxiv_search',
  'pubmed_search',
];

function createEmptyThread(): ConversationThread {
  return {
    id: `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: 'New thread',
    updatedAt: new Date().toISOString(),
    turns: [],
    chatHistory: [],
  };
}

function loadThreadsFromStorage(): ConversationThread[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 30) as ConversationThread[];
  } catch {
    return [];
  }
}

export default function App() {
  const [view, setView] = useState<AppView>('playground');
  const [config, setConfig] = useState<PublicLlmConfig | null>(null);
  const [configRefreshing, setConfigRefreshing] = useState(false);
  const [threads, setThreads] = useState<ConversationThread[]>(() => loadThreadsFromStorage());
  const [activeThreadId, setActiveThreadId] = useState<string>(() => {
    const existing = loadThreadsFromStorage();
    return existing[0]?.id || '';
  });
  const [enabledTools, setEnabledTools] = useState<ToolName[]>(ALL_TOOLS);
  const [maxIterations, setMaxIterations] = useState<number>(6);
  const [isRunning, setIsRunning] = useState(false);
  const [activeStatus, setActiveStatus] = useState('');
  const [inspectorTurnId, setInspectorTurnId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const fetchConfig = useCallback(async () => {
    setConfigRefreshing(true);
    try {
      const response = await fetch('/api/config');
      if (response.ok) {
        const data = (await response.json()) as PublicLlmConfig;
        setConfig(data);
      }
    } catch {
      // Keep previous config state on transient network error
    } finally {
      setConfigRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(threads.slice(0, 30)));
    } catch {
      // Ignore storage quota issues
    }
  }, [threads]);

  const activeThread =
    threads.find((t) => t.id === activeThreadId) ?? null;

  const handleNewThread = () => {
    if (isRunning) {
      abortControllerRef.current?.abort();
    }
    const fresh = createEmptyThread();
    setThreads((prev) => [fresh, ...prev]);
    setActiveThreadId(fresh.id);
    setInspectorTurnId(null);
    setView('playground');
    setMobileMenuOpen(false);
  };

  const handleToggleTool = (tool: ToolName) => {
    setEnabledTools((prev) =>
      prev.includes(tool) ? prev.filter((item) => item !== tool) : [...prev, tool]
    );
  };

  const handleStopQuery = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsRunning(false);
    setActiveStatus('');
  };

  const handleSendQuery = async (query: string) => {
    if (isRunning) return;

    let targetThread = activeThread;
    if (!targetThread) {
      targetThread = createEmptyThread();
      const newThread = targetThread;
      setThreads((prev) => [newThread, ...prev]);
      setActiveThreadId(newThread.id);
    }

    const threadId = targetThread.id;
    const priorHistory = targetThread.chatHistory;
    const turnId = `turn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newTurn: ConversationTurn = {
      id: turnId,
      query,
      createdAt: new Date().toISOString(),
      status: 'running',
      iterations: 0,
      toolCalls: [],
    };

    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? {
              ...t,
              title: t.turns.length === 0 ? query.slice(0, 56) : t.title,
              updatedAt: new Date().toISOString(),
              turns: [...t.turns, newTurn],
            }
          : t
      )
    );

    setIsRunning(true);
    setActiveStatus('Sending query to agent…');

    const updateTurn = (updater: (turn: ConversationTurn) => ConversationTurn) => {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId
            ? {
                ...t,
                updatedAt: new Date().toISOString(),
                turns: t.turns.map((turn) => (turn.id === turnId ? updater(turn) : turn)),
              }
            : t
        )
      );
    };

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const response = await fetch('/api/query/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          chat_history: priorHistory,
          enabled_tools: enabledTools,
          max_iterations: maxIterations,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const fallback = (await response.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
        };
        updateTurn((turn) => ({
          ...turn,
          status: 'error',
          error: fallback.error || `Server returned HTTP ${response.status}.`,
          errorCode: fallback.code,
        }));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const chunk of events) {
          const line = chunk
            .split('\n')
            .find((entry) => entry.startsWith('data: '));
          if (!line) continue;

          const jsonText = line.slice(6).trim();
          if (!jsonText) continue;

          let evt: StreamEvent;
          try {
            evt = JSON.parse(jsonText) as StreamEvent;
          } catch {
            continue;
          }

          if (evt.type === 'iteration') {
            setActiveStatus(`Thinking (loop ${evt.iteration})…`);
            updateTurn((turn) => ({
              ...turn,
              iterations: evt.iteration,
              model: evt.model,
            }));
          } else if (evt.type === 'tool_start') {
            setActiveStatus(`Calling ${evt.name}…`);
          } else if (evt.type === 'tool_result') {
            updateTurn((turn) => ({
              ...turn,
              toolCalls: [...turn.toolCalls, evt.step],
            }));
          } else if (evt.type === 'done') {
            const result = evt.result;
            setThreads((prev) =>
              prev.map((t) =>
                t.id === threadId
                  ? {
                      ...t,
                      updatedAt: new Date().toISOString(),
                      chatHistory: [
                        ...t.chatHistory,
                        { role: 'user', content: query },
                        ...result.internal_history,
                      ],
                      turns: t.turns.map((turn) =>
                        turn.id === turnId
                          ? {
                              ...turn,
                              status: 'completed',
                              answer: result.answer,
                              iterations: result.iterations,
                              model: result.model,
                              durationMs: result.durationMs,
                              toolCalls: result.tool_calls,
                              usage: result.usage,
                              rawResult: result,
                            }
                          : turn
                      ),
                    }
                  : t
              )
            );
          } else if (evt.type === 'error') {
            updateTurn((turn) => ({
              ...turn,
              status: 'error',
              error: evt.message,
              errorCode: evt.code,
            }));
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        updateTurn((turn) => ({
          ...turn,
          status: 'error',
          error: 'Request stopped by user.',
          errorCode: 'ABORTED',
        }));
      } else {
        updateTurn((turn) => ({
          ...turn,
          status: 'error',
          error: err instanceof Error ? err.message : 'Network error calling the API server.',
        }));
      }
    } finally {
      abortControllerRef.current = null;
      setIsRunning(false);
      setActiveStatus('');
    }
  };

  const viewBreadcrumb: Record<AppView, string> = {
    playground: 'Playground',
    tools: 'Research Tools',
    api: 'API Reference',
    history: 'Query History',
  };

  const navItems: Array<{ id: AppView; label: string; icon: typeof MessageSquare }> = [
    { id: 'playground', label: 'Playground', icon: MessageSquare },
    { id: 'tools', label: 'Research Tools', icon: Wrench },
    { id: 'api', label: 'API Reference', icon: BookOpen },
    { id: 'history', label: 'History', icon: History },
  ];

  const handleOpenThread = (threadId: string, turnId?: string) => {
    setActiveThreadId(threadId);
    setInspectorTurnId(turnId ?? null);
    setView('playground');
    setMobileMenuOpen(false);
  };

  const handleClearHistory = () => {
    setThreads([]);
    setActiveThreadId('');
    setInspectorTurnId(null);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      <div className="px-5 h-14 flex items-center justify-between border-b border-slate-200 shrink-0">
        <span className="text-[15px] font-semibold tracking-tight text-slate-900 whitespace-nowrap">
          ToolLoop
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation"
          className="md:hidden p-1 text-slate-500 hover:text-slate-900 rounded"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="p-3 space-y-0.5 shrink-0">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setView(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-slate-100 text-slate-900 font-medium'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Recent Threads */}
      <div className="flex-1 overflow-y-auto px-3 pt-4 pb-2 border-t border-slate-100">
        <div className="px-3 mb-2 text-xs font-medium text-slate-500">Recent threads</div>
        {threads.filter((t) => t.turns.length > 0).length === 0 ? (
          <p className="px-3 text-xs text-slate-400">No conversations yet.</p>
        ) : (
          <div className="space-y-0.5">
            {threads
              .filter((t) => t.turns.length > 0)
              .slice(0, 12)
              .map((thread) => {
                const active = view === 'playground' && thread.id === activeThreadId;
                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => handleOpenThread(thread.id)}
                    className={`w-full px-3 py-1.5 text-left text-xs rounded-md truncate transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-100 text-slate-900 font-medium'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {thread.title}
                  </button>
                );
              })}
          </div>
        )}
      </div>

      {/* Read-only Environment Key Summary */}
      <div className="p-4 border-t border-slate-200 space-y-2 shrink-0 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-slate-700">Server key</span>
          <button
            type="button"
            onClick={() => void fetchConfig()}
            disabled={configRefreshing}
            title="Refresh environment status"
            className="text-slate-500 hover:text-slate-900 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${configRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="text-slate-600 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span>Status</span>
            <span
              className={`font-medium ${
                config?.hasApiKey ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {config === null
                ? 'Checking…'
                : config.hasApiKey
                  ? 'Configured'
                  : 'Missing'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Source</span>
            <span className="font-mono text-slate-800 truncate">
              {config?.keySource || 'env var'}
            </span>
          </div>
          <div className="text-slate-500 font-mono truncate pt-0.5">
            {config?.model || 'nvidia/nemotron-3.5-lightning:free'}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-[#F8FAFC] text-slate-900 overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden md:flex shrink-0">{sidebarContent}</div>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-50 flex">{sidebarContent}</div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex flex-col flex-1 min-w-0 min-h-0">
        {/* Top Bar Contract */}
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="md:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="text-slate-500 hidden sm:inline">Workspace</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate">
                {viewBreadcrumb[view]}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleNewThread}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New thread</span>
          </button>
        </header>

        {/* Active View */}
        {view === 'playground' && (
          <PlaygroundView
            config={config}
            turns={activeThread?.turns ?? []}
            isRunning={isRunning}
            activeStatus={activeStatus}
            enabledTools={enabledTools}
            maxIterations={maxIterations}
            inspectorTurnId={inspectorTurnId}
            onToggleTool={handleToggleTool}
            onChangeMaxIterations={setMaxIterations}
            onSendQuery={(q) => void handleSendQuery(q)}
            onStopQuery={handleStopQuery}
            onSelectInspectorTurn={setInspectorTurnId}
            onOpenApiDocs={() => setView('api')}
            onOpenToolsTester={() => setView('tools')}
          />
        )}

        {view === 'tools' && <ToolsTesterView config={config} />}

        {view === 'api' && <ApiReferenceView config={config} />}

        {view === 'history' && (
          <HistoryView
            threads={threads}
            onOpenThread={handleOpenThread}
            onClearHistory={handleClearHistory}
            onStartPlayground={() => setView('playground')}
          />
        )}
      </div>
    </div>
  );
}
