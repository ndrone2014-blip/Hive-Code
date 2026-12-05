import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Hive Code — AI coding workspace", template: "%s · Hive Code" },
  description:
    "Hive Code is a free, browser-based coding workspace with an AI agent that reads your project, proposes changes you approve, and warns you about broken code as you type. By Drone Hive Studios.",
  applicationName: "Hive Code",
  authors: [{ name: "Drone Hive Studios (ndrone40)" }],
  creator: "Drone Hive Studios",
  icons: { icon: "/logo.svg" },
  openGraph: { title: "Hive Code", description: "The AI coding workspace that catches bugs before you run them.", siteName: "Hive Code", type: "website" },
};

export const viewport: Viewport = { themeColor: "#0B0D12", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-bg text-ink">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-1">
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
