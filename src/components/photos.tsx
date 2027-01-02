import { FileText } from "lucide-react";
import { removeFile } from "@/app/(workspace)/customers/actions";
import { ConfirmForm } from "./form";

type Item = { id: string; name: string; previewType: string | null };
/** Thumbnails that open the full picture, then everything that isn't a picture as a list. */
export function Files({ files, canDelete }: { files: Item[]; canDelete: (f: Item) => boolean }) {
  const photos = files.filter((f) => f.previewType?.startsWith("image/"));
  const others = files.filter((f) => !f.previewType?.startsWith("image/"));
  const remove = (f: Item) => canDelete(f) && <ConfirmForm link danger action={removeFile.bind(null, f.id)} trigger="Delete" title={`Delete ${f.name}?`} body="The file is erased and can't be brought back." confirm="Delete file" />;
  return (
    <>
      {photos.length > 0 && (
        <ul className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4 print:grid-cols-3">
          {photos.map((f) => (
            <li key={f.id}>
              {/* eslint-disable-next-line @next/next/no-img-element -- private, behind a permission check and a short-lived link */}
              <a href={`/files/${f.id}`} target="_blank" title={f.name}><img src={`/files/${f.id}`} alt={f.name} className="aspect-square w-full rounded-md border border-line object-cover" /></a>
              {remove(f)}
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && <ul className="mb-3 space-y-2">{others.map((f) => <li key={f.id} className="flex items-start gap-2"><FileText size={18} className="mt-0.5 shrink-0 text-soft" aria-hidden /><div className="min-w-0"><a href={`/files/${f.id}`} target="_blank" className="link break-words">{f.name}</a> {remove(f)}</div></li>)}</ul>}
    </>
  );
}
