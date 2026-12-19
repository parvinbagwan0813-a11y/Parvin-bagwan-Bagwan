import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  MissingApiKeyError,
  getPublicLlmConfig,
  runToolLoop,
  type ChatMessage,
} from './server/agent.ts';
import {
  TOOL_METADATA,
  TOOL_NAME_SET,
  executeToolByName,
  getOpenAIToolDefinitions,
  type ToolName,
} from './server/tools.ts';
import { buildOpenApiSpec, renderDocsHtml } from './server/docs.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ToolNameSchema = z.enum([
  'duckduckgo_search',
  'wikipedia_search',
  'arxiv_search',
  'pubmed_search',
]);

const ToolCallSchema = z.object({
  id: z.string().max(200),
  type: z.literal('function'),
  function: z.object({
    name: z.string().max(100),
    arguments: z.string().max(8000),
  }),
});

const ChatHistoryMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: z.string().max(20000).nullable(),
  name: z.string().max(100).optional(),
  tool_call_id: z.string().max(200).optional(),
  tool_calls: z.array(ToolCallSchema).max(20).optional(),
});

const QueryBodySchema = z
  .object({
    query: z.string().trim().min(1).max(4000).optional(),
    message: z.string().trim().min(1).max(4000).optional(),
    chat_history: z.array(ChatHistoryMessageSchema).max(40).optional(),
    enabled_tools: z.array(ToolNameSchema).max(4).optional(),
    max_iterations: z.number().int().min(1).max(10).optional(),
    model: z.string().trim().min(1).max(160).optional(),
    system_prompt: z.string().trim().max(2000).optional(),
  })
  .refine((data) => Boolean(data.query || data.message), {
    message: 'Request body must include a non-empty "query" (or "message") string.',
  });

const DirectToolBodySchema = z.object({
  query: z.string().trim().min(1, 'Query must not be empty.').max(500),
});

function formatErrorPayload(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof MissingApiKeyError) {
    return {
      status: 503,
      body: {
        error: err.message,
        code: 'MISSING_API_KEY',
        requiredEnvVars: ['OPENROUTER_API_KEY', 'OPENAI_API_KEY'],
      },
    };
  }
  const message =
    err instanceof Error ? err.message : 'Unexpected server error while running the agent.';
  return {
    status: 502,
    body: {
      error: message,
      code: 'AGENT_ERROR',
    },
  };
}

async function handleQuery(req: Request, res: Response) {
  const parsed = QueryBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid request payload.',
      code: 'VALIDATION_ERROR',
    });
    return;
  }

  const query = parsed.data.query || parsed.data.message || '';
  try {
    const result = await runToolLoop({
      query,
      chatHistory: parsed.data.chat_history as ChatMessage[] | undefined,
      enabledTools: parsed.data.enabled_tools as ToolName[] | undefined,
      maxIterations: parsed.data.max_iterations,
      model: parsed.data.model,
      systemPrompt: parsed.data.system_prompt,
    });
    res.json(result);
  } catch (err) {
    const { status, body } = formatErrorPayload(err);
    res.status(status).json(body);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/api/config', (_req, res) => {
    res.json(getPublicLlmConfig());
  });

  app.get('/api/tools', (_req, res) => {
    res.json({
      tools: TOOL_METADATA,
      openai_schemas: getOpenAIToolDefinitions(),
    });
  });

  app.post('/api/tools/:name', async (req, res) => {
    const toolName = req.params.name;
    if (!TOOL_NAME_SET.has(toolName)) {
      res.status(404).json({
        error: `Unknown tool "${toolName}". Available tools: ${Array.from(TOOL_NAME_SET).join(', ')}`,
        code: 'UNKNOWN_TOOL',
      });
      return;
    }

    const parsed = DirectToolBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid tool query.',
        code: 'VALIDATION_ERROR',
      });
      return;
    }

    try {
      const output = await executeToolByName(toolName as ToolName, parsed.data.query);
      res.json(output);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tool execution failed.';
      res.status(502).json({ error: message, code: 'TOOL_ERROR' });
    }
  });

  app.post('/api/query', handleQuery);
  app.post('/api/chat', handleQuery);

  app.post('/api/query/stream', async (req, res) => {
    const parsed = QueryBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid request payload.',
        code: 'VALIDATION_ERROR',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const sendEvent = (payload: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const query = parsed.data.query || parsed.data.message || '';
    try {
      await runToolLoop(
        {
          query,
          chatHistory: parsed.data.chat_history as ChatMessage[] | undefined,
          enabledTools: parsed.data.enabled_tools as ToolName[] | undefined,
          maxIterations: parsed.data.max_iterations,
          model: parsed.data.model,
          systemPrompt: parsed.data.system_prompt,
        },
        (event) => sendEvent(event)
      );
    } catch (err) {
      const formatted = formatErrorPayload(err);
      sendEvent({
        type: 'error',
        message: String(formatted.body.error),
        code: String(formatted.body.code),
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const getRequestBaseUrl = (req: Request): string => {
    const rawProto = (req.get('x-forwarded-proto') || req.protocol || 'http')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto = rawProto === 'https' ? 'https' : 'http';
    const rawHost = (req.get('x-forwarded-host') || req.get('host') || 'localhost:3000')
      .split(',')[0]
      .trim();
    const safeHost = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost)
      ? rawHost
      : 'localhost:3000';
    return `${proto}://${safeHost}`;
  };

  app.get('/openapi.json', (req, res) => {
    const baseUrl = getRequestBaseUrl(req);
    res.json(buildOpenApiSpec(baseUrl, getPublicLlmConfig()));
  });

  app.get('/docs', (req, res) => {
    const baseUrl = getRequestBaseUrl(req);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderDocsHtml(baseUrl, getPublicLlmConfig()));
  });

  // Return JSON 404 for unknown API paths
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ToolLoop API server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
