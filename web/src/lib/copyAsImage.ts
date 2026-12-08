/**
 * 047: renders a message's graphic block to a PNG data URL, entirely in the
 * frontend (FR-004). No format is converted into another one first — the
 * probe (probe-047-copy.mjs, 2026-11-18) pinned the two real paths:
 *
 * - SVG / Mermaid render as `<svg>`: serialize and draw through an Image into
 *   a canvas. foreignObject labels survive (probe: inked 2.9% vs 0% without).
 * - KaTeX is HTML+MathML: wrapped into a foreignObject `<svg>` with the
 *   page's KaTeX CSS and its @font-face resources inlined as data URLs — the
 *   probe shows the bitmaps differ with fonts fetched (dataUrlDiffers=true),
 *   i.e. the fonts apply inside the img-SVG context.
 *
 * All PNGs get a white backdrop: the panel renders on the IDE light theme, so
 * the copy matches what the user sees and stays visible on any paste target.
 * The clipboard channel is the 012 `ide.copyImage` bridge (Q3 复核: a CDP-side
 * direct `navigator.clipboard.write` cannot pass the focus check — the bridge
 * is the machine-verified path; both sides add no new bridge method).
 */

const FONT_DATA_URL_CACHE = new Map<string, string>();

const PNG_MAX_SIDE = 2000;

/** Collects the page's CSS that matches `filter`, fonts rewritten to data URLs. */
async function inlinedCss(filter: RegExp): Promise<string> {
  let css = "";
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList | undefined;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin sheet — never ours, skip
    }
    if (!rules) continue;
    for (const rule of rules) {
      const text = rule.cssText ?? "";
      if (filter.test(text)) css += text + "\n";
    }
  }
  const urls = [...new Set([...css.matchAll(/url\(["']?([^)"']+\.woff2?)["']?\)/g)].map((m) => m[1]))];
  for (const url of urls) {
    let dataUrl = FONT_DATA_URL_CACHE.get(url);
    if (dataUrl === undefined) {
      dataUrl = "";
      try {
        const res = await fetch(new URL(url, location.href).href);
        if (res.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
          }
          dataUrl = `data:font/woff2;base64,${btoa(binary)}`;
        }
      } catch {
        dataUrl = ""; // font fetch failure degrades to the fallback glyphs
      }
      FONT_DATA_URL_CACHE.set(url, dataUrl);
    }
    if (dataUrl) css = css.split(url).join(dataUrl);
  }
  return css;
}

function drawToPng(img: HTMLImageElement, width: number, height: number): string {
  const scale = Math.min(2, PNG_MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  return new Promise((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = src;
  });
}

/** SVG path (039 inline SVG / 040 Mermaid figure): serialize → Image → canvas. */
async function rasterizeSvg(svg: SVGElement): Promise<string> {
  const rect = svg.getBoundingClientRect();
  const width = Math.round(rect.width || parseFloat(svg.getAttribute("width") || "") || 300);
  const height = Math.round(rect.height || parseFloat(svg.getAttribute("height") || "") || 150);
  const clone = svg.cloneNode(true) as SVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  const xml = new XMLSerializer().serializeToString(clone);
  const img = await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml));
  return drawToPng(img, width, height);
}

