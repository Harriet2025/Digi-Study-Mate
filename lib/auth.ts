/** Accounts on the client. The session itself is an httpOnly cookie set by the backend. */

export type User = {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  hasPassword: boolean;
  hasGoogle: boolean;
  /** A free trial account made by uploading before signing up. */
  isGuest: boolean;
  isPremium: boolean;
  /** When Premium ends, whether from a paid pass or the free trial (ISO time), or null. */
  premiumUntil: string | null;
  /** Premium right now because of the free days every new account starts with. */
  onTrial: boolean;
};

export const SESSION_COOKIE = "sm_session";

/** Pages inside the proxy's matcher (see proxy.ts) that anyone may open without an account. */
export const PUBLIC_PATHS = ["/listen/demo"];

export async function fetchMe(): Promise<User | null> {
  try {
    const res = await fetch("/api/auth/me", { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { user: User | null }).user;
  } catch {
    return null;
  }
}

/** Only allow returning to pages on this site. */
export function safeNext(next: string | null | undefined, fallback = "/library"): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : fallback;
}

export function loginUrl(next?: string): string {
  return next ? `/login?next=${encodeURIComponent(next)}` : "/login";
}

/** Called when the API says the session has ended: go to the login page, then come back here. */
export function redirectToLogin(): void {
  if (typeof window === "undefined" || window.location.pathname === "/login" || window.location.pathname === "/signup") return;
  window.location.assign(loginUrl(window.location.pathname + window.location.search));
}

/** Sends a guest to sign up, then back to where they were. */
export function redirectToSignup(reason = "trial"): void {
  if (typeof window === "undefined") return;
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/signup?reason=${reason}&next=${encodeURIComponent(next)}`);
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  window.location.assign("/");
}
