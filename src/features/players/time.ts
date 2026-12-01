import type { Language } from "@/shared/types";

export function formatShortRelativeTime(iso: string, lang: Language): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  const ru = lang === "ru";

  if (diffSec < 60) return ru ? "только что" : "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return ru ? `${mins} мин назад` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return ru ? `${hours} ч назад` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return ru ? "вчера" : "yesterday";
  if (days < 7) return ru ? `${days} дн назад` : `${days}d ago`;
  return new Date(ts).toLocaleDateString(ru ? "ru-RU" : "en-US", {
    day: "numeric",
    month: "short",
  });
}

const clockOptions = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
const clockFormat = {
  ru: new Intl.DateTimeFormat("ru-RU", clockOptions),
  en: new Intl.DateTimeFormat("en-US", clockOptions),
};

export function formatClockTime(iso: string, lang: Language): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return clockFormat[lang].format(d);
}

export function formatDayDivider(iso: string, lang: Language): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startTarget = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate()
  ).getTime();
  const diffDays = Math.round((startToday - startTarget) / 86_400_000);
  const ru = lang === "ru";
  if (diffDays <= 0) return ru ? "сегодня" : "today";
  if (diffDays === 1) return ru ? "вчера" : "yesterday";
  return d.toLocaleDateString(ru ? "ru-RU" : "en-US", {
    day: "numeric",
    month: "long",
  });
}

export function formatChatListTime(iso: string, lang: Language): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startTarget = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate()
  ).getTime();
  const diffDays = Math.round((startToday - startTarget) / 86_400_000);
  const ru = lang === "ru";
  if (diffDays <= 0) {
    return d.toLocaleTimeString(ru ? "ru-RU" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  if (diffDays === 1) return ru ? "вчера" : "yesterday";
  if (diffDays < 7) {
    return d.toLocaleDateString(ru ? "ru-RU" : "en-US", {
      weekday: "short",
    });
  }
  return d.toLocaleDateString(ru ? "ru-RU" : "en-US", {
    day: "numeric",
    month: "short",
  });
}