/**
 * HTML path (040 KaTeX): foreignObject wrapper + the block's CSS (KaTeX rules
 * incl. data-URL fonts) inlined, then the same Image → canvas draw.
 *
 * 052 修订（真机两缺陷）：
 *   1. 导出图片**底部被截断**。旧 canvas 高度 = `rect.height + 16`、内层
 *      `padding:8px`，KaTeX 的 `.katex-display { margin: 1em 0 }` 和
 *      `.katex .base/.strut` 的负 `margin-left/right` 会把字形拉到测量盒之外 →
 *      底部（分式/求和的上下线、`displaystyle`）与两侧笔画被 canvas 裁掉。
 *   2. 导出内容与「复制为图片」等**相邻文字样式重叠**。同一个负 margin 让
 *      KaTeX 内容溢出 wrapper，与内层 div 的 padding / 相邻元素交叠。
 *
 * 修法都在 wrapper 的尺寸与呼吸上（不碰 KaTeX CSS 本身，避免影响屏幕上那份）：
 *   - `box-sizing: border-box` + **上下各 32px**、**左右各 24px** 的 padding：
 *     负 margin 溢出的部分仍落在 padding 盒里，canvas 裁不到；
 *   - canvas 尺寸加上同样的 padding，并把高度**额外再放大 1.3×**（`ig(` 这类
 *     定位用 margin-top 撑高的大括号在测量盒里量不到），宽高都向上取整到整像素；
 *   - `.katex-display` 的 margin 归零，别让 1em 的上下 margin 在画布外起算。
 */
const HTML_PATH_PAD_X = 24;
const HTML_PATH_PAD_Y = 32;
const HTML_PATH_HEIGHT_SLACK = 1.3;

/**
 * 只在**导出副本**里生效的 KaTeX 覆盖（屏幕上那份的 CSS 一个字都没动）：
 * `.katex-display` 默认上下各 1em 的 margin 是「底部被截断」的另一半来源——
 * 它让公式在 wrapper 里上移 1em，下边的上下线/`ig(` 大括号超出 canvas 底边。
 * 归零它（上下呼吸已由 HTML_PATH_PAD_Y 提供）。
 */
const KATEX_EXPORT_OVERRIDES =
  "<style>.katex-display{margin:0 !important}</style>";

async function rasterizeHtml(el: HTMLElement): Promise<string> {
  const rect = el.getBoundingClientRect();
  const width = Math.max(1, Math.ceil(rect.width) + HTML_PATH_PAD_X * 2);
  const height = Math.max(1, Math.ceil(Math.round(rect.height) * HTML_PATH_HEIGHT_SLACK) + HTML_PATH_PAD_Y * 2);
  const css = await inlinedCss(/katex/i);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="background:#ffffff;padding:${HTML_PATH_PAD_Y}px ${HTML_PATH_PAD_X}px;box-sizing:border-box;font:14px/1.4 sans-serif;overflow:visible;">` +
    `<style>${css.replace(/<\/?[a-z][^>]*>/gi, "")}</style>` +
    KATEX_EXPORT_OVERRIDES +
    el.outerHTML +
    `</div></foreignObject></svg>`;
  const img = await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
  return drawToPng(img, width, height);
}

/** Dispatches on the block kind; throws when the block cannot be rasterized. */
export async function rasterizeElement(el: Element): Promise<string> {
  if (el instanceof SVGElement) return rasterizeSvg(el);
  if (el instanceof HTMLElement) return rasterizeHtml(el);
  throw new Error("unsupported block for copy-as-image");
}

/**
 * Pure part for the unit tests: the SVG string builder for the HTML path —
 * the wrapper shape (styles inlined, tags stripped from cssText, white
 * backdrop) is where the fidelity risk lives.
 *
 * 与 `rasterizeHtml` 同构（052：`box-sizing:border-box` + 不对称 padding +
 * `overflow:visible`）。测试把这里的 padding 断言钉死，防止又改回紧贴的旧值。
 */
export function buildHtmlWrapper(inner: string, css: string, width: number, height: number): string {
  const stripped = css.replace(/<\/?[a-z][^>]*>/gi, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="background:#ffffff;padding:${HTML_PATH_PAD_Y}px ${HTML_PATH_PAD_X}px;box-sizing:border-box;font:14px/1.4 sans-serif;overflow:visible;">` +
    `<style>${stripped}</style>` +
    KATEX_EXPORT_OVERRIDES +
    inner +
    `</div></foreignObject></svg>`
  );
}

/** Pure: the canvas size for a rendered block (2x until the cap). */
export function pngCanvasSize(width: number, height: number): { w: number; h: number } {
  const scale = Math.min(2, PNG_MAX_SIDE / Math.max(width, height));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}
