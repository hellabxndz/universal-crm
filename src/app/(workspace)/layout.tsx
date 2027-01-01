import { WorkspaceShell } from "@/components/shell";
import { requireMember } from "@/lib/auth/context";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceShell member={await requireMember()}>{children}</WorkspaceShell>;
}
