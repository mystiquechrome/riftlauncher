import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink } from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import { isLikelyBadgeImageUrl, isSafeHttpUrl } from "@/shared/color";

interface MarkdownBodyProps {
  markdown: string;
  compact?: boolean;
  onImageClick?: (image: { url: string; title?: string | null }) => void;
}

type InlineNode =
  | { type: "text"; value: string }
  | { type: "br" }
  | { type: "code"; value: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "del"; children: InlineNode[] }
  | { type: "link"; href: string; children: InlineNode[] }
  | {
      type: "image";
      src: string;
      alt: string;
      href?: string;
      width?: number;
      height?: number;
    };

type BlockNode =
  | { type: "heading"; level: number; children: InlineNode[] }
  | { type: "paragraph"; children: InlineNode[] }
  | { type: "code"; lang: string; value: string }
  | { type: "hr" }
  | { type: "blockquote"; blocks: BlockNode[] }
  | { type: "list"; ordered: boolean; items: BlockNode[][] }
  | { type: "table"; headers: InlineNode[][]; rows: InlineNode[][][] }
  | { type: "details"; summary: InlineNode[]; blocks: BlockNode[] }
  | { type: "center"; blocks: BlockNode[] };

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&hellip;/gi, "…")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function readHtmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i"
  );
  const m = attrs.match(re);
  if (!m) return undefined;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? "").trim();
}

