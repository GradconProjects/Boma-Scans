import { OwnerBar } from "@/app/components/owner-bar";
import { MarketDirectionStrip } from "@/app/components/market-direction-strip";
import { getOwnerUser } from "@/app/server/owner-auth";
import type { Metadata, Viewport } from "next";
import "./globals.css";

// The owner bar reads the session cookie, so every page renders per request.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Boma Scans",
  description:
    "Real-time Bybit analysis, market scanning, medium-risk trade planning, and live position-management guidance.",
  manifest: "/manifest.webmanifest?v=whale-logo-v2",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Boma Scans",
  },
  icons: {
    icon: "/icons/boma-whale-v2-32.png",
    shortcut: "/icons/boma-whale-v2-32.png",
    apple: "/icons/boma-whale-v2-180.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#080c13",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const owner = await getOwnerUser().catch(() => null);
  return (
    <html lang="en" className="dark">
      <body className="antialiased"><OwnerBar initialSignedIn={!!owner} /><MarketDirectionStrip />{children}</body>
    </html>
  );
}
