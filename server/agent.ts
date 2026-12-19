import {
  TOOL_METADATA,
  TOOL_REPO,
  executeToolByName,
  getOpenAIToolDefinitions,
  type ToolName,
  type ToolResultItem,
} from './tools.ts';

export const DEFAULT_MODEL = 'nvidia/nemotron-3.5-lightning:free';
export const SYSTEM_PROMPT =
  'Use tools when needed. Once you have enough information, answer the user.';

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
  keyFormat: 'openrouter' | 'nvidia' | 'openai' | 'unknown' | 'none';
  configWarning: string | null;
  model: string;
  provider: string;
  baseUrlHost: string;
  tools: typeof TOOL_METADATA;
}

interface ResolvedLlmConfig {
  apiKey: string;
  keySource: 'OPENROUTER_API_KEY' | 'OPENAI_API_KEY' | null;
  keyFormat: PublicLlmConfig['keyFormat'];
  configWarning: string | null;
  model: string;
  baseUrl: string;
  provider: string;
}

function detectKeyFormat(apiKey: string): PublicLlmConfig['keyFormat'] {
  if (!apiKey) return 'none';
  if (apiKey.startsWith('sk-or-')) return 'openrouter';
  if (apiKey.startsWith('nvapi-')) return 'nvidia';
  if (apiKey.startsWith('sk-')) return 'openai';
  return 'unknown';
}

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('OPENAI_BASE_URL must use https:// (or http:// for localhost).');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function resolveLlmConfig(modelOverride?: string): ResolvedLlmConfig {
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim() || '';
  const openAiKey = process.env.OPENAI_API_KEY?.trim() || '';
  const apiKey = openRouterKey || openAiKey;
  const keySource: ResolvedLlmConfig['keySource'] = openRouterKey
    ? 'OPENROUTER_API_KEY'
    : openAiKey
      ? 'OPENAI_API_KEY'
      : null;
  const keyFormat = detectKeyFormat(apiKey);

  const model = (modelOverride?.trim() || process.env.LLM_MODEL?.trim() || DEFAULT_MODEL);
  const envBaseUrl = process.env.OPENAI_BASE_URL?.trim();

  let baseUrl = 'https://openrouter.ai/api/v1';
  if (envBaseUrl) {
    baseUrl = normalizeBaseUrl(envBaseUrl);
  } else if (!openRouterKey && openAiKey && !model.includes('/') && !model.includes(':free')) {
    baseUrl = 'https://api.openai.com/v1';
  }

  let provider = 'OpenAI-compatible';
  let host = '';
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
    if (host.includes('openrouter.ai')) provider = 'OpenRouter';
    else if (host.includes('api.openai.com')) provider = 'OpenAI';
    else if (host.includes('nvidia.com')) provider = 'NVIDIA NIM';
    else provider = host;
  } catch {
    provider = 'OpenAI-compatible';
  }

  let configWarning: string | null = null;
  if (!apiKey) {
    configWarning =
      'No LLM API key found. Set OPENAI_API_KEY or OPENROUTER_API_KEY in Secrets.';
  } else if (host.includes('openrouter.ai') && keyFormat !== 'openrouter') {
    if (keyFormat === 'nvidia') {
      configWarning =
        'Detected an NVIDIA key (nvapi-...) while targeting OpenRouter (openrouter.ai). Set OPENAI_BASE_URL=https://integrate.api.nvidia.com/v1 and LLM_MODEL to an NVIDIA NIM model, or use an OpenRouter key (sk-or-...).';
    } else if (keyFormat === 'openai') {
      configWarning =
        'Detected an OpenAI key (sk-...) while targeting OpenRouter (openrouter.ai) for nvidia/nemotron-3.5-lightning:free. Replace with an OpenRouter key (sk-or-...), or set OPENAI_BASE_URL=https://api.openai.com/v1 and LLM_MODEL to an OpenAI model (e.g. gpt-4o-mini).';
    } else {
      configWarning =
        'The configured key does not start with "sk-or-". OpenRouter requires an OpenRouter API key (starting with "sk-or-"), or set OPENAI_BASE_URL to match your key provider.';
    }
  }

  return { apiKey, keySource, keyFormat, configWarning, model, baseUrl, provider };
}

