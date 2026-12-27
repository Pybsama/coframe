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

export interface SvgPoint {
  x: number;
  y: number;
}

function getAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = attrs.match(re);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function numAttr(attrs: string, name: string, fallback = 0): number {
  const raw = getAttr(attrs, name);
  if (raw === null) return fallback;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function sampleCubic(
  p0: SvgPoint,
  p1: SvgPoint,
  p2: SvgPoint,
  p3: SvgPoint,
  steps = 8
): SvgPoint[] {
  const out: SvgPoint[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    out.push({
      x: inv * inv * inv * p0.x + 3 * inv * inv * t * p1.x + 3 * inv * t * t * p2.x + t * t * t * p3.x,
      y: inv * inv * inv * p0.y + 3 * inv * inv * t * p1.y + 3 * inv * t * t * p2.y + t * t * t * p3.y
    });
  }
  return out;
}

function sampleQuad(p0: SvgPoint, p1: SvgPoint, p2: SvgPoint, steps = 6): SvgPoint[] {
  const out: SvgPoint[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    out.push({
      x: inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
      y: inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y
    });
  }
  return out;
}

function parseSvgPathData(d: string): SvgPoint[][] {
  const subpaths: SvgPoint[][] = [];
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return subpaths;

  let idx = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevCmd = "";
  let current: SvgPoint[] = [];

  const nextNum = (): number => {
    const val = parseFloat(tokens[idx++] ?? "0");
    return Number.isFinite(val) ? val : 0;
  };
  const isNumAhead = (): boolean => idx < tokens.length && !/^[a-zA-Z]$/.test(tokens[idx]!);

  const flush = () => {
    if (current.length >= 2) subpaths.push(current);
    current = [];
  };

  while (idx < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[idx]!)) {
      cmd = tokens[idx++]!;
    } else if (!cmd) {
      break;
    }

    switch (cmd) {
      case "M":
      case "m": {
        flush();
        const x = nextNum();
        const y = nextNum();
        cx = cmd === "m" ? cx + x : x;
        cy = cmd === "m" ? cy + y : y;
        sx = cx;
        sy = cy;
        current.push({ x: cx, y: cy });
        // Subsequent coordinate pairs are implicit L/l
        cmd = cmd === "m" ? "l" : "L";
        prevCmd = "M";
        break;
      }
      case "L":
      case "l": {
        const x = nextNum();
        const y = nextNum();
        cx = cmd === "l" ? cx + x : x;
        cy = cmd === "l" ? cy + y : y;
        current.push({ x: cx, y: cy });
        prevCmd = "L";
        break;
      }
      case "H":
      case "h": {
        const x = nextNum();
        cx = cmd === "h" ? cx + x : x;
        current.push({ x: cx, y: cy });
        prevCmd = "H";
        break;
      }
      case "V":
      case "v": {
        const y = nextNum();
        cy = cmd === "v" ? cy + y : y;
        current.push({ x: cx, y: cy });
        prevCmd = "V";
        break;
      }
      case "C":
      case "c": {
        const rel = cmd === "c";
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        current.push(...sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }));
        prevCtrlX = x2;
        prevCtrlY = y2;
        cx = x;
        cy = y;
        prevCmd = "C";
        break;
      }
      case "S":
      case "s": {
        const rel = cmd === "s";
        const x1 = prevCmd === "C" || prevCmd === "S" ? 2 * cx - prevCtrlX : cx;
        const y1 = prevCmd === "C" || prevCmd === "S" ? 2 * cy - prevCtrlY : cy;
        const x2 = nextNum() + (rel ? cx : 0);
        const y2 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        current.push(...sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }));
        prevCtrlX = x2;
        prevCtrlY = y2;
        cx = x;
        cy = y;
        prevCmd = "S";
        break;
      }
      case "Q":
      case "q": {
        const rel = cmd === "q";
        const x1 = nextNum() + (rel ? cx : 0);
        const y1 = nextNum() + (rel ? cy : 0);
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        current.push(...sampleQuad({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }));
        prevCtrlX = x1;
        prevCtrlY = y1;
        cx = x;
        cy = y;
        prevCmd = "Q";
        break;
      }
      case "T":
      case "t": {
        const rel = cmd === "t";
        const x1 = prevCmd === "Q" || prevCmd === "T" ? 2 * cx - prevCtrlX : cx;
        const y1 = prevCmd === "Q" || prevCmd === "T" ? 2 * cy - prevCtrlY : cy;
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        current.push(...sampleQuad({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }));
        prevCtrlX = x1;
        prevCtrlY = y1;
        cx = x;
        cy = y;
        prevCmd = "T";
        break;
      }
      case "A":
      case "a": {
        const rel = cmd === "a";
        const rx = Math.abs(nextNum());
        const ry = Math.abs(nextNum());
        nextNum(); // x-axis-rotation
        nextNum(); // large-arc-flag
        const sweep = nextNum();
        const x = nextNum() + (rel ? cx : 0);
        const y = nextNum() + (rel ? cy : 0);
        // Approximate arc with a smooth quadratic bow toward the sweep normal
        const mx = (cx + x) * 0.5;
        const my = (cy + y) * 0.5;
        const dx = x - cx;
        const dy = y - cy;
        const chord = Math.max(1, Math.hypot(dx, dy));
        const sag = Math.min(Math.max(rx, ry) * 0.45, chord * 0.35) * (sweep ? 1 : -1);
        const ctrl = { x: mx - (dy / chord) * sag, y: my + (dx / chord) * sag };
        current.push(...sampleQuad({ x: cx, y: cy }, ctrl, { x, y }, 6));
        cx = x;
        cy = y;
        prevCmd = "A";
        break;
      }
      case "Z":
      case "z": {
        if (current.length > 0 && (Math.hypot(cx - sx, cy - sy) > 0.5)) {
          current.push({ x: sx, y: sy });
        }
        cx = sx;
        cy = sy;
        flush();
        prevCmd = "Z";
        break;
      }
      default: {
        // Skip unknown command tokens safely
        while (isNumAhead()) idx++;
        cmd = "";
        break;
      }
    }
  }
  flush();
  return subpaths;
}

