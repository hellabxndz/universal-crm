import { isId } from "@/lib/input";
import { getPortal } from "@/lib/portal/context";
import { portalFile } from "@/lib/portal/customer";

/** Sends the customer to a link that works for two minutes, if the file was shown to them. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const [p, { id }] = [await getPortal(), await params];
  const url = p && isId(id) ? await portalFile({ hash: p.hash, tenantId: p.me.tenantId }, id) : null;
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