export function getPublicLlmConfig(): PublicLlmConfig {
  const resolved = resolveLlmConfig();
  let baseUrlHost = 'openrouter.ai';
  try {
    baseUrlHost = new URL(resolved.baseUrl).hostname;
  } catch {
    baseUrlHost = 'configured';
  }

  return {
    hasApiKey: resolved.apiKey.length > 0,
    keySource: resolved.keySource,
    keyFormat: resolved.keyFormat,
    configWarning: resolved.configWarning,
    model: resolved.model,
    provider: resolved.provider,
    baseUrlHost,
    tools: TOOL_METADATA,
  };
}

export type StreamEvent =
  | { type: 'iteration'; iteration: number; model: string }
  | { type: 'tool_start'; id: string; iteration: number; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; step: ToolTraceStep }
  | { type: 'done'; result: ToolLoopResult }
  | { type: 'error'; message: string; code?: string };

interface RunToolLoopOptions {
  query: string;
  chatHistory?: ChatMessage[];
  enabledTools?: ToolName[];
  maxIterations?: number;
  model?: string;
  systemPrompt?: string;
}

export class MissingApiKeyError extends Error {
  constructor() {
    super(
      'Missing LLM API key. Set OPENROUTER_API_KEY (or OPENAI_API_KEY with OPENAI_BASE_URL) in your environment variables / Secrets panel.'
    );
    this.name = 'MissingApiKeyError';
  }
}

