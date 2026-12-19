export type ToolName =
  | 'duckduckgo_search'
  | 'wikipedia_search'
  | 'arxiv_search'
  | 'pubmed_search';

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

export interface OpenAIToolDefinition {
  type: 'function';
  function: {
    name: ToolName;
    description: string;
    parameters: ToolMetadata['parameters'];
  };
}

const REQUEST_TIMEOUT_MS = 12_000;
const USER_AGENT = 'ToolLoopAPI/1.0 (+https://github.com/toolloop-api)';

export const TOOL_METADATA: ToolMetadata[] = [
  {
    name: 'duckduckgo_search',
    label: 'DuckDuckGo Search',
    pythonEquivalent: 'DuckDuckGoSearchRun()',
    description:
      'Search the live web using DuckDuckGo for current events, general facts, documentation, and recent updates.',
    endpointLabel: 'duckduckgo.com',
    sampleQuery: 'latest NVIDIA Nemotron open model release',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query string to look up on the web.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'wikipedia_search',
    label: 'Wikipedia',
    pythonEquivalent: 'WikipediaQueryRun(api_wrapper=WikipediaAPIWrapper())',
    description:
      'Look up encyclopedic summaries, background context, definitions, and historical facts from Wikipedia.',
    endpointLabel: 'en.wikipedia.org/w/api.php',
    sampleQuery: 'Retrieval-augmented generation',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Topic or entity name to retrieve from Wikipedia.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'arxiv_search',
    label: 'arXiv Papers',
    pythonEquivalent: 'ArxivQueryRun()',
    description:
      'Search scientific preprints on arXiv for machine learning, physics, mathematics, and computer science papers.',
    endpointLabel: 'export.arxiv.org/api/query',
    sampleQuery: 'transformer speculative decoding',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Research keywords or paper title to search on arXiv.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'pubmed_search',
    label: 'PubMed Literature',
    pythonEquivalent: 'PubmedQueryRun()',
    description:
      'Search peer-reviewed biomedical and life sciences literature indexed in PubMed.',
    endpointLabel: 'eutils.ncbi.nlm.nih.gov',
    sampleQuery: 'mRNA vaccine lipid nanoparticles stability',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Biomedical or clinical query to search on PubMed.',
        },
      },
      required: ['query'],
    },
  },
];

export const TOOL_NAME_SET = new Set<string>(TOOL_METADATA.map((t) => t.name));

export function getOpenAIToolDefinitions(enabledTools?: ToolName[]): OpenAIToolDefinition[] {
  const allow = enabledTools && enabledTools.length > 0 ? new Set(enabledTools) : null;
  return TOOL_METADATA.filter((t) => !allow || allow.has(t.name)).map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

function sanitizeHttpUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&nbsp;', ' ')
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagContent(block: string, tagName: string): string {
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  const startIdx = block.indexOf(openToken);
  if (startIdx === -1) return '';
  const gtIdx = block.indexOf('>', startIdx);
  if (gtIdx === -1) return '';
  const endIdx = block.indexOf(closeToken, gtIdx + 1);
  if (endIdx === -1) return '';
  return block.slice(gtIdx + 1, endIdx).trim();
}

function extractAllBlocks(xml: string, tagName: string): string[] {
  const blocks: string[] = [];
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let cursor = 0;

  while (cursor < xml.length) {
    const startIdx = xml.indexOf(openToken, cursor);
    if (startIdx === -1) break;
    const afterOpen = xml[startIdx + openToken.length];
    if (afterOpen !== '>' && afterOpen !== ' ' && afterOpen !== '\n' && afterOpen !== '\t') {
      cursor = startIdx + openToken.length;
      continue;
    }
    const endIdx = xml.indexOf(closeToken, startIdx);
    if (endIdx === -1) break;
    blocks.push(xml.slice(startIdx, endIdx + closeToken.length));
    cursor = endIdx + closeToken.length;
  }

  return blocks;
}

function unwrapDuckDuckGoRedirect(href: string): string {
  const normalized = href.startsWith('//') ? `https:${href}` : href;
  try {
    const parsed = new URL(normalized);
    if (parsed.hostname.endsWith('duckduckgo.com')) {
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) {
        return sanitizeHttpUrl(uddg);
      }
    }
    return sanitizeHttpUrl(normalized);
  } catch {
    return '';
  }
}

