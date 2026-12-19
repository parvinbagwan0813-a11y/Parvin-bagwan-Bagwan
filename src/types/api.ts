export type ToolName =
  | 'duckduckgo_search'
  | 'wikipedia_search'
  | 'arxiv_search'
  | 'pubmed_search';

export interface ToolMetadata {
  name: ToolName;
  label: string;
  pythonEquivalent: string;
  description: string;
  endpointLabel: string;
  sampleQuery: string;
  parameters: {
    type: 'object';
    properties: {
      query: {
        type: 'string';
        description: string;
      };
    };
    required: string[];
  };
}

export interface ToolResultItem {
  title: string;
  url: string;
  snippet: string;
  meta?: string;
}

export interface ToolExecutionResult {
  tool: ToolName;
  query: string;
  text: string;
  items: ToolResultItem[];
  source: string;
  durationMs: number;
}

export interface ToolTraceStep {
  id: string;
  iteration: number;
  name: string;
  args: Record<string, unknown>;
  status: 'ok' | 'fallback';
  durationMs: number;
  output: string;
  items: ToolResultItem[];
  source: string;
}

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ChatToolCall[];
}

export interface UsageSummary {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ToolLoopResult {
  answer: string;
  response: ChatMessage;
  internal_history: ChatMessage[];
  tool_calls: ToolTraceStep[];
  iterations: number;
  model: string;
  provider: string;
  durationMs: number;
  usage: UsageSummary;
}

export interface PublicLlmConfig {
  hasApiKey: boolean;
  keySource: 'OPENROUTER_API_KEY' | 'OPENAI_API_KEY' | null;
  keyFormat?: 'openrouter' | 'nvidia' | 'openai' | 'unknown' | 'none';
  configWarning?: string | null;
  model: string;
  provider: string;
  baseUrlHost: string;
  tools: ToolMetadata[];
}

export interface ConversationTurn {
  id: string;
  query: string;
  createdAt: string;
  status: 'running' | 'completed' | 'error';
  answer?: string;
  error?: string;
  errorCode?: string;
  iterations: number;
  model?: string;
  durationMs?: number;
  toolCalls: ToolTraceStep[];
  usage?: UsageSummary;
  rawResult?: ToolLoopResult;
}

export interface ConversationThread {
  id: string;
  title: string;
  updatedAt: string;
  turns: ConversationTurn[];
  chatHistory: ChatMessage[];
}

export type StreamEvent =
  | { type: 'iteration'; iteration: number; model: string }
  | { type: 'tool_start'; id: string; iteration: number; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; step: ToolTraceStep }
  | { type: 'done'; result: ToolLoopResult }
  | { type: 'error'; message: string; code?: string };