export async function runToolLoop(
  options: RunToolLoopOptions,
  onEvent?: (event: StreamEvent) => void
): Promise<ToolLoopResult> {
  const startedAt = Date.now();
  const config = resolveLlmConfig(options.model);

  if (!config.apiKey) {
    throw new MissingApiKeyError();
  }

  const maxIterations = Math.min(Math.max(options.maxIterations ?? 6, 1), 10);
  const tools = getOpenAIToolDefinitions(options.enabledTools);
  const internalHistory: ChatMessage[] = [];
  const toolTraces: ToolTraceStep[] = [];
  const usage: UsageSummary = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const baseMessages: ChatMessage[] = [
    { role: 'system', content: options.systemPrompt?.trim() || SYSTEM_PROMPT },
    ...(options.chatHistory ?? []),
    { role: 'user', content: options.query },
  ];

  let iterations = 0;

  while (iterations < maxIterations) {
    iterations += 1;
    onEvent?.({ type: 'iteration', iteration: iterations, model: config.model });

    const messages: ChatMessage[] = [...baseMessages, ...internalHistory];
    const requestBody: Record<string, unknown> = {
      model: config.model,
      messages,
    };

    if (tools.length > 0) {
      requestBody.tools = tools;
      requestBody.tool_choice = 'auto';
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    };

    if (config.baseUrl.includes('openrouter.ai')) {
      const appUrl = process.env.APP_URL?.trim();
      if (appUrl) headers['HTTP-Referer'] = appUrl;
      headers['X-Title'] = 'ToolLoop API';
    }

    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      const rawText = await response.text().catch(() => '');
      let errorDetail = `LLM provider returned HTTP ${response.status}.`;
      try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string } | string };
        if (typeof parsed.error === 'string' && parsed.error.trim()) {
          errorDetail = parsed.error.slice(0, 300);
        } else if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
          errorDetail = String(parsed.error.message).slice(0, 300);
        }
      } catch {
        if (rawText.trim()) {
          errorDetail = `LLM provider returned HTTP ${response.status}.`;
        }
      }
      throw new Error(errorDetail);
    }

    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: ChatMessage }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };

    if (data.usage) {
      usage.promptTokens += Number(data.usage.prompt_tokens || 0);
      usage.completionTokens += Number(data.usage.completion_tokens || 0);
      usage.totalTokens += Number(data.usage.total_tokens || 0);
    }

    const assistantMessage = data.choices?.[0]?.message;
    if (!assistantMessage) {
      throw new Error('LLM provider returned an empty response payload.');
    }

    const normalizedAssistant: ChatMessage = {
      role: 'assistant',
      content: assistantMessage.content ?? '',
      ...(assistantMessage.tool_calls && assistantMessage.tool_calls.length > 0
        ? { tool_calls: assistantMessage.tool_calls }
        : {}),
    };
    internalHistory.push(normalizedAssistant);

    // Matches Python: if (not response.tool_calls): return {'response': response, 'internal_history': internal_history}
    const toolCalls = normalizedAssistant.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      const result: ToolLoopResult = {
        answer: normalizedAssistant.content || '',
        response: normalizedAssistant,
        internal_history: internalHistory,
        tool_calls: toolTraces,
        iterations,
        model: data.model || config.model,
        provider: config.provider,
        durationMs: Date.now() - startedAt,
        usage,
      };
      onEvent?.({ type: 'done', result });
      return result;
    }

    for (const toolCall of toolCalls) {
      const toolName = toolCall.function?.name || '';
      const callId = toolCall.id || `call_${iterations}_${toolTraces.length}`;
      let parsedArgs: Record<string, unknown> = {};

      try {
        const maybeObj: unknown = JSON.parse(toolCall.function?.arguments || '{}');
        if (maybeObj && typeof maybeObj === 'object' && !Array.isArray(maybeObj)) {
          parsedArgs = maybeObj as Record<string, unknown>;
        }
      } catch {
        parsedArgs = { raw: toolCall.function?.arguments || '' };
      }

      const queryArg =
        typeof parsedArgs.query === 'string'
          ? parsedArgs.query.trim()
          : typeof parsedArgs.input === 'string'
            ? parsedArgs.input.trim()
            : '';

      onEvent?.({
        type: 'tool_start',
        id: callId,
        iteration: iterations,
        name: toolName,
        args: parsedArgs,
      });

      let content = 'No output found';
      let status: 'ok' | 'fallback' = 'fallback';
      let durationMs = 0;
      let items: ToolResultItem[] = [];
      let source = toolName;

      const startToolAt = Date.now();
      try {
        if (!TOOL_REPO.has(toolName as ToolName)) {
          throw new Error(`Tool "${toolName}" is not registered.`);
        }
        if (options.enabledTools && options.enabledTools.length > 0 && !options.enabledTools.includes(toolName as ToolName)) {
          throw new Error(`Tool "${toolName}" is disabled for this request.`);
        }
        if (!queryArg) {
          throw new Error('Missing query parameter.');
        }

        const toolResult = await executeToolByName(toolName as ToolName, queryArg);
        content = toolResult.text;
        items = toolResult.items;
        source = toolResult.source;
        durationMs = toolResult.durationMs;
        status = 'ok';
      } catch {
        content = 'No output found';
        status = 'fallback';
        durationMs = Date.now() - startToolAt;
      }

      const step: ToolTraceStep = {
        id: callId,
        iteration: iterations,
        name: toolName,
        args: parsedArgs,
        status,
        durationMs,
        output: content,
        items,
        source,
      };
      toolTraces.push(step);
      onEvent?.({ type: 'tool_result', step });

      internalHistory.push({
        role: 'tool',
        tool_call_id: callId,
        name: toolName,
        content,
      });
    }
  }

  // Fallback summary if max iterations reached without a final text-only turn
  const fallbackAssistant: ChatMessage = {
    role: 'assistant',
    content:
      'Reached the maximum number of tool-calling iterations before receiving a final answer. Try narrowing your query or increasing max_iterations.',
  };
  internalHistory.push(fallbackAssistant);

  const result: ToolLoopResult = {
    answer: fallbackAssistant.content || '',
    response: fallbackAssistant,
    internal_history: internalHistory,
    tool_calls: toolTraces,
    iterations,
    model: config.model,
    provider: config.provider,
    durationMs: Date.now() - startedAt,
    usage,
  };
  onEvent?.({ type: 'done', result });
  return result;
}
