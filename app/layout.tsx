import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import SmoothScroll from "@/components/motion/SmoothScroll";
import RegisterServiceWorker from "@/components/pwa/RegisterServiceWorker";
import SiteFooter from "@/components/site/SiteFooter";
import SiteHeader from "@/components/site/SiteHeader";
import UpgradeDialog from "@/components/billing/UpgradeDialog";
import PremiumEndingBanner from "@/components/billing/PremiumEndingBanner";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Study Mate: turn your lecture notes into lessons, audio and quizzes",
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "Study Mate",
    "Study Mate app",
    "AI study app",
    "lecture notes to audio",
    "lecture slides summary",
    "flashcards",
    "past questions",
    "mock exams",
    "university students Ghana",
  ],
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    url: "/",
    title: "Study Mate: turn your lecture notes into lessons, audio and quizzes",
    description: SITE_DESCRIPTION,
    locale: "en_GH",
  },
  twitter: { card: "summary_large_image", title: "Study Mate", description: SITE_DESCRIPTION },
  // Paste the code Google Search Console gives you into NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION on Vercel.
  verification: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION } : undefined,
  appleWebApp: { capable: true, title: "Study Mate", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#1e3a5f",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${inter.variable}`}>
      <body className="flex min-h-screen flex-col bg-page font-sans text-ink antialiased">
        <SiteHeader />
        <PremiumEndingBanner />
        <div className="flex-1">{children}</div>
        <SiteFooter />
        <RegisterServiceWorker />
        <UpgradeDialog />
        <SmoothScroll />
      </body>
    </html>
  );
}
