/** What Free and Premium include, for the pricing section and the Premium page. Keep in step with backend/app/billing/plans.py. */

export type Cell = string | boolean;

export const COMPARISON: { feature: string; free: Cell; premium: Cell }[] = [
  { feature: "New lessons each month", free: "3", premium: "Unlimited" },
  { feature: "Voices in your audio lessons", free: "Standard voice", premium: "Natural, human-like voices" },
  { feature: "Watch mode: your lesson as an animated video, with your own slides", free: false, premium: true },
  { feature: "Upload at once", free: "3 files, 10 photos, 60 pages", premium: "30 files, 150 photos, 1,500 pages" },
  { feature: "Flashcards and the daily drill with your streak", free: true, premium: true },
  { feature: "Ask your tutor by typing or by voice", free: true, premium: true },
  { feature: "Teach it back", free: "3 a month", premium: "Unlimited" },
  { feature: "Past questions and practice exams", free: true, premium: true },
  { feature: "Exam countdown planner", free: true, premium: true },
  { feature: "Timed mock exams with written answers marked", free: "1 a month", premium: "Unlimited" },
  { feature: "Join rooms, play quiz battles and split topics with classmates", free: true, premium: true },
  { feature: "Class ranking in your rooms", free: "Top 3 and your place", premium: "The whole class" },
  { feature: "Host quiz battles for your class", free: false, premium: true },
  { feature: "Start a listen-together session for your room", free: "Join one", premium: true },
  { feature: "Talk to your tutor out loud during an audio lesson", free: false, premium: true },
  { feature: "Download lessons to listen offline", free: false, premium: true },
];

/** Premium features being built now, shown as "coming soon". */
export const COMING_SOON = ["Download Watch mode lessons as a video", "Lecture recorder"];
