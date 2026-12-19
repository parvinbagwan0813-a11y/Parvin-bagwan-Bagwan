import type { PublicLlmConfig } from './agent.ts';
import { TOOL_METADATA } from './tools.ts';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildOpenApiSpec(baseUrl: string, config: PublicLlmConfig) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'ToolLoop API',
      version: '1.0.0',
      description:
        'Stateless multi-tool research agent API implementing DuckDuckGo, Wikipedia, arXiv, and PubMed tool calling with an OpenAI-compatible LLM. No session_id required.',
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/api/chat': {
        post: {
          summary: 'Send a stateless chat query',
          description:
            'Runs the full tool loop (DuckDuckGo, Wikipedia, arXiv, PubMed) until the LLM produces a final answer. Accepts "message" or "query". Optional "chat_history" can be supplied if you want multi-turn context without session IDs.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    message: {
                      type: 'string',
                      description: 'User message or question.',
                      example: 'Summarize recent arXiv papers on speculative decoding.',
                    },
                    query: {
                      type: 'string',
                      description: 'Alias for message.',
                    },
                    chat_history: {
                      type: 'array',
                      description: 'Optional prior OpenAI-format messages (no session_id needed).',
                      items: {
                        type: 'object',
                        properties: {
                          role: { type: 'string', enum: ['system', 'user', 'assistant', 'tool'] },
                          content: { type: ['string', 'null'] },
                        },
                        required: ['role', 'content'],
                      },
                    },
                    enabled_tools: {
                      type: 'array',
                      items: {
                        type: 'string',
                        enum: TOOL_METADATA.map((t) => t.name),
                      },
                    },
                    max_iterations: {
                      type: 'integer',
                      minimum: 1,
                      maximum: 10,
                      default: 6,
                    },
                    model: {
                      type: 'string',
                      default: config.model,
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Final answer and full tool call trace',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      answer: { type: 'string' },
                      response: { type: 'object' },
                      internal_history: { type: 'array', items: { type: 'object' } },
                      tool_calls: { type: 'array', items: { type: 'object' } },
                      iterations: { type: 'integer' },
                      model: { type: 'string' },
                      provider: { type: 'string' },
                      durationMs: { type: 'integer' },
                      usage: { type: 'object' },
                    },
                  },
                },
              },
            },
            '400': { description: 'Validation error' },
            '502': { description: 'Upstream LLM provider error' },
            '503': { description: 'Missing API key in server environment' },
          },
        },
      },
      '/api/query': {
        post: {
          summary: 'Alias for POST /api/chat',
          description: 'Identical contract to POST /api/chat.',
          responses: {
            '200': { description: 'Final answer and full tool call trace' },
          },
        },
      },
      '/api/query/stream': {
        post: {
          summary: 'Stream live tool loop events (SSE)',
          description:
            'Streams Server-Sent Events (iteration, tool_start, tool_result, done, error) while executing the tool loop.',
          responses: {
            '200': { description: 'text/event-stream response' },
          },
        },
      },
      '/api/tools': {
        get: {
          summary: 'List available research tools',
          responses: {
            '200': { description: 'Registered tools and OpenAI function-calling schemas' },
          },
        },
      },
      '/api/tools/{name}': {
        post: {
          summary: 'Run an individual research tool directly',
          parameters: [
            {
              name: 'name',
              in: 'path',
              required: true,
              schema: {
                type: 'string',
                enum: TOOL_METADATA.map((t) => t.name),
              },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['query'],
                  properties: {
                    query: { type: 'string', example: 'Retrieval-augmented generation' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Structured tool output' },
          },
        },
      },
      '/api/config': {
        get: {
          summary: 'Non-secret server configuration status',
          responses: {
            '200': { description: 'Key status, provider, model, and available tools' },
          },
        },
      },
      '/api/health': {
        get: {
          summary: 'Health check',
          responses: {
            '200': { description: 'Server is healthy' },
          },
        },
      },
    },
  };
}

