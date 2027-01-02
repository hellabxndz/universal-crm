import { when } from "./shell";

type Message = { id: string; body: string; fromCustomer: boolean; at: Date; who?: string | null };
/** A conversation, oldest first, with the reader's own side on the right. */
export const Messages = ({ items, side, them, timeZone }: { items: Message[]; side: "business" | "customer"; them: string; timeZone: string }) => (
  <ol className="space-y-4" aria-label="Messages">
    {items.map((x) => {
      const own = x.fromCustomer === (side === "customer");
      return (
        <li key={x.id} className={`max-w-[85%] ${own ? "ml-auto" : ""}`}>
          <p className={`rounded-lg px-4 py-2.5 break-words whitespace-pre-wrap ${own ? "bg-brand text-on-brand" : "bg-wash"}`}>{x.body}</p>
          <p className={`mt-1 text-sm text-soft ${own ? "text-right" : ""}`}>{own ? (side === "customer" ? "You" : (x.who ?? "Former member")) : (x.who ?? them)}, {when(x.at, timeZone)}</p>
        </li>
      );
    })}
  </ol>
);
