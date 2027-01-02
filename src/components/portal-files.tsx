import { FileText } from "lucide-react";

/** Files the business chose to show. */
export function PortalFiles({ files }: { files: { id: string; name: string; previewType: string | null }[] }) {
  const photo = (f: { previewType: string | null }) => f.previewType?.startsWith("image/");
  return (
    <>
      <ul className="grid grid-cols-3 gap-2 empty:hidden sm:grid-cols-5">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, behind the session and a short-lived link */}
        {files.filter(photo).map((f) => <li key={f.id}><a href={`/portal/files/${f.id}`} target="_blank" title={f.name}><img src={`/portal/files/${f.id}`} alt={f.name} className="aspect-square w-full rounded-md border border-line object-cover" /></a></li>)}
      </ul>
      <ul className="mt-3 space-y-2 empty:hidden">{files.filter((f) => !photo(f)).map((f) => <li key={f.id} className="flex items-start gap-2"><FileText size={18} className="mt-0.5 shrink-0 text-soft" aria-hidden /><a href={`/portal/files/${f.id}`} target="_blank" className="link min-w-0 break-words">{f.name}</a></li>)}</ul>
    </>
  );
}
