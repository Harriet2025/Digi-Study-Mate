import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/** Lets search engines read the public pages and keeps students' own pages out of results. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/library",
        "/upload",
        "/study/",
        "/practice/",
        "/flashcards",
        "/progress",
        "/projects/",
        "/exams/",
        "/rooms/",
        "/battle/",
        "/drill",
        "/plan",
        "/premium",
        "/forgot-password",
        "/reset-password",
        "/offline",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
