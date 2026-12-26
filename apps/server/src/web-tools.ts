import dns from "node:dns/promises";
import net from "node:net";

export type SearchProviderId = "free" | "tavily" | "brave" | "exa" | "serper";

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) return true;
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);
  return false;
}

function isPrivateIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  return true;
}

/**
 * Validates that a user-supplied URL is a safe public http(s) target (SSRF protection).
 */
export async function validatePublicUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL format." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "Only http:// and https:// links are allowed." };
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, reason: "Local or internal network addresses are blocked." };
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) return { ok: false, reason: "Private or loopback IP addresses are blocked." };
    return { ok: true, url };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) return { ok: false, reason: "Could not resolve hostname." };
    for (const r of records) {
      if (isPrivateIp(r.address)) {
        return { ok: false, reason: "Hostname resolves to a private or loopback IP address." };
      }
    }
  } catch {
    return { ok: false, reason: "DNS lookup failed for hostname." };
  }
  return { ok: true, url };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function extractReadableTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

export async function fetchSafeUrlText(rawUrl: string): Promise<{ ok: true; title: string; url: string; text: string } | { ok: false; error: string }> {
  let current = rawUrl.trim();
  for (let hop = 0; hop < 3; hop++) {
    const check = await validatePublicUrl(current);
    if (!check.ok) return { ok: false, error: check.reason };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 10_000);
    try {
      const res = await fetch(check.url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: ac.signal,
        headers: {
          "User-Agent": "CoframeBot/0.2 (+https://github.com/coframe/coframe)",
          Accept: "text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5"
        }
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return { ok: false, error: "Redirect missing location header." };
        current = new URL(loc, check.url).toString();
        continue;
      }
      if (!res.ok) return { ok: false, error: `Target returned HTTP ${res.status}.` };

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      if (
        !contentType.includes("text/") &&
        !contentType.includes("json") &&
        !contentType.includes("xml") &&
        !contentType.includes("xhtml")
      ) {
        return { ok: false, error: `Unsupported content type (${contentType || "binary"}). Download and drop the file directly into Sources.` };
      }

      const buf = new Uint8Array(await res.arrayBuffer());
      const capped = buf.byteLength > 1_500_000 ? buf.subarray(0, 1_500_000) : buf;
      const body = new TextDecoder("utf-8", { fatal: false }).decode(capped);
      if (contentType.includes("html")) {
        const parsed = extractReadableTextFromHtml(body);
        return {
          ok: true,
          title: parsed.title || check.url.hostname,
          url: check.url.toString(),
          text: parsed.text.slice(0, 60_000)
        };
      }
      return {
        ok: true,
        title: check.url.pathname.split("/").filter(Boolean).pop() || check.url.hostname,
        url: check.url.toString(),
        text: body.slice(0, 60_000)
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Failed to fetch link." };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, error: "Too many redirects." };
}

async function searchDuckDuckGoFree(query: string, limit = 6): Promise<WebSearchResult[]> {
  // 1. DuckDuckGo HTML lightweight endpoint (no API key needed)
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Coframe/0.2)",
        Accept: "text/html"
      }
    });
    if (res.ok) {
      const html = await res.text();
      const results: WebSearchResult[] = [];
      const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snipRe = /<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;
      const snippets: string[] = [];
      let sm: RegExpExecArray | null;
      while ((sm = snipRe.exec(html)) !== null) {
        snippets.push(decodeHtmlEntities(sm[1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));
      }
      let m: RegExpExecArray | null;
      let idx = 0;
      while ((m = linkRe.exec(html)) !== null && results.length < limit) {
        let href = decodeHtmlEntities(m[1]!);
        const uddg = href.match(/[?&]uddg=([^&]+)/);
        if (uddg?.[1]) href = decodeURIComponent(uddg[1]);
        const title = decodeHtmlEntities(m[2]!.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
        if (href.startsWith("http") && title) {
          results.push({ title, url: href, snippet: snippets[idx] ?? "" });
        }
        idx++;
      }
      if (results.length > 0) return results;
    }
  } catch {
    // fall through to Instant Answer API
  }

  // 2. Fallback: DuckDuckGo Instant Answer JSON API
  try {
    const res = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };
    const out: WebSearchResult[] = [];
    if (json.AbstractText && json.AbstractURL) {
      out.push({ title: json.Heading || query, url: json.AbstractURL, snippet: json.AbstractText });
    }
    for (const topic of json.RelatedTopics ?? []) {
      if (out.length >= limit) break;
      if (topic.Text && topic.FirstURL) {
        out.push({ title: topic.Text.split(" - ")[0]!.slice(0, 90), url: topic.FirstURL, snippet: topic.Text });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function runWebSearch(
  query: string,
  provider: SearchProviderId,
  apiKey?: string,
  limit = 6
): Promise<{ provider: SearchProviderId; results: WebSearchResult[]; note?: string }> {
  const cleanQuery = query.trim().slice(0, 300);
  if (!cleanQuery) return { provider, results: [], note: "Empty query." };

  if (provider === "tavily" && apiKey) {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: apiKey, query: cleanQuery, max_results: limit })
    });
    if (!res.ok) throw new Error(`Tavily search failed (HTTP ${res.status}).`);
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    return {
      provider: "tavily",
      results: (data.results ?? []).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.content ?? "" }))
    };
  }

  if (provider === "brave" && apiKey) {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(cleanQuery)}&count=${limit}`, {
      headers: { Accept: "application/json", "X-Subscription-Token": apiKey }
    });
    if (!res.ok) throw new Error(`Brave Search failed (HTTP ${res.status}).`);
    const data = (await res.json()) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    return {
      provider: "brave",
      results: (data.web?.results ?? []).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.description ?? "" }))
    };
  }

  if (provider === "exa" && apiKey) {
    const res = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({ query: cleanQuery, numResults: limit, contents: { text: { maxCharacters: 400 } } })
    });
    if (!res.ok) throw new Error(`Exa search failed (HTTP ${res.status}).`);
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; text?: string }> };
    return {
      provider: "exa",
      results: (data.results ?? []).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.text ?? "" }))
    };
  }

  if (provider === "serper" && apiKey) {
    const res = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": apiKey },
      body: JSON.stringify({ q: cleanQuery, num: limit })
    });
    if (!res.ok) throw new Error(`Serper search failed (HTTP ${res.status}).`);
    const data = (await res.json()) as { organic?: Array<{ title?: string; link?: string; snippet?: string }> };
    return {
      provider: "serper",
      results: (data.organic ?? []).map((r) => ({ title: r.title ?? "", url: r.link ?? "", snippet: r.snippet ?? "" }))
    };
  }

  const results = await searchDuckDuckGoFree(cleanQuery, limit);
  return {
    provider: "free",
    results,
    note: results.length === 0 ? "Free search returned no results (rate limit or offline). You can optionally add a Tavily/Brave/Exa/Serper key in AI & Keys." : undefined
  };
}
