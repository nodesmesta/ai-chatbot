/**
 * Bright Data Remote MCP web search provider.
 */

import type { SearchResult } from './search-utils';

const MCP_URL = process.env.BRIGHTDATA_MCP_URL?.trim();
const SEARCH_TIMEOUT_MS = 60_000;

interface BrightDataOrganicResult {
  link?: string;
  title?: string;
  description?: string;
  engine?: string;
}

interface BrightDataBatchResult {
  result?: { organic?: BrightDataOrganicResult[] };
}

interface McpResponse {
  error?: { code?: number; message?: string };
  result?: {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
  };
}

function parseSseResponse(body: string): McpResponse {
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data: ')) continue;
    try {
      return JSON.parse(line.slice(6)) as McpResponse;
    } catch {
      // Keep looking in case an SSE stream includes a non-JSON data event.
    }
  }
  throw new Error('Bright Data MCP returned no JSON-RPC response');
}

function parseSearchResults(text: string): BrightDataOrganicResult[] {
  const begin = text.indexOf('_BEGIN=====');
  const end = text.lastIndexOf('=====UNTRUSTED_');
  const payload = begin >= 0 && end > begin
    ? text.slice(text.indexOf('\n', begin) + 1, end).trim()
    : text.trim();

  const data = JSON.parse(payload) as
    | { organic?: BrightDataOrganicResult[] }
    | BrightDataBatchResult[];

  if (Array.isArray(data)) {
    return data.flatMap((item) => item.result?.organic || []);
  }

  return Array.isArray(data.organic) ? data.organic : [];
}

function normalizeUrl(rawUrl: string): { url: string; key: string; host: string; path: string } | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';

    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|gclid$|fbclid$|ref$)/i.test(key)) url.searchParams.delete(key);
    }

    const host = url.hostname.replace(/^www\./i, '').toLowerCase();
    const path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '').toLowerCase() || '/';
    const query = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    const key = `${host}${path}${query.length ? `?${new URLSearchParams(query)}` : ''}`;
    return { url: url.toString(), key, host, path };
  } catch {
    return null;
  }
}

function candidateScore(result: BrightDataOrganicResult, query: string, index: number): number {
  const title = result.title || '';
  const description = result.description || '';
  const normalizedText = `${title} ${description}`.toLowerCase();
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])]
    .filter((term) => !new Set(['the', 'and', 'for', 'with', 'from', 'what', 'when', 'where', 'how', 'official', 'briefly', 'summarize']).has(term));
  const matches = terms.reduce((score, term) => {
    if (title.toLowerCase().includes(term)) return score + 2;
    if (normalizedText.includes(term)) return score + 1;
    return score;
  }, 0);

  const normalized = result.link ? normalizeUrl(result.link) : null;
  if (!normalized) return -100;

  let quality = 0;
  if (/^(docs?|api|developer|developers)\./i.test(normalized.host)) quality += 4;
  if (/\/(docs?|documentation|api|reference|developers?)(\/|$)/i.test(normalized.path)) quality += 3;
  if (normalized.path === '/') quality -= 2;
  if (/^(facebook|instagram|tiktok|pinterest|reddit|quora)\./i.test(normalized.host)) quality -= 5;
  if (normalized.host === 'wikipedia.org' || normalized.host.endsWith('.wikipedia.org')) quality -= 2;

  return matches + quality - index * 0.05;
}

function selectResults(results: BrightDataOrganicResult[], query: string, maxResults: number): SearchResult[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const candidates = results
    .map((item, index) => ({ item, index, normalized: item.link ? normalizeUrl(item.link) : null }))
    .filter(({ item, normalized }) => normalized && item.title)
    .filter(({ item, normalized }) => {
      const titleKey = `${normalized!.host}|${(item.title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
      if (seenUrls.has(normalized!.key) || seenTitles.has(titleKey)) return false;
      seenUrls.add(normalized!.key);
      seenTitles.add(titleKey);
      return true;
    })
    .map(({ item, index, normalized }) => ({
      item,
      normalized: normalized!,
      score: candidateScore(item, query, index),
    }))
    .sort((a, b) => b.score - a.score);

  return candidates.slice(0, maxResults).map(({ item, normalized, score }) => ({
    url: normalized.url,
    title: item.title!,
    content: item.description || item.title!,
    score,
    domain: normalized.host,
  }));
}

async function searchBrightData(query: string, maxResults: number): Promise<SearchResult[]> {
  if (!MCP_URL) {
    console.error('[Bright Data Search] BRIGHTDATA_MCP_URL is not configured');
    return [];
  }

  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'search_engine_batch',
        arguments: {
          queries: [{ query, engine: 'bing', country: 'us', page: 0 }],
        },
      },
    }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Bright Data MCP HTTP error: ${response.status}`);
  }

  const rpc = parseSseResponse(await response.text());
  if (rpc.error) {
    throw new Error(`Bright Data MCP error: ${rpc.error.message || rpc.error.code || 'unknown error'}`);
  }

  const resultText = rpc.result?.content?.find((item) => item.type === 'text')?.text;
  if (!resultText || rpc.result?.isError) {
    throw new Error('Bright Data MCP search tool returned no usable result');
  }

  return selectResults(parseSearchResults(resultText), query, maxResults);
}

export async function searchWeb(query: string, maxResults: number = 5): Promise<SearchResult[]> {
  try {
    console.log('[Bright Data Search] Fetching web results');
    const results = await searchBrightData(query, maxResults);
    console.log(`[Bright Data Search] Returned ${results.length} results`);
    return results;
  } catch (error) {
    console.error('[Bright Data Search] Error:', error instanceof Error ? error.message : 'unknown error');
    return [];
  }
}

export function formatSearchResults(results: SearchResult[]): string {
  if (results.length === 0) {
    return 'Tidak ada informasi terbaru yang ditemukan dari web.';
  }

  return results
    .map((result, index) => {
      const cleanContent = result.content
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/\*(.+?)\*/g, '$1')
        .replace(/__ (.+?) __/g, '$1')
        .replace(/_ (.+?) _/g, '$1');

      return `[RESULT ${index + 1}]\nURL: ${result.url}\nTitle: ${result.title}\nContent: ${cleanContent}\nDomain: ${result.domain}\n---`;
    })
    .join('\n\n');
}

export function generatePromptWithContext(userMessage: string, searchResults: SearchResult[]): string {
  const context = formatSearchResults(searchResults);
  return `Berdasarkan informasi terbaru dari web berikut:\n\n${context}\n\nPertanyaan pengguna: ${userMessage}\n\nSilakan jawab pertanyaan di atas dengan menggunakan informasi dari sumber di atas. Jika informasi tidak cukup, katakan dengan jujur bahwa Anda tidak memiliki informasi yang cukup. Sebutkan sumber informasi jika memungkinkan.`;
}