async function runDuckDuckGoSearch(query: string): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const items: ToolResultItem[] = [];

  // Primary: DuckDuckGo HTML search endpoint (returns real organic web results)
  try {
    const url = new URL('https://html.duckduckgo.com/html/');
    url.searchParams.set('q', query);
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ToolLoopAPI/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.ok) {
      const html = await res.text();
      const resultMarker = 'class="result__a"';
      let cursor = 0;
      while (items.length < 5) {
        const anchorMarkerIdx = html.indexOf(resultMarker, cursor);
        if (anchorMarkerIdx === -1) break;

        const tagStart = html.lastIndexOf('<a', anchorMarkerIdx);
        const tagEnd = html.indexOf('</a>', anchorMarkerIdx);
        if (tagStart === -1 || tagEnd === -1) {
          cursor = anchorMarkerIdx + resultMarker.length;
          continue;
        }

        const openTagEnd = html.indexOf('>', tagStart);
        const openTag = html.slice(tagStart, openTagEnd);
        const titleRaw = html.slice(openTagEnd + 1, tagEnd);

        const hrefMatch = openTag.match(/href="([^"]+)"/);
        const rawHref = hrefMatch ? decodeHtmlEntities(hrefMatch[1]) : '';
        const cleanUrl = unwrapDuckDuckGoRedirect(rawHref);
        const title = stripTags(titleRaw);

        const snippetWindow = html.slice(tagEnd, tagEnd + 1200);
        const snippetStart = snippetWindow.indexOf('result__snippet');
        let snippet = '';
        if (snippetStart !== -1) {
          const snGt = snippetWindow.indexOf('>', snippetStart);
          const snClose = snippetWindow.indexOf('</a>', snGt);
          const snDivClose = snippetWindow.indexOf('</div>', snGt);
          const endPos =
            snClose !== -1 && (snDivClose === -1 || snClose < snDivClose) ? snClose : snDivClose;
          if (snGt !== -1 && endPos !== -1) {
            snippet = stripTags(snippetWindow.slice(snGt + 1, endPos));
          }
        }

        if (title && cleanUrl) {
          items.push({ title, url: cleanUrl, snippet });
        }
        cursor = tagEnd + 4;
      }
    }
  } catch {
    // Fall through to Instant Answer API below
  }

  // Fallback: DuckDuckGo Instant Answer JSON API
  if (items.length === 0) {
    const apiUrl = new URL('https://api.duckduckgo.com/');
    apiUrl.searchParams.set('q', query);
    apiUrl.searchParams.set('format', 'json');
    apiUrl.searchParams.set('no_html', '1');
    apiUrl.searchParams.set('skip_disambig', '1');

    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
      };

      if (data.AbstractText && data.AbstractURL) {
        const cleanUrl = sanitizeHttpUrl(data.AbstractURL);
        if (cleanUrl) {
          items.push({
            title: data.Heading || query,
            url: cleanUrl,
            snippet: data.AbstractText,
          });
        }
      }

      const topics = data.RelatedTopics ?? [];
      for (const topic of topics) {
        if (items.length >= 5) break;
        if (topic.Text && topic.FirstURL) {
          const cleanUrl = sanitizeHttpUrl(topic.FirstURL);
          if (cleanUrl) {
            items.push({
              title: topic.Text.split(' - ')[0]?.slice(0, 90) || query,
              url: cleanUrl,
              snippet: topic.Text,
            });
          }
        } else if (Array.isArray(topic.Topics)) {
          for (const nested of topic.Topics) {
            if (items.length >= 5) break;
            if (nested.Text && nested.FirstURL) {
              const cleanUrl = sanitizeHttpUrl(nested.FirstURL);
              if (cleanUrl) {
                items.push({
                  title: nested.Text.split(' - ')[0]?.slice(0, 90) || query,
                  url: cleanUrl,
                  snippet: nested.Text,
                });
              }
            }
          }
        }
      }
    }
  }

  const text =
    items.length > 0
      ? items
          .map(
            (item, idx) =>
              `${idx + 1}. ${item.title}\nURL: ${item.url}\n${item.snippet || 'No snippet available.'}`
          )
          .join('\n\n')
      : 'No DuckDuckGo search results found for this query.';

  return {
    tool: 'duckduckgo_search',
    query,
    text,
    items,
    source: 'duckduckgo.com',
    durationMs: Date.now() - startedAt,
  };
}

