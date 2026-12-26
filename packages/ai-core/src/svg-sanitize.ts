export interface SanitizedSvgResult {
  safeSvg: string;
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Strictly sanitizes AI-generated SVG vector illustrations before rendering as an `<img>` / canvas image:
 * - Requires a `<svg ...>...</svg>` root element.
 * - Strips active/unsafe tags (`script`, `foreignObject`, `iframe`, `object`, `embed`, `link`, `meta`, `base`).
 * - Strips all inline `on*` event attributes, `javascript:` URIs, external `http(s)://` links, and CSS `@import`/`url(http...)`.
 * - Ensures `xmlns="http://www.w3.org/2000/svg"` and extracts clean intrinsic dimensions.
 */
export function sanitizeSvgIllustration(
  rawInput: string,
  preferredW?: number,
  preferredH?: number
): SanitizedSvgResult | null {
  if (!rawInput || typeof rawInput !== "string") return null;
  const match = rawInput.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;

  let svg = match[0];

  // Remove dangerous elements completely
  svg = svg
    .replace(/<(script|foreignObject|iframe|object|embed|link|meta|base)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|foreignObject|iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  // Strip inline event handlers (`onload=...`, `onclick=...`, etc.)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  // Strip dangerous href / xlink:href values (allow only internal `#id` references)
  svg = svg.replace(/\s+(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi, "");

  // Strip @import or external url(...) inside style blocks/attributes
  svg = svg
    .replace(/@import[^;]+;?/gi, "")
    .replace(/url\(\s*['"]?(?:https?:|javascript:|data:text\/html)[^)]*\)/gi, "none")
    .replace(/javascript:/gi, "");

  // Ensure xmlns attribute exists on opening <svg> tag
  if (!/\bxmlns\s*=/i.test(svg.slice(0, svg.indexOf(">") + 1))) {
    svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  // Infer intrinsic aspect ratio from viewBox or width/height
  const openTag = svg.slice(0, svg.indexOf(">") + 1);
  let natW = 480;
  let natH = 320;
  const vbMatch = openTag.match(/\bviewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (vbMatch) {
    const w = parseFloat(vbMatch[1]!);
    const h = parseFloat(vbMatch[2]!);
    if (w > 10 && h > 10) {
      natW = w;
      natH = h;
    }
  } else {
    const wm = openTag.match(/\bwidth\s*=\s*["']([\d.]+)/i);
    const hm = openTag.match(/\bheight\s*=\s*["']([\d.]+)/i);
    if (wm && hm) {
      const w = parseFloat(wm[1]!);
      const h = parseFloat(hm[1]!);
      if (w > 10 && h > 10) {
        natW = w;
        natH = h;
      }
    }
  }

  const aspect = natW / natH;
  let width = preferredW ?? Math.min(540, Math.max(240, Math.round(natW)));
  let height = preferredH ?? Math.round(width / aspect);
  if (!preferredW && preferredH) width = Math.round(preferredH * aspect);
  width = Math.max(120, Math.min(960, Math.round(width)));
  height = Math.max(90, Math.min(720, Math.round(height)));

  // Normalize explicit width/height on root <svg> so browsers rasterize crisply
  const updatedOpenTag = openTag
    .replace(/\s+\bwidth\s*=\s*["'][^"']*["']/gi, "")
    .replace(/\s+\bheight\s*=\s*["'][^"']*["']/gi, "")
    .replace(/>$/, ` width="${width}" height="${height}">`);
  svg = updatedOpenTag + svg.slice(openTag.length);

  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return { safeSvg: svg, dataUrl, width, height };
}
