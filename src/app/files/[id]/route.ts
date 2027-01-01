import { getMember, readerOf, allowed } from "@/lib/auth/context";
import { fileLink } from "@/lib/customers/files";
import { isId } from "@/lib/input";

/** Checks that this person may see the file, then hands the browser a link that lasts two minutes. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await getMember();
  const blocked = !m || !(allowed(m, "customers.view") || allowed(m, "jobs.view")) || (m.settings.requireMfa && !m.session.hasMfa);
  const url = !blocked && isId(id) ? await fileLink(readerOf(m), id) : null;
  if (!url) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