/**
 * Extracts ordered world-space stroke polylines from a sanitized SVG illustration so
 * the Canvas2D renderer and AI pen cursor can sketch the vector drawing stroke-by-stroke
 * before gently fading in fills and crisp labels.
 */
export function extractSvgStrokePolylines(
  safeSvg: string,
  targetW: number,
  targetH: number,
  worldX: number,
  worldY: number
): SvgPoint[][] {
  if (!safeSvg) return [];

  // Strip <defs>...</defs> so marker/clipPath primitives aren't sketched directly
  const body = safeSvg.replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, "");

  // Parse viewBox -> world coordinate transform
  let vbX = 0;
  let vbY = 0;
  let vbW = targetW;
  let vbH = targetH;
  const openEnd = safeSvg.indexOf(">");
  const openTag = openEnd >= 0 ? safeSvg.slice(0, openEnd + 1) : "";
  const vbMatch = openTag.match(
    /\bviewBox\s*=\s*["']\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i
  );
  if (vbMatch) {
    vbX = parseFloat(vbMatch[1]!);
    vbY = parseFloat(vbMatch[2]!);
    vbW = Math.max(1, parseFloat(vbMatch[3]!));
    vbH = Math.max(1, parseFloat(vbMatch[4]!));
  }

  const mapPt = (p: SvgPoint): SvgPoint => ({
    x: worldX + ((p.x - vbX) / vbW) * targetW,
    y: worldY + ((p.y - vbY) / vbH) * targetH
  });

  const rawPaths: SvgPoint[][] = [];
  const tagRe = /<(path|line|rect|circle|ellipse|polyline|polygon)\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(body)) !== null) {
    const tag = match[1]!.toLowerCase();
    const attrs = match[2] ?? "";

    if (tag === "line") {
      const x1 = numAttr(attrs, "x1");
      const y1 = numAttr(attrs, "y1");
      const x2 = numAttr(attrs, "x2");
      const y2 = numAttr(attrs, "y2");
      if (Math.hypot(x2 - x1, y2 - y1) > 1.5) {
        rawPaths.push([{ x: x1, y: y1 }, { x: x2, y: y2 }]);
      }
    } else if (tag === "rect") {
      const x = numAttr(attrs, "x");
      const y = numAttr(attrs, "y");
      const w = numAttr(attrs, "width");
      const h = numAttr(attrs, "height");
      // Skip full-bleed background rects so the pen sketches actual illustration content first
      if (w <= 2 || h <= 2) continue;
      if (w >= vbW * 0.92 && h >= vbH * 0.92) continue;
      rawPaths.push([
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
        { x, y }
      ]);
    } else if (tag === "circle") {
      const cx = numAttr(attrs, "cx");
      const cy = numAttr(attrs, "cy");
      const r = numAttr(attrs, "r");
      if (r <= 1.2) continue;
      const steps = Math.max(14, Math.min(32, Math.round(r * 0.7)));
      const pts: SvgPoint[] = [];
      for (let i = 0; i <= steps; i++) {
        const ang = -Math.PI * 0.75 + (i / steps) * Math.PI * 2;
        pts.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r });
      }
      rawPaths.push(pts);
    } else if (tag === "ellipse") {
      const cx = numAttr(attrs, "cx");
      const cy = numAttr(attrs, "cy");
      const rx = numAttr(attrs, "rx");
      const ry = numAttr(attrs, "ry");
      if (rx <= 1.2 || ry <= 1.2) continue;
      const steps = 24;
      const pts: SvgPoint[] = [];
      for (let i = 0; i <= steps; i++) {
        const ang = -Math.PI * 0.75 + (i / steps) * Math.PI * 2;
        pts.push({ x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry });
      }
      rawPaths.push(pts);
    } else if (tag === "polyline" || tag === "polygon") {
      const ptsAttr = getAttr(attrs, "points");
      if (!ptsAttr) continue;
      const nums = ptsAttr.match(/[-+]?(?:\d*\.\d+|\d+\.?)/g)?.map(Number) ?? [];
      const pts: SvgPoint[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pts.push({ x: nums[i]!, y: nums[i + 1]! });
      }
      if (tag === "polygon" && pts.length >= 2) {
        pts.push(pts[0]!);
      }
      if (pts.length >= 2) rawPaths.push(pts);
    } else if (tag === "path") {
      const d = getAttr(attrs, "d");
      if (!d) continue;
      for (const sub of parseSvgPathData(d)) {
        if (sub.length >= 2) rawPaths.push(sub);
      }
    }

    if (rawPaths.length >= 64) break;
  }

  return rawPaths
    .map((poly) => poly.map(mapPt))
    .filter((poly) => {
      if (poly.length < 2) return false;
      let len = 0;
      for (let i = 0; i < poly.length - 1; i++) {
        len += Math.hypot(poly[i + 1]!.x - poly[i]!.x, poly[i + 1]!.y - poly[i]!.y);
      }
      return len >= 3;
    });
}
