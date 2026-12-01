import type { ModLoader } from "@/shared/types";

interface LoaderIconProps {
  loader: ModLoader;
  className?: string;
}

export function LoaderIcon({ loader, className = "w-5 h-5" }: LoaderIconProps) {
  switch (loader) {
    case "neoforge":
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 17l3-9 5 4 5-4 3 9" />
          <path d="M7 17h10" />
          <circle cx="9.5" cy="13.5" r="0.8" fill="currentColor" />
          <circle cx="14.5" cy="13.5" r="0.8" fill="currentColor" />
        </svg>
      );
    case "fabric":
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 17.5V6.5a2 2 0 0 1 2-2h10v13H7a2 2 0 0 0-2 2Z" />
          <path d="M5 17.5a2 2 0 0 1 2-2h10" />
          <path d="M9 8.5h5" />
          <path d="M9 12h3.5" />
        </svg>
      );
    case "forge":
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 8h16v3c0 2-2 3-4 3h-1v4h3v2H6v-2h3v-4H8c-2 0-4-1-4-3V8Z" />
        </svg>
      );
    case "quilt":
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="4" width="7" height="7" rx="1.5" />
          <rect x="13" y="4" width="7" height="7" rx="1.5" />
          <rect x="4" y="13" width="7" height="7" rx="1.5" />
          <path d="M13 13h7v7h-7z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
          <path d="M12 12l8-4.5" />
          <path d="M12 12v9" />
          <path d="M12 12L4 7.5" />
        </svg>
      );
  }
}
