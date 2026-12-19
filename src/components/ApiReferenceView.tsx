import { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { PublicLlmConfig } from '../types/api';

interface ApiReferenceViewProps {
  config: PublicLlmConfig | null;
}

type LangTab = 'curl' | 'python' | 'javascript';

interface EndpointSpec {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  summary: string;
  bodyExample?: string;
}

const ENDPOINTS: EndpointSpec[] = [
  {
    id: 'query',
    method: 'POST',
    path: '/api/query',
    summary:
      'Runs the complete tool loop and returns the final answer, tool trace, internal message history, token usage, and timing.',
    bodyExample: `{
  "query": "Find recent arXiv papers on speculative decoding",
  "chat_history": [],
  "enabled_tools": ["duckduckgo_search", "wikipedia_search", "arxiv_search", "pubmed_search"],
  "max_iterations": 6
}`,
  },
  {
    id: 'stream',
    method: 'POST',
    path: '/api/query/stream',
    summary:
      'Streams live Server-Sent Events (iteration, tool_start, tool_result, done, error) while the tool loop executes.',
    bodyExample: `{
  "query": "Summarize recent PubMed findings on mRNA lipid nanoparticles"
}`,
  },
  {
    id: 'chat',
    method: 'POST',
    path: '/api/chat',
    summary:
      'Alias of POST /api/query accepting either "message" or "query" plus optional "chat_history" for multi-turn sessions.',
    bodyExample: `{
  "message": "Compare those results against Wikipedia",
  "chat_history": [
    { "role": "user", "content": "What is RAG?" },
    { "role": "assistant", "content": "Retrieval-augmented generation..." }
  ]
}`,
  },
  {
    id: 'tools-list',
    method: 'GET',
    path: '/api/tools',
    summary: 'Lists the 4 registered research tools and their OpenAI function-calling schemas.',
  },
  {
    id: 'tools-run',
    method: 'POST',
    path: '/api/tools/:name',
    summary:
      'Invokes an individual tool directly (duckduckgo_search, wikipedia_search, arxiv_search, or pubmed_search) without calling the LLM.',
    bodyExample: `{
  "query": "transformer speculative decoding"
}`,
  },
  {
    id: 'config',
    method: 'GET',
    path: '/api/config',
    summary:
      'Returns non-secret runtime status including whether an LLM API key is configured, the active model name, and tool definitions.',
  },
];

const ENV_VARS = [
  {
    name: 'OPENROUTER_API_KEY',
    required: 'Recommended',
    description:
      'API key from openrouter.ai. Default provider for nvidia/nemotron-3.5-lightning:free.',
  },
  {
    name: 'OPENAI_API_KEY',
    required: 'Alternative',
    description:
      'Used if OPENROUTER_API_KEY is not set. Pair with OPENAI_BASE_URL for custom OpenAI-compatible endpoints.',
  },
  {
    name: 'OPENAI_BASE_URL',
    required: 'Optional',
    description:
      'Overrides the API base URL. Defaults to https://openrouter.ai/api/v1 for OpenRouter or ":free" models.',
  },
  {
    name: 'LLM_MODEL',
    required: 'Optional',
    description: 'Overrides the default model (defaults to nvidia/nemotron-3.5-lightning:free).',
  },
];

function buildSnippet(lang: LangTab, baseUrl: string, endpoint: EndpointSpec): string {
  const fullPath = endpoint.path.replace(':name', 'arxiv_search');
  const url = `${baseUrl}${fullPath}`;

  if (endpoint.method === 'GET') {
    if (lang === 'curl') return `curl -s "${url}"`;
    if (lang === 'python') {
      return `import requests\n\nresponse = requests.get("${url}", timeout=30)\nprint(response.json())`;
    }
    return `const response = await fetch("${url}");\nconst data = await response.json();\nconsole.log(data);`;
  }

  const body = endpoint.bodyExample ?? '{}';

  if (lang === 'curl') {
    return `curl -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -d '${body}'`;
  }

  if (lang === 'python') {
    return `import requests\n\npayload = ${body.replaceAll(': true', ': True').replaceAll(': false', ': False')}\n\nresponse = requests.post(\n    "${url}",\n    json=payload,\n    timeout=60,\n)\nprint(response.json())`;
  }

  return `const response = await fetch("${url}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify(${body}),\n});\n\nconst data = await response.json();\nconsole.log(data);`;
}

export function ApiReferenceView({ config }: ApiReferenceViewProps) {
  const [selectedId, setSelectedId] = useState<string>('query');
  const [lang, setLang] = useState<LangTab>('curl');
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const activeEndpoint = ENDPOINTS.find((e) => e.id === selectedId) ?? ENDPOINTS[0];

  const snippet = useMemo(
    () => buildSnippet(lang, origin, activeEndpoint),
    [lang, origin, activeEndpoint]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-10 py-8">
      <div className="max-w-5xl mx-auto space-y-12">
        {/* Intro */}
        <section>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            API Reference
          </h1>
          <p className="mt-2 text-sm text-slate-600 max-w-2xl leading-relaxed">
            Send HTTP requests to your deployed server to execute the exact DuckDuckGo, Wikipedia,
            arXiv, and PubMed tool-calling loop with{' '}
            <code className="font-mono text-xs text-slate-900">
              {config?.model || 'nvidia/nemotron-3.5-lightning:free'}
            </code>
            . Credentials are loaded strictly from server environment variables.
          </p>
        </section>

        {/* Interactive Endpoint Explorer */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 border-t border-slate-200 divide-y divide-slate-200">
            {ENDPOINTS.map((ep) => {
              const isSelected = ep.id === activeEndpoint.id;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => setSelectedId(ep.id)}
                  className={`w-full py-3.5 px-3 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-white' : 'hover:bg-slate-100/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 font-mono text-xs">
                    <span
                      className={`font-semibold w-10 shrink-0 ${
                        ep.method === 'POST' ? 'text-blue-700' : 'text-emerald-700'
                      }`}
                    >
                      {ep.method}
                    </span>
                    <span className={isSelected ? 'text-slate-900 font-medium' : 'text-slate-700'}>
                      {ep.path}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500 leading-relaxed pl-[50px]">
                    {ep.summary}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                {(['curl', 'python', 'javascript'] as LangTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setLang(tab)}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      lang === tab
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab === 'curl' ? 'cURL' : tab === 'python' ? 'Python' : 'JavaScript'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy snippet'}</span>
              </button>
            </div>
            <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto">
              {snippet}
            </pre>
            {activeEndpoint.id === 'query' && (
              <div className="px-5 py-4 border-t border-slate-200 text-xs text-slate-600 space-y-1.5">
                <div className="font-medium text-slate-900">Response shape</div>
                <p className="font-mono text-slate-700">
                  {'{ answer, response, internal_history, tool_calls, iterations, model, provider, durationMs, usage }'}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Environment Variable Table */}
        <section>
          <h2 className="text-base font-semibold text-slate-900">Environment variables</h2>
          <p className="mt-1 text-sm text-slate-600">
            Configure your keys in Settings → Secrets in AI Studio, or in a local{' '}
            <code className="font-mono text-xs text-slate-900">.env</code> file. Keys are never
            exposed to the browser.
          </p>

          <div className="mt-4 overflow-x-auto border-y border-slate-200">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Variable</th>
                  <th className="py-2.5 pr-4 font-medium">Priority</th>
                  <th className="py-2.5 pr-4 font-medium">Description</th>
                  <th className="py-2.5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ENV_VARS.map((row) => {
                  const isActiveSource = config?.keySource === row.name;
                  return (
                    <tr key={row.name} className="align-top">
                      <td className="py-3 pr-4 font-mono text-xs text-slate-900 whitespace-nowrap">
                        {row.name}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 whitespace-nowrap">
                        {row.required}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 leading-relaxed">
                        {row.description}
                      </td>
                      <td className="py-3 text-xs text-right whitespace-nowrap font-mono">
                        {isActiveSource
                          ? 'active'
                          : row.name === 'LLM_MODEL'
                            ? config?.model || 'default'
                            : row.name === 'OPENAI_BASE_URL'
                              ? config?.baseUrlHost || 'default'
                              : 'unset'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
