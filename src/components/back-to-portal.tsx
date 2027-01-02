import Link from "next/link";
import { getPortal } from "@/lib/portal/context";

/** On an estimate or invoice page, for a customer who came from their account with the same business. */
export async function BackToPortal({ tenantId }: { tenantId: string }) {
  const p = await getPortal();
  return p?.me.tenantId === tenantId && <p className="mb-6 print:hidden"><Link href="/portal" className="link">Back to your account</Link></p>;
}