function readNumericAttr(attrs: string, name: string): number | undefined {
  const raw = readHtmlAttr(attrs, name);
  if (!raw) return undefined;
  const n = parseInt(raw.replace(/px$/i, ""), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Light normalization so common Modrinth HTML fragments flow naturally through the block parser. */
function preprocessMarkdown(raw: string): string {
  return (
    raw
      .replace(/\r\n?/g, "\n")
      // Remove HTML comments
      .replace(/<!--[\s\S]*?-->/g, "")
      // Convert YouTube iframes commonly embedded in CurseForge descriptions into clickable links
      .replace(
        /<iframe\b[^>]*src\s*=\s*["'](https?:\/\/(?:www\.)?(?:youtube\.com\/embed\/|youtu\.be\/)([^"'?&]+))[^"']*["'][^>]*>[\s\S]*?<\/iframe>/gi,
        (_, _fullSrc, videoId) =>
          `\n\n[YouTube video](https://www.youtube.com/watch?v=${String(videoId)})\n\n`
      )
      // Strip remaining non-renderable iframes/scripts/styles safely
      .replace(/<(iframe|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      // Convert <pre><code>...</code></pre> or <pre>...</pre> into fenced code blocks
      .replace(
        /<pre\b[^>]*>(?:\s*<code\b[^>]*>)?([\s\S]*?)(?:<\/code>\s*)?<\/pre>/gi,
        (_, inner) => `\n\n\`\`\`\n${decodeHtmlEntities(String(inner)).trim()}\n\`\`\`\n\n`
      )
      // Convert <blockquote> into markdown blockquotes
      .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
        const lines = String(inner)
          .replace(/<\/?(?:p|div)\b[^>]*>/gi, "\n")
          .trim()
          .split("\n")
          .map((l) => `> ${l.trim()}`);
        return `\n\n${lines.join("\n")}\n\n`;
      })
      // Convert HTML headings to markdown headings on their own lines
      .replace(
        /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
        (_, lvl, inner) =>
          `\n\n${"#".repeat(Number(lvl))} ${String(inner).replace(/\n+/g, " ").trim()}\n\n`
      )
      // Convert <hr> to markdown hr
      .replace(/<hr\s*\/?>/gi, "\n\n---\n\n")
      // Convert HTML lists to markdown lists
      .replace(/<(?:ul|ol)[^>]*>([\s\S]*?)<\/(?:ul|ol)>/gi, (full, inner) => {
        const isOrdered = /^<ol\b/i.test(full);
        let idx = 1;
        const converted = String(inner).replace(
          /<li[^>]*>([\s\S]*?)<\/li>/gi,
          (_, itemBody) => {
            const prefix = isOrdered ? `${idx++}. ` : "- ";
            return `\n${prefix}${String(itemBody).replace(/\n+/g, " ").trim()}`;
          }
        );
        return `\n\n${converted.trim()}\n\n`;
      })
      // Normalize <p align="center"> / <div align="center"> into <center> blocks first
      .replace(
        /<(p|div)\b[^>]*align\s*=\s*["']?center["']?[^>]*>([\s\S]*?)<\/\1>/gi,
        (_, _tag, inner) => `\n\n<center>\n${String(inner).trim()}\n</center>\n\n`
      )
      // Unwrap remaining plain <div>/<p> wrappers
      .replace(/<\/?(?:p|div)\b[^>]*>/gi, "\n\n")
  );
}

/** Find matching closing tag for nested HTML blocks like <details> or <center>. */
function findClosingTag(
  lines: string[],
  startIdx: number,
  tagName: string
): { endIdx: number; innerLines: string[] } | null {
  const openRe = new RegExp(`<${tagName}\\b[^>]*>`, "i");
  const closeRe = new RegExp(`</${tagName}>`, "i");
  let depth = 0;
  const collected: string[] = [];

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    const opens = (line.match(new RegExp(`<${tagName}\\b[^>]*>`, "gi")) ?? [])
      .length;
    const closes = (line.match(new RegExp(`</${tagName}>`, "gi")) ?? []).length;

    if (i === startIdx) {
      depth += Math.max(1, opens) - closes;
      const afterOpen = line.replace(openRe, "");
      if (depth <= 0) {
        const inner = afterOpen.replace(closeRe, "");
        return { endIdx: i, innerLines: inner.trim() ? [inner] : [] };
      }
      if (afterOpen.trim()) collected.push(afterOpen);
      continue;
    }

    depth += opens - closes;
    if (depth <= 0) {
      const beforeClose = line.replace(closeRe, "");
      if (beforeClose.trim()) collected.push(beforeClose);
      return { endIdx: i, innerLines: collected };
    }
    collected.push(line);
  }
  return null;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed);
}

function parseInline(input: string, depth = 0): InlineNode[] {
  if (!input) return [];
  if (depth > 8) return [{ type: "text", value: decodeHtmlEntities(input) }];

  const nodes: InlineNode[] = [];
  let i = 0;
  let buf = "";

  const flushText = () => {
    if (buf) {
      nodes.push({ type: "text", value: decodeHtmlEntities(buf) });
      buf = "";
    }
  };

  while (i < input.length) {
    const rest = input.slice(i);

    // Escaped markdown punctuation
    if (input[i] === "\\" && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|<>]/.test(input[i + 1])) {
      buf += input[i + 1];
      i += 2;
      continue;
    }

    // Line breaks <br> / <br/>
    const brMatch = rest.match(/^<br\s*\/?>/i);
    if (brMatch) {
      flushText();
      nodes.push({ type: "br" });
      i += brMatch[0].length;
      continue;
    }

    // HTML linked image: <a href="..."><img ...></a>
    const htmlLinkedImg = rest.match(
      /^<a\b([^>]*)>\s*<img\b([^>]*?)\/?>\s*<\/a>/i
    );
    if (htmlLinkedImg) {
      const href = readHtmlAttr(htmlLinkedImg[1], "href");
      const src = readHtmlAttr(htmlLinkedImg[2], "src");
      const alt = readHtmlAttr(htmlLinkedImg[2], "alt") ?? "";
      const width = readNumericAttr(htmlLinkedImg[2], "width");
      const height = readNumericAttr(htmlLinkedImg[2], "height");
      if (src && isSafeHttpUrl(src)) {
        flushText();
        nodes.push({
          type: "image",
          src,
          alt,
          href: href && isSafeHttpUrl(href) ? href : undefined,
          width,
          height,
        });
        i += htmlLinkedImg[0].length;
        continue;
      }
    }

    // HTML standalone <img>
    const htmlImg = rest.match(/^<img\b([^>]*?)\/?>/i);
    if (htmlImg) {
      const src = readHtmlAttr(htmlImg[1], "src");
      const alt = readHtmlAttr(htmlImg[1], "alt") ?? "";
      const width = readNumericAttr(htmlImg[1], "width");
      const height = readNumericAttr(htmlImg[1], "height");
      if (src && isSafeHttpUrl(src)) {
        flushText();
        nodes.push({ type: "image", src, alt, width, height });
      }
      i += htmlImg[0].length;
      continue;
    }

    // HTML <a href="...">inner</a>
    const htmlLink = rest.match(/^<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (htmlLink) {
      const href = readHtmlAttr(htmlLink[1], "href");
      flushText();
      const children = parseInline(htmlLink[2], depth + 1);
      if (href && isSafeHttpUrl(href)) {
        nodes.push({ type: "link", href, children });
      } else {
        nodes.push(...children);
      }
      i += htmlLink[0].length;
      continue;
    }

    // HTML inline formatting tags <strong>, <b>, <em>, <i>, <s>, <del>, <code>
    const htmlFmt = rest.match(
      /^<(strong|b|em|i|s|del|code)\b[^>]*>([\s\S]*?)<\/\1>/i
    );
    if (htmlFmt) {
      const tag = htmlFmt[1].toLowerCase();
      const inner = htmlFmt[2];
      flushText();
      if (tag === "code") {
        nodes.push({ type: "code", value: decodeHtmlEntities(inner) });
      } else if (tag === "strong" || tag === "b") {
        nodes.push({ type: "strong", children: parseInline(inner, depth + 1) });
      } else if (tag === "em" || tag === "i") {
        nodes.push({ type: "em", children: parseInline(inner, depth + 1) });
      } else {
        nodes.push({ type: "del", children: parseInline(inner, depth + 1) });
      }
      i += htmlFmt[0].length;
      continue;
    }

    // Strip any other unknown inline HTML tags safely (keep their text content)
    const unknownTag = rest.match(/^<\/?[a-z][a-z0-9-]*(?:\s+[^>]*)?\/?>/i);
    if (unknownTag) {
      i += unknownTag[0].length;
      continue;
    }

    // Linked Markdown image: [![alt](imgUrl)](linkUrl)
    const mdLinkedImg = rest.match(
      /^\[!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/
    );
    if (mdLinkedImg) {
      const alt = decodeHtmlEntities(mdLinkedImg[1]);
      const src = mdLinkedImg[2].replace(/^<|>$/g, "");
      const href = mdLinkedImg[3].replace(/^<|>$/g, "");
      if (isSafeHttpUrl(src)) {
        flushText();
        nodes.push({
          type: "image",
          src,
          alt,
          href: isSafeHttpUrl(href) ? href : undefined,
        });
        i += mdLinkedImg[0].length;
        continue;
      }
    }

    // Markdown image: ![alt](url)
    const mdImg = rest.match(
      /^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/
    );
    if (mdImg) {
      const alt = decodeHtmlEntities(mdImg[1]);
      const src = mdImg[2].replace(/^<|>$/g, "");
      if (isSafeHttpUrl(src)) {
        flushText();
        nodes.push({ type: "image", src, alt });
        i += mdImg[0].length;
        continue;
      }
    }

    // Markdown link: [label](url)
    const mdLink = rest.match(
      /^\[([^\]]+)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/
    );
    if (mdLink) {
      const label = mdLink[1];
      const href = mdLink[2].replace(/^<|>$/g, "");
      if (isSafeHttpUrl(href)) {
        flushText();
        nodes.push({
          type: "link",
          href,
          children: parseInline(label, depth + 1),
        });
        i += mdLink[0].length;
        continue;
      }
    }

    // Inline code: `code`
    const codeMatch = rest.match(/^`([^`\n]+)`/);
    if (codeMatch) {
      flushText();
      nodes.push({ type: "code", value: codeMatch[1] });
      i += codeMatch[0].length;
      continue;
    }

    // Bold **text** or __text__
    const boldMatch = rest.match(/^(\*\*|__)(?=\S)([\s\S]*?\S)\1/);
    if (boldMatch) {
      flushText();
      nodes.push({
        type: "strong",
        children: parseInline(boldMatch[2], depth + 1),
      });
      i += boldMatch[0].length;
      continue;
    }

    // Strikethrough ~~text~~
    const delMatch = rest.match(/^~~(?=\S)([\s\S]*?\S)~~/);
    if (delMatch) {
      flushText();
      nodes.push({
        type: "del",
        children: parseInline(delMatch[1], depth + 1),
      });
      i += delMatch[0].length;
      continue;
    }

    // Italic *text* or _text_ (avoid breaking snake_case words)
    const italicStar = rest.match(/^\*(?!\s|\*)([^*\n]+?)(?<!\s)\*/);
    if (italicStar) {
      flushText();
      nodes.push({
        type: "em",
        children: parseInline(italicStar[1], depth + 1),
      });
      i += italicStar[0].length;
      continue;
    }
    const prevChar = i > 0 ? input[i - 1] : " ";
    if (/\s|[([{'"-]/.test(prevChar)) {
      const italicUnder = rest.match(/^_(?!\s|_)([^_\n]+?)(?<!\s)_(?=\s|$|[.,!?;:)\]}])/);
      if (italicUnder) {
        flushText();
        nodes.push({
          type: "em",
          children: parseInline(italicUnder[1], depth + 1),
        });
        i += italicUnder[0].length;
        continue;
      }
    }

    // Bare autolink: https://...
    const bareUrl = rest.match(/^https?:\/\/[^\s<>()]+/);
    if (bareUrl) {
      const rawUrl = bareUrl[0].replace(/[.,;:!?]+$/, "");
      if (isSafeHttpUrl(rawUrl)) {
        flushText();
        nodes.push({
          type: "link",
          href: rawUrl,
          children: [{ type: "text", value: rawUrl.replace(/^https?:\/\//, "") }],
        });
        i += rawUrl.length;
        continue;
      }
    }

    buf += input[i];
    i += 1;
  }

  flushText();
  return nodes;
}

function parseBlocks(lines: string[], depth = 0): BlockNode[] {
  if (depth > 6) {
    const joined = lines.join("\n").trim();
    return joined ? [{ type: "paragraph", children: parseInline(joined) }] : [];
  }

  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block ```
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      blocks.push({ type: "code", lang, value: codeLines.join("\n") });
      continue;
    }

    // Collapsible <details> block
    if (/^<details\b/i.test(trimmed)) {
      const found = findClosingTag(lines, i, "details");
      if (found) {
        const innerJoined = found.innerLines.join("\n");
        let summaryText = "Details";
        let bodyRaw = innerJoined;
        const summaryMatch = innerJoined.match(
          /<summary[^>]*>([\s\S]*?)<\/summary>/i
        );
        if (summaryMatch) {
          summaryText = summaryMatch[1].replace(/\n+/g, " ").trim() || "Details";
          bodyRaw = innerJoined.replace(summaryMatch[0], "");
        }
        blocks.push({
          type: "details",
          summary: parseInline(summaryText),
          blocks: parseBlocks(bodyRaw.split("\n"), depth + 1),
        });
        i = found.endIdx + 1;
        continue;
      }
    }

    // Centered block: <center> or <div align="center"> or <p align="center">
    const centerTagMatch = trimmed.match(
      /^<(center|div|p)\b([^>]*)>/i
    );
    if (
      centerTagMatch &&
      (centerTagMatch[1].toLowerCase() === "center" ||
        /align\s*=\s*["']?center["']?/i.test(centerTagMatch[2]))
    ) {
      const tag = centerTagMatch[1].toLowerCase();
      const found = findClosingTag(lines, i, tag);
      if (found) {
        const innerBlocks = parseBlocks(found.innerLines, depth + 1);
        if (innerBlocks.length > 0) {
          blocks.push({ type: "center", blocks: innerBlocks });
        }
        i = found.endIdx + 1;
        continue;
      }
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // ATX Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        children: parseInline(headingMatch[2]),
      });
      i++;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({
        type: "blockquote",
        blocks: parseBlocks(quoteLines, depth + 1),
      });
      continue;
    }

    // Pipe Table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headerCells = splitTableRow(trimmed).map((c) => parseInline(c));
      i += 2;
      const bodyRows: InlineNode[][][] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes("|")
      ) {
        bodyRows.push(splitTableRow(lines[i]).map((c) => parseInline(c)));
        i++;
      }
      blocks.push({ type: "table", headers: headerCells, rows: bodyRows });
      continue;
    }

    // Unordered or ordered list
    const listMatch = rawLine.match(/^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/);
    if (listMatch) {
      const ordered = Boolean(listMatch[3]);
      const baseIndent = listMatch[1].length;
      const items: BlockNode[][] = [];

      while (i < lines.length) {
        const cur = lines[i];
        const m = cur.match(/^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/);
        if (!m) break;
        const indent = m[1].length;
        const curOrdered = Boolean(m[3]);
        if (indent < baseIndent || (indent === baseIndent && curOrdered !== ordered)) {
          break;
        }
        if (indent > baseIndent) {
          // Nested sub-list belongs to previous item
          const subLines: string[] = [];
          while (i < lines.length) {
            const sub = lines[i];
            if (!sub.trim()) {
              i++;
              break;
            }
            const lead = sub.match(/^(\s*)/)?.[1].length ?? 0;
            if (lead <= baseIndent) break;
            subLines.push(sub.slice(Math.min(lead, baseIndent + 2)));
            i++;
          }
          if (items.length > 0 && subLines.length > 0) {
            items[items.length - 1].push(...parseBlocks(subLines, depth + 1));
          }
          continue;
        }

        const itemLines: string[] = [m[4]];
        i++;
        while (i < lines.length) {
          const next = lines[i];
          if (!next.trim()) break;
          if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(next)) break;
          const lead = next.match(/^(\s*)/)?.[1].length ?? 0;
          if (lead > baseIndent) {
            itemLines.push(next.trim());
            i++;
          } else {
            break;
          }
        }
        items.push([
          { type: "paragraph", children: parseInline(itemLines.join(" ")) },
        ]);
      }

      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph (gather contiguous non-special lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const l = lines[i];
      const t = l.trim();
      if (!t) break;
      if (
        /^```/.test(t) ||
        /^#{1,6}\s+/.test(t) ||
        /^(?:---+|\*\*\*+|___+)$/.test(t) ||
        /^>\s?/.test(t) ||
        /^<details\b/i.test(t) ||
        /^<(?:center)\b/i.test(t) ||
        /^<(?:div|p)\b[^>]*align\s*=\s*["']?center["']?/i.test(t) ||
        /^\s*(?:[-*+]|\d+[.)])\s+/.test(l)
      ) {
        if (paraLines.length > 0) break;
      }
      if (
        paraLines.length === 0 &&
        t.includes("|") &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        break;
      }
      paraLines.push(t);
      i++;
    }

    if (paraLines.length > 0) {
      blocks.push({
        type: "paragraph",
        children: parseInline(paraLines.join("\n")),
      });
    } else {
      i++;
    }
  }

  return blocks;
}

function isMediaOnlyParagraph(children: InlineNode[]): boolean {
  let hasImage = false;
  for (const node of children) {
    if (node.type === "image") {
      hasImage = true;
    } else if (node.type === "br") {
      continue;
    } else if (node.type === "text" && !node.value.trim()) {
      continue;
    } else {
      return false;
    }
  }
  return hasImage;
}

function MarkdownImage({
  src,
  alt,
  href,
  width,
  height,
  compact,
  onImageClick,
}: {
  src: string;
  alt: string;
  href?: string;
  width?: number;
  height?: number;
  compact?: boolean;
  onImageClick?: (image: { url: string; title?: string | null }) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [detectedBadge, setDetectedBadge] = useState(false);

  if (hidden) return null;

  const isBadge =
    detectedBadge ||
    isLikelyBadgeImageUrl(src) ||
    (height !== undefined && height <= 56) ||
    (width !== undefined && width <= 170);

  const imgEl = (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setHidden(true)}
      onLoad={(e) => {
        const el = e.currentTarget;
        if (
          el.naturalHeight > 0 &&
          el.naturalHeight <= 64 &&
          el.naturalWidth <= 360
        ) {
          setDetectedBadge(true);
        }
      }}
      className={
        isBadge
          ? "inline-block h-6 max-h-7 w-auto rounded-[5px] align-middle"
          : `block max-w-full ${
              compact ? "max-h-[220px]" : "max-h-[340px]"
            } rounded-xl border border-(--border-subtle) bg-(--bg-recessed) object-contain transition-opacity hover:opacity-95`
      }
    />
  );

  if (href) {
    return (
      <button
        type="button"
        onClick={() => void riftApi.openUrl(href)}
        title={alt || href}
        className={`inline-flex items-center align-middle cursor-pointer transition-opacity hover:opacity-85 ${
          isBadge ? "" : "my-1.5"
        }`}
      >
        {imgEl}
      </button>
    );
  }

  if (!isBadge && onImageClick) {
    return (
      <button
        type="button"
        onClick={() => onImageClick({ url: src, title: alt || null })}
        title={alt || undefined}
        className="inline-flex my-1.5 cursor-zoom-in rounded-xl focus-visible:outline-none"
      >
        {imgEl}
      </button>
    );
  }

  return <span className={isBadge ? "inline-flex align-middle" : "block my-1.5"}>{imgEl}</span>;
}

function CollapsibleDetails({
  summary,
  blocks,
  compact,
  onImageClick,
}: {
  summary: InlineNode[];
  blocks: BlockNode[];
  compact?: boolean;
  onImageClick?: (image: { url: string; title?: string | null }) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="my-2.5 rounded-xl bg-ink/[0.025] border border-(--border-subtle) overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center gap-2 text-left text-[12.5px] font-medium text-(color:--text-primary) hover:bg-ink/[0.03] transition-colors cursor-pointer"
      >
        <ChevronRight
          className={`w-3.5 h-3.5 text-(color:--text-muted) shrink-0 transition-transform duration-150 ${
            open ? "rotate-90" : ""
          }`}
        />
        <span className="min-w-0 flex-1">
          {renderInlineNodes(summary, compact, onImageClick)}
        </span>
      </button>
      {open && (
        <div className="px-3.5 pb-3 pt-1.5 border-t border-(--border-subtle) space-y-2">
          {renderBlockNodes(blocks, compact, onImageClick)}
        </div>
      )}
    </div>
  );
}

function renderInlineNodes(
  nodes: InlineNode[],
  compact?: boolean,
  onImageClick?: (image: { url: string; title?: string | null }) => void
): ReactNode {
  return nodes.map((node, idx) => {
    switch (node.type) {
      case "text":
        return <Fragment key={idx}>{node.value}</Fragment>;
      case "br":
        return <br key={idx} />;
      case "code":
        return (
          <code
            key={idx}
            className="px-1.5 py-0.5 rounded-[5px] bg-ink/[0.07] border border-(--border-subtle) font-mono text-[0.88em] text-(color:--text-primary)"
          >
            {node.value}
          </code>
        );
      case "strong":
        return (
          <strong key={idx} className="font-semibold text-(color:--text-primary)">
            {renderInlineNodes(node.children, compact, onImageClick)}
          </strong>
        );
      case "em":
        return (
          <em key={idx} className="italic text-(color:--text-primary)/85">
            {renderInlineNodes(node.children, compact, onImageClick)}
          </em>
        );
      case "del":
        return (
          <del key={idx} className="line-through text-(color:--text-muted)/70">
            {renderInlineNodes(node.children, compact, onImageClick)}
          </del>
        );
      case "link":
        return (
          <button
            key={idx}
            type="button"
            onClick={() => void riftApi.openUrl(node.href)}
            title={node.href}
            className="inline-flex items-baseline gap-0.5 text-link hover:text-link-hover underline decoration-link/35 hover:decoration-link-hover/70 underline-offset-2 transition-colors cursor-pointer text-left"
          >
            <span>{renderInlineNodes(node.children, compact, onImageClick)}</span>
            <ExternalLink className="w-2.5 h-2.5 inline shrink-0 opacity-65 self-center" />
          </button>
        );
      case "image":
        return (
          <MarkdownImage
            key={idx}
            src={node.src}
            alt={node.alt}
            href={node.href}
            width={node.width}
            height={node.height}
            compact={compact}
            onImageClick={onImageClick}
          />
        );
    }
  });
}

function renderBlockNodes(
  blocks: BlockNode[],
  compact?: boolean,
  onImageClick?: (image: { url: string; title?: string | null }) => void
): ReactNode {
  return blocks.map((block, idx) => {
    switch (block.type) {
      case "heading": {
        const cls =
          block.level === 1
            ? compact
              ? "text-[14px] font-semibold text-(color:--text-primary) mt-3 first:mt-0 pb-1 border-b border-(--border-subtle)"
              : "text-[16px] font-semibold text-(color:--text-primary) tracking-tight mt-5 first:mt-0 pb-1.5 border-b border-(--border-subtle)"
            : block.level === 2
              ? compact
                ? "text-[13px] font-semibold text-(color:--text-primary) mt-3 first:mt-0"
                : "text-[14.5px] font-semibold text-(color:--text-primary) tracking-tight mt-4 first:mt-0"
              : "text-[13px] font-semibold text-(color:--text-primary)/90 mt-3 first:mt-0";
        return (
          <h3 key={idx} className={cls}>
            {renderInlineNodes(block.children, compact, onImageClick)}
          </h3>
        );
      }

      case "paragraph": {
        if (isMediaOnlyParagraph(block.children)) {
          return (
            <div
              key={idx}
              className="flex flex-wrap items-center gap-2 my-2"
            >
              {renderInlineNodes(block.children, compact, onImageClick)}
            </div>
          );
        }
        return (
          <p
            key={idx}
            className={`${
              compact ? "text-[12px] leading-[1.6]" : "text-[12.5px] leading-[1.7]"
            } text-(color:--text-secondary) whitespace-pre-line break-words`}
          >
            {renderInlineNodes(block.children, compact, onImageClick)}
          </p>
        );
      }

      case "code":
        return (
          <pre
            key={idx}
            className="my-2.5 p-3 rounded-xl bg-(--bg-recessed) border border-(--border-subtle) overflow-x-auto text-[11.5px] leading-relaxed font-mono text-(color:--text-primary)/85 select-text"
          >
            <code>{block.value}</code>
          </pre>
        );

      case "hr":
        return <hr key={idx} className="my-3.5 border-0 border-t border-(--border-subtle)" />;

      case "blockquote":
        return (
          <blockquote
            key={idx}
            className="my-2.5 pl-3.5 pr-3 py-2 rounded-r-xl border-l-2 border-(--border-strong) bg-ink/[0.025] space-y-1.5 text-(color:--text-secondary)"
          >
            {renderBlockNodes(block.blocks, compact, onImageClick)}
          </blockquote>
        );

      case "list": {
        const Tag = block.ordered ? "ol" : "ul";
        return (
          <Tag
            key={idx}
            className={`my-2 pl-5 space-y-1 ${
              block.ordered ? "list-decimal" : "list-disc"
            } marker:text-(color:--text-muted)/65`}
          >
            {block.items.map((itemBlocks, itemIdx) => (
              <li
                key={itemIdx}
                className="text-[12.5px] leading-[1.65] text-(color:--text-secondary) pl-0.5 space-y-1"
              >
                {renderBlockNodes(itemBlocks, compact, onImageClick)}
              </li>
            ))}
          </Tag>
        );
      }

      case "table":
        return (
          <div
            key={idx}
            className="my-3 rounded-xl border border-(--border-subtle) overflow-x-auto bg-(--bg-recessed)"
          >
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-(--border-subtle) bg-ink/[0.03]">
                  {block.headers.map((cell, ci) => (
                    <th
                      key={ci}
                      className="px-3 py-2 font-medium text-(color:--text-primary) whitespace-nowrap"
                    >
                      {renderInlineNodes(cell, compact, onImageClick)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-subtle)">
                {block.rows.map((row, ri) => (
                  <tr key={ri} className="hover:bg-ink/[0.025]">
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-3 py-1.5 text-(color:--text-secondary)">
                        {renderInlineNodes(cell, compact, onImageClick)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case "details":
        return (
          <CollapsibleDetails
            key={idx}
            summary={block.summary}
            blocks={block.blocks}
            compact={compact}
            onImageClick={onImageClick}
          />
        );

      case "center":
        return (
          <div
            key={idx}
            className="my-2.5 flex flex-col items-center text-center space-y-2 [&>div]:justify-center"
          >
            {renderBlockNodes(block.blocks, compact, onImageClick)}
          </div>
        );
    }
  });
}

export function MarkdownBody({
  markdown,
  compact = false,
  onImageClick,
}: MarkdownBodyProps) {
  const blocks = useMemo(() => {
    const normalized = preprocessMarkdown(markdown || "");
    return parseBlocks(normalized.split("\n"));
  }, [markdown]);

  if (blocks.length === 0) return null;

  return (
    <div className={`select-text ${compact ? "space-y-2" : "space-y-2.5"}`}>
      {renderBlockNodes(blocks, compact, onImageClick)}
    </div>
  );
}
