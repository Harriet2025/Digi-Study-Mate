"use client";

import { BadgeCheck, CalendarDays, ClipboardCheck, Users, Layers, Library, ListChecks, type LucideIcon, PlayCircle, Presentation, Sparkles, TrendingUp } from "lucide-react";
import { useCurrentUser } from "@/components/auth/useCurrentUser";
import Link from "next/link";
import { usePathname } from "next/navigation";

export const APP_NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/library", label: "Library", icon: Library },
  { href: "/plan", label: "Plan", icon: CalendarDays },
  { href: "/exams", label: "Exams", icon: ClipboardCheck },
  { href: "/projects", label: "Presentations", icon: Presentation },
  { href: "/rooms", label: "Rooms", icon: Users },
  { href: "/flashcards", label: "Flashcards", icon: Layers },
  { href: "/progress", label: "Progress", icon: TrendingUp },
];

/** For visitors who aren't signed in: explain the product instead of linking to locked screens. */
export const SITE_NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/#how-it-works", label: "How it works", icon: ListChecks },
  { href: "/#features", label: "Features", icon: Sparkles },
  { href: "/#pricing", label: "Pricing", icon: BadgeCheck },
  { href: "/listen/demo", label: "Demo", icon: PlayCircle },
];

/** The app menu for anyone with a session (including free-trial guests); the site menu otherwise. */
export function useNavItems() {
  const user = useCurrentUser();
  return { user, items: user === undefined ? [] : user && !user.isGuest ? APP_NAV : SITE_NAV };
}

export function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function NavLinks() {
  const pathname = usePathname();
  const { items } = useNavItems();
  return (
    <nav aria-label="Main" className="hidden items-center gap-1 text-sm font-medium lg:flex">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        // The app has many sections: icons only, so the logo never gets squeezed. The name shows on hover or focus.
        const iconOnly = items.length > 5;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`group relative inline-flex items-center gap-1.5 rounded-full py-2 transition ${iconOnly ? "px-2.5" : "px-3"} ${
              active ? "bg-muted text-ink" : "text-subtle hover:text-ink"
            }`}
          >
            <item.icon className={iconOnly ? "size-[18px]" : "size-4"} aria-hidden="true" />
            <span className={iconOnly ? "sr-only" : ""}>{item.label}</span>
            {iconOnly && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-full left-1/2 z-50 mt-2 -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs font-medium whitespace-nowrap text-canvas opacity-0 shadow-sm transition-opacity delay-150 group-hover:opacity-100 group-focus-visible:opacity-100"
              >
                {item.label}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
