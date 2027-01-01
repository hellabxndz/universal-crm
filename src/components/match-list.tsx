import Link from "next/link";
import type { Match } from "@/lib/customers/duplicates";

// Not a client component itself, so pages can pass it a function to draw each row's button.
export function MatchList({ matches, children }: { matches: Match[]; children?: (m: Match) => React.ReactNode }) {
  return (
    <ul className="divide-y divide-line">
      {matches.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <Link href={`/customers/${m.id}`} target="_blank" className="link">{m.name}</Link> <span className="text-sm text-soft">({m.why})</span>
            <p className="text-sm break-words text-soft">{[m.email, m.phone].filter(Boolean).join(", ")}</p>
          </div>
          {children?.(m)}
        </li>
      ))}
    </ul>
  );
}
