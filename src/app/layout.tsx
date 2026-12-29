import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tinta · pemutar musik dengan latar cat cair",
  description: "Putar YouTube Music dengan lirik kata demi kata di atas cat cair yang mengikuti warna sampul.",
  applicationName: "Tinta",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Tinta", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#000000", width: "device-width", initialScale: 1, viewportFit: "cover", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" data-theme="dark" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
