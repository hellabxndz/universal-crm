import type { Metadata } from "next";
import { ConsoleShell } from "@/components/shell";
import { requirePlatform } from "@/lib/auth/context";

export const metadata: Metadata = { title: "Agency console" };

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return <ConsoleShell person={(await requirePlatform()).session.name}>{children}</ConsoleShell>;
}