async function runWikipediaSearch(query: string): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const searchUrl = new URL('https://en.wikipedia.org/w/api.php');
  searchUrl.searchParams.set('action', 'query');
  searchUrl.searchParams.set('list', 'search');
  searchUrl.searchParams.set('srsearch', query);
  searchUrl.searchParams.set('srlimit', '4');
  searchUrl.searchParams.set('format', 'json');

  const searchRes = await fetch(searchUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!searchRes.ok) {
    throw new Error(`Wikipedia search returned HTTP ${searchRes.status}`);
  }

  const searchData = (await searchRes.json()) as {
    query?: {
      search?: Array<{ pageid: number; title: string; snippet: string }>;
    };
  };

  const matches = searchData.query?.search ?? [];
  const items: ToolResultItem[] = [];

  for (const match of matches.slice(0, 3)) {
    let summary = stripTags(match.snippet);
    let pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(match.title.replaceAll(' ', '_'))}`;

    try {
      const summaryRes = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(match.title.replaceAll(' ', '_'))}`,
        {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }
      );
      if (summaryRes.ok) {
        const summaryData = (await summaryRes.json()) as {
          extract?: string;
          content_urls?: { desktop?: { page?: string } };
        };
        if (summaryData.extract) {
          summary = summaryData.extract.slice(0, 900);
        }
        const candidateUrl = summaryData.content_urls?.desktop?.page;
        if (candidateUrl) {
          pageUrl = sanitizeHttpUrl(candidateUrl) || pageUrl;
        }
      }
    } catch {
      // Keep search snippet fallback
    }

    items.push({
      title: match.title,
      url: pageUrl,
      snippet: summary,
      meta: 'Wikipedia',
    });
  }

  const text =
    items.length > 0
      ? items
          .map((item) => `Page: ${item.title}\nURL: ${item.url}\nSummary: ${item.snippet}`)
          .join('\n\n')
      : 'No Wikipedia pages found for this query.';

  return {
    tool: 'wikipedia_search',
    query,
    text,
    items,
    source: 'en.wikipedia.org',
    durationMs: Date.now() - startedAt,
  };
}

async function runArxivSearch(query: string): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const url = new URL('https://export.arxiv.org/api/query');
  url.searchParams.set('search_query', `all:${query}`);
  url.searchParams.set('start', '0');
  url.searchParams.set('max_results', '4');

  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`arXiv API returned HTTP ${res.status}`);
  }

  const xml = await res.text();
  const entries = extractAllBlocks(xml, 'entry');
  const items: ToolResultItem[] = [];

  for (const entry of entries) {
    const title = stripTags(extractTagContent(entry, 'title'));
    const summary = stripTags(extractTagContent(entry, 'summary')).slice(0, 750);
    const published = extractTagContent(entry, 'published').slice(0, 10);
    const idUrl = sanitizeHttpUrl(extractTagContent(entry, 'id'));
    const authorBlocks = extractAllBlocks(entry, 'author');
    const authors = authorBlocks
      .map((a) => stripTags(extractTagContent(a, 'name')))
      .filter(Boolean)
      .slice(0, 4)
      .join(', ');

    if (title) {
      items.push({
        title,
        url: idUrl || 'https://arxiv.org',
        snippet: summary,
        meta: [published, authors].filter(Boolean).join(' · '),
      });
    }
  }

  const text =
    items.length > 0
      ? items
          .map(
            (item, idx) =>
              `${idx + 1}. ${item.title}\n${item.meta ? `Meta: ${item.meta}\n` : ''}URL: ${item.url}\nAbstract: ${item.snippet}`
          )
          .join('\n\n')
      : 'No arXiv papers found for this query.';

  return {
    tool: 'arxiv_search',
    query,
    text,
    items,
    source: 'export.arxiv.org',
    durationMs: Date.now() - startedAt,
  };
}

