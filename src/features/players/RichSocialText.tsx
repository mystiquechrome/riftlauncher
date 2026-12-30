import { useEffect, useMemo, useState } from "react";
import { ExternalLink, Globe, Play } from "@/shared/ui/icons";
import { riftApi } from "@/shared/api/rift";
import {
  extractUrlsFromText,
  parseLinkPreview,
  tokenizeSocialText,
  type ParsedLinkPreview,
} from "@/features/players/socialText";
import type { PlayerProfile } from "@/features/players/types";

const modrinthMetaCache = new Map<
  string,
  { title: string; description: string; iconUrl?: string }
>();

function LinkPreviewCard({ preview }: { preview: ParsedLinkPreview }) {
  const [modrinthMeta, setModrinthMeta] = useState<{
    title: string;
    description: string;
    iconUrl?: string;
  } | null>(() =>
    preview.kind === "modrinth"
      ? (modrinthMetaCache.get(preview.slugOrId) ?? null)
      : null
  );

  useEffect(() => {
    if (preview.kind !== "modrinth") return;
    if (modrinthMetaCache.has(preview.slugOrId)) {
      setModrinthMeta(modrinthMetaCache.get(preview.slugOrId)!);
      return;
    }
    let cancelled = false;
    fetch(
      `https://api.modrinth.com/v2/project/${encodeURIComponent(preview.slugOrId)}`
    )
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            title?: string;
            description?: string;
            icon_url?: string | null;
          } | null
        ) => {
          if (cancelled || !data?.title) return;
          const meta = {
            title: data.title,
            description: data.description ?? "",
            iconUrl: data.icon_url ?? undefined,
          };
          modrinthMetaCache.set(preview.slugOrId, meta);
          setModrinthMeta(meta);
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [preview.kind, preview.slugOrId]);

  const title =
    preview.kind === "modrinth" && modrinthMeta?.title
      ? modrinthMeta.title
      : preview.title;
  const subtitle =
    preview.kind === "modrinth" && modrinthMeta?.description
      ? modrinthMeta.description
      : preview.subtitle;

  const badgeLabel =
    preview.kind === "modrinth"
      ? "Modrinth"
      : preview.kind === "youtube"
        ? "YouTube"
        : "GitHub";

  return (
    <a
      href={preview.url}
      data-stop-post-open="true"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void riftApi.openUrl(preview.url);
      }}
      className="mt-2 flex items-center gap-3 rounded-[10px] bg-(--bg-recessed)/75 hover:bg-(--bg-recessed) border border-(--border-subtle) px-2.5 py-2 transition-colors cursor-pointer max-w-full min-w-0 group/link"
    >
      {preview.kind === "youtube" && preview.thumbnailUrl ? (
        <div className="relative w-16 h-11 rounded-[7px] overflow-hidden shrink-0 bg-ink/10">
          <img
            src={preview.thumbnailUrl}
            alt=""
            className="w-full h-full object-cover"
            loading="lazy"
          />
          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
            <Play className="w-4 h-4 text-white drop-shadow" />
          </span>
        </div>
      ) : preview.kind === "modrinth" && modrinthMeta?.iconUrl ? (
        <img
          src={modrinthMeta.iconUrl}
          alt=""
          className="w-10 h-10 rounded-[8px] object-cover shrink-0 bg-ink/10"
          loading="lazy"
        />
      ) : (
        <div className="w-9 h-9 rounded-[8px] bg-ink/[0.06] text-(color:--text-secondary) flex items-center justify-center shrink-0">
          <Globe className="w-4 h-4" />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-(color:--text-muted)">
          <span>{badgeLabel}</span>
          <span>·</span>
          <span className="truncate">{preview.subtitle}</span>
        </div>
        <div className="text-[12.5px] font-semibold text-(color:--text-primary) truncate leading-snug">
          {title}
        </div>
        {preview.kind === "modrinth" && modrinthMeta?.description && (
          <div className="text-[11.5px] text-(color:--text-secondary) truncate leading-snug">
            {subtitle}
          </div>
        )}
      </div>

      <ExternalLink className="w-3.5 h-3.5 text-(color:--text-muted)/60 group-hover/link:text-(color:--text-primary) shrink-0 transition-colors" />
    </a>
  );
}

interface RichSocialTextProps {
  text: string;
  players: PlayerProfile[];
  myUsername?: string;
  onMentionClick?: (playerId: string) => void;
  onTagClick?: (tag: string) => void;
  showLinkPreviews?: boolean;
  className?: string;
}

export function RichSocialText({
  text,
  players,
  myUsername,
  onMentionClick,
  onTagClick,
  showLinkPreviews = false,
  className,
}: RichSocialTextProps) {
  const tokens = useMemo(() => tokenizeSocialText(text), [text]);

  const playersByLowerName = useMemo(() => {
    const map = new Map<string, string>();
    for (const pl of players) {
      map.set(pl.username.toLowerCase(), pl.id);
    }
    if (myUsername) {
      map.set(myUsername.toLowerCase(), "me");
    }
    return map;
  }, [players, myUsername]);

  const previews = useMemo(() => {
    if (!showLinkPreviews) return [];
    const seen = new Set<string>();
    const list: ParsedLinkPreview[] = [];
    for (const url of extractUrlsFromText(text)) {
      const parsed = parseLinkPreview(url);
      if (parsed && !seen.has(parsed.url)) {
        seen.add(parsed.url);
        list.push(parsed);
        if (list.length >= 2) break;
      }
    }
    return list;
  }, [text, showLinkPreviews]);

  return (
    <>
      <span className={className}>
        {tokens.map((tok, idx) => {
          if (tok.kind === "mention") {
            const targetId = playersByLowerName.get(tok.username.toLowerCase());
            if (targetId && onMentionClick) {
              return (
                <button
                  key={idx}
                  type="button"
                  data-stop-post-open="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMentionClick(targetId);
                  }}
                  className="text-accent-text hover:underline font-medium cursor-pointer"
                >
                  {tok.value}
                </button>
              );
            }
            return (
              <span key={idx} className="text-accent-text/90 font-medium">
                {tok.value}
              </span>
            );
          }

          if (tok.kind === "tag") {
            if (onTagClick) {
              return (
                <button
                  key={idx}
                  type="button"
                  data-stop-post-open="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTagClick(tok.tag);
                  }}
                  className="text-accent-text hover:underline font-medium cursor-pointer"
                >
                  {tok.value}
                </button>
              );
            }
            return (
              <span key={idx} className="text-accent-text/90 font-medium">
                {tok.value}
              </span>
            );
          }

          if (tok.kind === "url") {
            const shortUrl =
              tok.value.length > 48
                ? `${tok.value.slice(0, 45)}…`
                : tok.value;
            return (
              <a
                key={idx}
                href={tok.url}
                data-stop-post-open="true"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void riftApi.openUrl(tok.url);
                }}
                className="text-tone-info hover:underline break-all cursor-pointer"
              >
                {shortUrl}
              </a>
            );
          }

          return <span key={idx}>{tok.value}</span>;
        })}
      </span>

      {previews.length > 0 && (
        <div className="flex flex-col">
          {previews.map((p) => (
            <LinkPreviewCard key={p.url} preview={p} />
          ))}
        </div>
      )}
    </>
  );
}
