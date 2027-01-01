import type { Metadata, Viewport } from "next";
import "./globals.css";
import { brandStyle, PLATFORM_COLOR, platformName } from "@/lib/brand";
import { getHostTenant } from "@/lib/auth/context";

export async function generateMetadata(): Promise<Metadata> {
  const name = (await getHostTenant().catch(() => null))?.name ?? platformName();
  return { title: { default: name, template: `%s | ${name}` }, robots: { index: false, follow: false } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={brandStyle(PLATFORM_COLOR)}>
      <body>{children}</body>
    </html>
  );
}