export function renderDocsHtml(baseUrl: string, config: PublicLlmConfig): string {
  const safeBase = escapeHtml(baseUrl);
  const safeModel = escapeHtml(config.model);
  const safeProvider = escapeHtml(config.provider);
  const safeKeySource = escapeHtml(config.keySource ?? 'not set');
  const warningHtml = config.configWarning
    ? `<div class="notice warning"><strong>Configuration notice:</strong> ${escapeHtml(config.configWarning)}</div>`
    : `<div class="notice ok"><strong>Ready:</strong> ${safeKeySource} is configured for ${safeProvider} (${safeModel}).</div>`;

  const curlExample = escapeHtml(
    `curl -X POST "${baseUrl}/api/chat" \\\n  -H "Content-Type: application/json" \\\n  -d '{"message": "Find recent arXiv papers on speculative decoding"}'`
  );
  const pythonExample = escapeHtml(
    `import requests\n\nres = requests.post(\n    "${baseUrl}/api/chat",\n    json={"message": "Find recent arXiv papers on speculative decoding"},\n    timeout=60,\n)\nprint(res.json()["answer"])`
  );
  const toolRows = TOOL_METADATA.map(
    (t) => `<tr>
      <td><code>${escapeHtml(t.name)}</code></td>
      <td>${escapeHtml(t.pythonEquivalent)}</td>
      <td>${escapeHtml(t.endpointLabel)}</td>
      <td>${escapeHtml(t.description)}</td>
    </tr>`
  ).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ToolLoop API Docs</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.55;
    }
    .wrap { max-width: 980px; margin: 0 auto; padding: 32px 20px 64px; }
    h1 { margin: 0 0 6px; font-size: 28px; letter-spacing: -0.02em; }
    h2 { margin: 34px 0 12px; font-size: 18px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    h3 { margin: 20px 0 8px; font-size: 14px; color: #334155; }
    p { margin: 8px 0; color: #334155; font-size: 14px; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    code { background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-size: 12.5px; color: #0f172a; }
    pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 14px 16px;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 12.5px;
      line-height: 1.5;
      margin: 10px 0;
    }
    .meta { font-size: 13px; color: #475569; margin-bottom: 18px; }
    .meta a { color: #1d4ed8; text-decoration: none; }
    .meta a:hover { text-decoration: underline; }
    .notice {
      padding: 12px 14px;
      border-radius: 8px;
      font-size: 13.5px;
      border: 1px solid #cbd5e1;
      background: #fff;
      margin: 16px 0 24px;
    }
    .notice.warning { border-color: #f59e0b; background: #fffbeb; color: #78350f; }
    .notice.ok { border-color: #16a34a; background: #f0fdf4; color: #14532d; }
    .endpoint {
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 14px 16px;
      margin: 12px 0;
    }
    .method { font-family: ui-monospace, monospace; font-weight: 700; font-size: 12px; margin-right: 8px; }
    .post { color: #1d4ed8; }
    .get { color: #15803d; }
    .path { font-family: ui-monospace, monospace; font-size: 13.5px; font-weight: 600; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 600; color: #334155; }
    tr:last-child td { border-bottom: none; }
    textarea, input, select {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      font-size: 13.5px;
      font-family: inherit;
      background: #fff;
    }
    button {
      margin-top: 10px;
      background: #0f172a;
      color: #fff;
      border: none;
      border-radius: 6px;
      padding: 9px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #1e293b; }
    button:disabled { opacity: 0.6; cursor: wait; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
    #chatResult, #toolResult { max-height: 360px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>ToolLoop API</h1>
    <div class="meta">
      Stateless research agent API · No <code>session_id</code> required · Model: <code>${safeModel}</code> ·
      <a href="/openapi.json">OpenAPI JSON</a>
    </div>

    ${warningHtml}

    <h2>Endpoints</h2>

    <div class="endpoint">
      <div><span class="method post">POST</span><span class="path">/api/chat</span></div>
      <p>Send a single message (or optional <code>chat_history</code>) and receive the final answer plus every tool call made.</p>
      <p>Body: <code>{"message": "your question"}</code> (also accepts <code>"query"</code>, optional <code>"enabled_tools"</code>, <code>"max_iterations"</code>, <code>"model"</code>).</p>
    </div>

    <div class="endpoint">
      <div><span class="method post">POST</span><span class="path">/api/query</span></div>
      <p>Alias of <code>POST /api/chat</code> with the exact same request and response schema.</p>
    </div>

    <div class="endpoint">
      <div><span class="method post">POST</span><span class="path">/api/query/stream</span></div>
      <p>Streams live Server-Sent Events (<code>iteration</code>, <code>tool_start</code>, <code>tool_result</code>, <code>done</code>, <code>error</code>).</p>
    </div>

    <div class="endpoint">
      <div><span class="method get">GET</span><span class="path">/api/tools</span></div>
      <p>Returns all 4 registered tools and their OpenAI function-calling schemas.</p>
    </div>

    <div class="endpoint">
      <div><span class="method post">POST</span><span class="path">/api/tools/:name</span></div>
      <p>Execute one tool directly without calling the LLM. Body: <code>{"query": "search terms"}</code>.</p>
    </div>

    <div class="endpoint">
      <div><span class="method get">GET</span><span class="path">/api/config</span> &nbsp;·&nbsp; <span class="method get">GET</span><span class="path">/api/health</span> &nbsp;·&nbsp; <span class="method get">GET</span><span class="path">/openapi.json</span></div>
      <p>Runtime status (non-secret), health probe, and OpenAPI 3.1.0 spec.</p>
    </div>

    <h2>Quick Examples</h2>
    <h3>cURL</h3>
    <pre>${curlExample}</pre>
    <h3>Python (requests)</h3>
    <pre>${pythonExample}</pre>

    <h2>Try it live</h2>
    <div class="grid">
      <div class="endpoint">
        <div style="margin-bottom:8px"><span class="method post">POST</span><span class="path">/api/chat</span></div>
        <textarea id="chatInput" rows="3" placeholder="Ask a question...">Summarize recent arXiv papers on speculative decoding.</textarea>
        <button id="chatBtn" type="button">Send POST /api/chat</button>
        <pre id="chatResult" hidden></pre>
      </div>
      <div class="endpoint">
        <div style="margin-bottom:8px"><span class="method post">POST</span><span class="path">/api/tools/:name</span></div>
        <select id="toolName" style="margin-bottom:8px">
          <option value="duckduckgo_search">duckduckgo_search</option>
          <option value="wikipedia_search" selected>wikipedia_search</option>
          <option value="arxiv_search">arxiv_search</option>
          <option value="pubmed_search">pubmed_search</option>
        </select>
        <input id="toolQuery" type="text" value="Retrieval-augmented generation" />
        <button id="toolBtn" type="button">Run tool</button>
        <pre id="toolResult" hidden></pre>
      </div>
    </div>

    <h2>Bound Tools</h2>
    <table>
      <thead>
        <tr>
          <th>Tool name</th>
          <th>Python equivalent</th>
          <th>Source</th>
          <th>Description</th>
        </tr>
      </thead>
      <tbody>${toolRows}</tbody>
    </table>
    <p style="margin-top:20px;font-size:12.5px;color:#64748b">Base URL: <code>${safeBase}</code></p>
  </div>

  <script>
    const chatBtn = document.getElementById('chatBtn');
    const chatInput = document.getElementById('chatInput');
    const chatResult = document.getElementById('chatResult');
    chatBtn.addEventListener('click', async () => {
      chatBtn.disabled = true;
      chatResult.hidden = false;
      chatResult.textContent = 'Running tool loop...';
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: chatInput.value }),
        });
        const data = await res.json();
        chatResult.textContent = 'HTTP ' + res.status + '\\n' + JSON.stringify(data, null, 2);
      } catch (err) {
        chatResult.textContent = 'Request failed: ' + String(err);
      } finally {
        chatBtn.disabled = false;
      }
    });

    const toolBtn = document.getElementById('toolBtn');
    const toolName = document.getElementById('toolName');
    const toolQuery = document.getElementById('toolQuery');
    const toolResult = document.getElementById('toolResult');
    toolBtn.addEventListener('click', async () => {
      toolBtn.disabled = true;
      toolResult.hidden = false;
      toolResult.textContent = 'Searching...';
      try {
        const res = await fetch('/api/tools/' + encodeURIComponent(toolName.value), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: toolQuery.value }),
        });
        const data = await res.json();
        toolResult.textContent = 'HTTP ' + res.status + '\\n' + JSON.stringify(data, null, 2);
      } catch (err) {
        toolResult.textContent = 'Request failed: ' + String(err);
      } finally {
        toolBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}
