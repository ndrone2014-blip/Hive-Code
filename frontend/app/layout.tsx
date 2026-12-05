import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Hive Code — AI coding workspace", template: "%s · Hive Code" },
  description:
    "Hive Code is a free, browser-based coding workspace with an AI agent that reads your project, proposes changes you approve, and warns you about broken code as you type. By Drone Hive Studios.",
  applicationName: "Hive Code",
  authors: [{ name: "Drone Hive Studios (ndrone40)" }],
  creator: "Drone Hive Studios",
  icons: { icon: [{ url: "/brand/favicon-64.png", type: "image/png" }], apple: "/brand/apple-touch-icon.png" },
  openGraph: { title: "Hive Code by Drone Hive Studios", description: "The professional AI development platform for websites, bots and games.", siteName: "Hive Code", type: "website", images: [{ url: "/brand/og-banner.jpg", width: 1500, height: 500 }] },
};

export const viewport: Viewport = { themeColor: "#0B0B0A", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-bg text-ink">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-1 focus:text-onaccent">
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