async function runPubmedSearch(query: string): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const esearchUrl = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi');
  esearchUrl.searchParams.set('db', 'pubmed');
  esearchUrl.searchParams.set('term', query);
  esearchUrl.searchParams.set('retmode', 'json');
  esearchUrl.searchParams.set('retmax', '4');

  const esearchRes = await fetch(esearchUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!esearchRes.ok) {
    throw new Error(`PubMed esearch returned HTTP ${esearchRes.status}`);
  }

  const esearchData = (await esearchRes.json()) as {
    esearchresult?: { idlist?: string[] };
  };
  const ids = esearchData.esearchresult?.idlist ?? [];

  if (ids.length === 0) {
    return {
      tool: 'pubmed_search',
      query,
      text: 'No PubMed articles found for this query.',
      items: [],
      source: 'eutils.ncbi.nlm.nih.gov',
      durationMs: Date.now() - startedAt,
    };
  }

  const esummaryUrl = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi');
  esummaryUrl.searchParams.set('db', 'pubmed');
  esummaryUrl.searchParams.set('id', ids.join(','));
  esummaryUrl.searchParams.set('retmode', 'json');

  const efetchUrl = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi');
  efetchUrl.searchParams.set('db', 'pubmed');
  efetchUrl.searchParams.set('id', ids.join(','));
  efetchUrl.searchParams.set('retmode', 'xml');

  const [summaryRes, fetchRes] = await Promise.all([
    fetch(esummaryUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }),
    fetch(efetchUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/xml' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch(() => null),
  ]);

  if (!summaryRes.ok) {
    throw new Error(`PubMed esummary returned HTTP ${summaryRes.status}`);
  }

  const summaryData = (await summaryRes.json()) as {
    result?: Record<
      string,
      {
        title?: string;
        source?: string;
        pubdate?: string;
        authors?: Array<{ name?: string }>;
      }
    >;
  };

  const abstractsByPmid = new Map<string, string>();
  if (fetchRes && fetchRes.ok) {
    const xml = await fetchRes.text();
    const articles = extractAllBlocks(xml, 'PubmedArticle');
    for (const article of articles) {
      const pmid = stripTags(extractTagContent(article, 'PMID'));
      const abstractTexts = extractAllBlocks(article, 'AbstractText')
        .map((block) => stripTags(block))
        .filter(Boolean)
        .join(' ');
      if (pmid && abstractTexts) {
        abstractsByPmid.set(pmid, abstractTexts.slice(0, 700));
      }
    }
  }

  const items: ToolResultItem[] = [];
  for (const id of ids) {
    const entry = summaryData.result?.[id];
    if (!entry) continue;
    const title = stripTags(entry.title || `PubMed Article ${id}`);
    const authors = (entry.authors ?? [])
      .map((a) => a.name)
      .filter(Boolean)
      .slice(0, 4)
      .join(', ');
    const meta = [entry.pubdate, entry.source, authors, `PMID ${id}`]
      .filter(Boolean)
      .join(' · ');
    const snippet = abstractsByPmid.get(id) || 'Abstract not available in PubMed summary.';
    items.push({
      title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(id)}/`,
      snippet,
      meta,
    });
  }

  const text =
    items.length > 0
      ? items
          .map(
            (item, idx) =>
              `${idx + 1}. ${item.title}\nMeta: ${item.meta}\nURL: ${item.url}\nAbstract: ${item.snippet}`
          )
          .join('\n\n')
      : 'No PubMed articles found for this query.';

  return {
    tool: 'pubmed_search',
    query,
    text,
    items,
    source: 'eutils.ncbi.nlm.nih.gov',
    durationMs: Date.now() - startedAt,
  };
}

export const TOOL_REPO = new Map<ToolName, (query: string) => Promise<ToolExecutionResult>>([
  ['duckduckgo_search', runDuckDuckGoSearch],
  ['wikipedia_search', runWikipediaSearch],
  ['arxiv_search', runArxivSearch],
  ['pubmed_search', runPubmedSearch],
]);

export async function executeToolByName(name: ToolName, query: string): Promise<ToolExecutionResult> {
  const runner = TOOL_REPO.get(name);
  if (!runner) {
    throw new Error(`Unknown tool: ${name}`);
  }
  return runner(query);
}
