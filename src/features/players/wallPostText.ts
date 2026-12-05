export interface WallPostText {
  text: string;
  formattedHtml?: string | null;
}

export const WALL_POST_TEXT_LAYOUT =
  "whitespace-pre-wrap [overflow-wrap:anywhere] [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-5 [&_ol]:ps-5";

const allowedTags = new Set([
  "b", "strong", "i", "em", "u", "s", "strike", "span",
  "div", "p", "br", "ul", "ol", "li",
]);
const alignments = new Set(["left", "center", "right", "justify"]);
const decorations = new Set(["underline", "line-through"]);

export function sanitizeWallPostHtml(html?: string | null): string | null {
  if (!html) return null;

  // Parse in an inert template and rebuild only the nodes and styles the editor uses.
  const source = document.createElement("template");
  source.innerHTML = html;
  const result = document.createElement("div");

  const append = (node: Node, parent: HTMLElement, depth: number) => {
    if (node.nodeType === Node.TEXT_NODE || depth > 64) {
      parent.append(document.createTextNode(node.textContent ?? ""));
      return;
    }
    if (!(node instanceof HTMLElement) || !allowedTags.has(node.localName)) return;

    const element = document.createElement(node.localName);
    const { textAlign, fontWeight, fontStyle, textDecorationLine } = node.style;
    const alignment = (textAlign || node.getAttribute("align") || "").replace(/^-webkit-/, "");
    if (alignments.has(alignment)) element.style.textAlign = alignment;
    if (/^(normal|bold|[1-9]00)$/.test(fontWeight)) element.style.fontWeight = fontWeight;
    if (fontStyle === "normal" || fontStyle === "italic") element.style.fontStyle = fontStyle;
    const decoration = textDecorationLine.split(/\s+/).filter((value) => decorations.has(value));
    if (decoration.length) element.style.textDecorationLine = decoration.join(" ");

    for (const child of node.childNodes) append(child, element, depth + 1);
    parent.append(element);
  };

  for (const node of source.content.childNodes) append(node, result, 0);
  return result.querySelector("b, strong, i, em, u, s, strike, ul, ol, [style]")
    ? result.innerHTML
    : null;
}
