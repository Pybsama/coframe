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

function expandIpv6ToBytes(rawIp: string): number[] | null {
  const zoneIdx = rawIp.indexOf("%");
  const ip = (zoneIdx === -1 ? rawIp : rawIp.slice(0, zoneIdx)).toLowerCase();
  const halves = ip.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string, allowIpv4Tail: boolean): number[] | null => {
    if (!side) return [];
    const parts = side.split(":");
    const groups: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (allowIpv4Tail && i === parts.length - 1 && part.includes(".")) {
        const octs = part.split(".").map(Number);
        if (octs.length !== 4 || octs.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        groups.push(((octs[0]! << 8) | octs[1]!) >>> 0, ((octs[2]! << 8) | octs[3]!) >>> 0);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        groups.push(parseInt(part, 16));
      }
    }
    return groups;
  };

  let groups: number[];
  if (halves.length === 2) {
    const left = parseSide(halves[0]!, false);
    const right = parseSide(halves[1]!, true);
    if (!left || !right || left.length + right.length >= 8) return null;
    groups = [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
  } else {
    const full = parseSide(halves[0]!, true);
    if (!full || full.length !== 8) return null;
    groups = full;
  }

  const bytes: number[] = [];
  for (const g of groups) {
    bytes.push((g >> 8) & 0xff, g & 0xff);
  }
  return bytes;
}

function isPrivateIpv6(ip: string): boolean {
  const bytes = expandIpv6ToBytes(ip);
  if (!bytes || bytes.length !== 16) return true;
  const allZeroPrefix = bytes.slice(0, 10).every((b) => b === 0);

  // Unspecified (::) and loopback (::1)
  if (allZeroPrefix && bytes[10] === 0 && bytes[11] === 0 && bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0) {
    if (bytes[15] === 0 || bytes[15] === 1) return true;
  }
  // IPv4-mapped IPv6 (::ffff:0:0/96) — handles both dotted-quad and hex-normalized forms like ::ffff:7f00:1
  if (allZeroPrefix && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPrivateIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  // Deprecated IPv4-compatible IPv6 (::/96)
  if (allZeroPrefix && bytes[10] === 0 && bytes[11] === 0) {
    return isPrivateIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  // NAT64 well-known prefix (64:ff9b::/96)
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    bytes.slice(4, 12).every((b) => b === 0)
  ) {
    return isPrivateIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  // 6to4 (2002::/16) — inspect embedded IPv4
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    return isPrivateIpv4(`${bytes[2]}.${bytes[3]}.${bytes[4]}.${bytes[5]}`);
  }
  // Unique Local fc00::/7, link-local fe80::/10, deprecated site-local fec0::/10, multicast ff00::/8
  if ((bytes[0]! & 0xfe) === 0xfc) return true;
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true;
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0xc0) return true;
  if (bytes[0] === 0xff) return true;
  // Documentation (2001:db8::/32) & Teredo (2001::/32)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) return true;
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
          "User-Agent": "InkpairBot/0.2 (+https://github.com/inkpair/inkpair)",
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
        "User-Agent": "Mozilla/5.0 (compatible; Inkpair/0.2)",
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
