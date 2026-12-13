/**
 * The public address of the site, for search engines and link previews.
 * Set NEXT_PUBLIC_SITE_URL on Vercel (e.g. your own domain); otherwise Vercel's production address is used.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")
).replace(/\/+$/, "");

export const SITE_NAME = "Study Mate";
export const SITE_DESCRIPTION =
  "Study Mate turns your lecture slides, PDFs and photos of notes into step-by-step lessons, audio lessons, flashcards, quizzes and mock exams, with an AI tutor and study rooms for your class.";

/** Pages anyone can open; everything else needs an account and is kept out of search results. */
export const PUBLIC_PAGES = ["/", "/signup", "/login", "/listen/demo", "/privacy", "/terms"];
