export type SocialTextToken =
  | { kind: "text"; value: string }
  | { kind: "mention"; value: string; username: string }
  | { kind: "tag"; value: string; tag: string }
  | { kind: "url"; value: string; url: string };

const TOKEN_RE =
  /(https?:\/\/[^\s<>()]+|(?<![\p{L}\p{N}_.@])@[a-zA-Z0-9_]{2,32}|(?<![\p{L}\p{N}_/#])#[\p{L}\p{N}_-]{2,32})/gu;

const TRAILING_PUNCT_RE = /[.,;:!?)\]]+$/;

export function tokenizeSocialText(text: string): SocialTextToken[] {
  if (!text) return [];
  const tokens: SocialTextToken[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(TOKEN_RE)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      tokens.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    let raw = match[0];
    let trailing = "";

    if (raw.startsWith("http://") || raw.startsWith("https://")) {
      const punct = raw.match(TRAILING_PUNCT_RE);
      if (punct) {
        trailing = punct[0];
        raw = raw.slice(0, -trailing.length);
      }
      tokens.push({ kind: "url", value: raw, url: raw });
    } else if (raw.startsWith("@")) {
      tokens.push({ kind: "mention", value: raw, username: raw.slice(1) });
    } else if (raw.startsWith("#")) {
      tokens.push({
        kind: "tag",
        value: raw,
        tag: raw.slice(1).toLowerCase(),
      });
    } else {
      tokens.push({ kind: "text", value: raw });
    }

    if (trailing) {
      tokens.push({ kind: "text", value: trailing });
    }
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

export function extractTagsFromText(text: string): string[] {
  const seen = new Set<string>();
  for (const token of tokenizeSocialText(text)) {
    if (token.kind === "tag") seen.add(token.tag);
  }
  return Array.from(seen).slice(0, 12);
}

export function extractUrlsFromText(text: string): string[] {
  const seen = new Set<string>();
  for (const token of tokenizeSocialText(text)) {
    if (token.kind === "url") seen.add(token.url);
  }
  return Array.from(seen);
}

export interface ParsedLinkPreview {
  kind: "modrinth" | "youtube" | "github";
  url: string;
  host: string;
  title: string;
  subtitle: string;
  slugOrId: string;
  thumbnailUrl?: string;
}

export function parseLinkPreview(rawUrl: string): ParsedLinkPreview | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);

  // Modrinth projects: modrinth.com/{mod|modpack|resourcepack|shader|datapack|plugin}/{slug}
  if (host === "modrinth.com" && parts.length >= 2) {
    const projectType = parts[0];
    if (
      ["mod", "modpack", "resourcepack", "shader", "datapack", "plugin"].includes(
        projectType
      )
    ) {
      const slug = parts[1];
      return {
        kind: "modrinth",
        url: rawUrl,
        host: "modrinth.com",
        title: slug.replace(/[-_]+/g, " "),
        subtitle: projectType,
        slugOrId: slug,
      };
    }
  }

  // YouTube videos
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    let videoId: string | null = null;
    if (host === "youtu.be" && parts[0]) {
      videoId = parts[0];
    } else if (url.pathname === "/watch") {
      videoId = url.searchParams.get("v");
    } else if (parts[0] === "shorts" && parts[1]) {
      videoId = parts[1];
    }
    if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return {
        kind: "youtube",
        url: rawUrl,
        host: "youtube.com",
        title: "YouTube",
        subtitle: videoId,
        slugOrId: videoId,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    }
  }

  // GitHub repos / issues / PRs / releases
  if (host === "github.com" && parts.length >= 2) {
    const owner = parts[0];
    const repo = parts[1];
    if (
      !["settings", "explore", "topics", "features", "login", "signup"].includes(
        owner.toLowerCase()
      )
    ) {
      let subtitle = "repository";
      if (parts[2] === "releases") subtitle = "release";
      else if (parts[2] === "issues" && parts[3]) subtitle = `issue #${parts[3]}`;
      else if (parts[2] === "pull" && parts[3]) subtitle = `pull #${parts[3]}`;
      return {
        kind: "github",
        url: rawUrl,
        host: "github.com",
        title: `${owner}/${repo}`,
        subtitle,
        slugOrId: `${owner}/${repo}`,
      };
    }
  }

  return null;
}

export function buildPostShareLink(postId: string): string {
  return `rift://post/${encodeURIComponent(postId)}`;
}

export function parseRiftPostLink(raw: string): string | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^rift:\/\/post\/([^/?#\s]+)/i);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

const RU_PLURAL_RULES = new Intl.PluralRules("ru");

/** Formats a mod count with proper Russian pluralization ("1 мод", "2 мода", "14 модов"). */
export function formatModCount(count: number, lang: string): string {
  if (lang === "ru") {
    const form = RU_PLURAL_RULES.select(count);
    return `${count} ${form === "one" ? "мод" : form === "few" ? "мода" : "модов"}`;
  }
  return `${count} ${count === 1 ? "mod" : "mods"}`;
}

export function findMentionQueryBeforeCursor(
  value: string,
  cursor: number
): { start: number; query: string } | null {
  const slice = value.slice(0, cursor);
  const match = slice.match(/(^|[^\p{L}\p{N}_.@])@([a-zA-Z0-9_]{0,24})$/u);
  if (!match) return null;
  const query = match[2];
  const start = cursor - query.length - 1;
  return { start, query };
}
