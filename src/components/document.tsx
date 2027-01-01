import { percentText } from "@/lib/billing/math";
import { exact, phoneText } from "@/lib/format";
import { calendarDay } from "./shell";

export const METHOD: Record<string, string> = { cash: "cash", check: "check", card: "card", bank: "bank transfer", other: "other", online: "paid online" };

/** How estimates, invoices and work orders look on screen, on the customer's phone and on paper. */
export function Letterhead({ name, logo, lines, email, phone, title }: { name: string; logo: string | null; lines: string | null; email: string | null; phone: string | null; title: string }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-brand pb-5">
      <div>
        {/* eslint-disable-next-line @next/next/no-img-element -- the workspace's own small logo */}
        {logo && <img src={logo} alt="" className="mb-2 max-h-14 max-w-48 object-contain object-left" />}
        <p className="font-semibold">{name}</p>
        <div className="text-sm whitespace-pre-wrap text-soft">{lines}{lines && "\n"}{[phone && phoneText(phone), email].filter(Boolean).join("\n")}</div>
      </div>
      <p className="text-xl font-semibold">{title}</p>
    </header>
  );
}

export const Signature = ({ path }: { path: string | null }) => path && <svg viewBox="0 0 600 180" className="h-20 w-auto max-w-full" role="img" aria-label="Signature"><path d={path} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export type DocumentBody = {
  title: string; to: string; notes: string | null; currency: string; subtotal: number; discount: number; tax: number; taxName: string | null; taxRate: number; total: number;
  lines: { name: string; description: string | null; quantity: number; unit: string | null; price: number; amount: number }[];
};

export function Document({ d, toLabel, dates, children }: { d: DocumentBody; toLabel: string; dates: [string, string][]; children?: React.ReactNode }) {
  const cash = (c: number) => exact(c, d.currency);
  const quantity = (l: DocumentBody["lines"][number]) => `${l.quantity}${l.unit ? ` ${l.unit}` : ""}`;
  return (
    <>
      <div className="mt-6 flex flex-wrap justify-between gap-6">
        <div><p className="text-sm text-soft">{toLabel}</p><p className="whitespace-pre-wrap">{d.to}</p></div>
        <dl className="text-right">{dates.map(([k, v]) => <div key={k}><dt className="inline text-sm text-soft">{k} </dt><dd className="inline">{calendarDay(v)}</dd></div>)}</dl>
      </div>
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">{d.title}</h1>
      {d.notes && <p className="mt-2 max-w-prose whitespace-pre-wrap">{d.notes}</p>}
      <table className="table mt-6 [&_td]:align-top [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
        <thead><tr><th>Item</th><th className="text-right max-sm:hidden print:table-cell">Quantity</th><th className="text-right max-sm:hidden print:table-cell">Price</th><th className="text-right">Amount</th></tr></thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i} className="break-inside-avoid">
              <td><p className="font-semibold break-words">{l.name}</p>{l.description && <p className="text-sm break-words whitespace-pre-wrap text-soft">{l.description}</p>}<p className="text-sm text-soft sm:hidden print:hidden">{quantity(l)} at {cash(l.price)}</p></td>
              <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden print:table-cell">{quantity(l)}</td>
              <td className="text-right tabular-nums max-sm:hidden print:table-cell">{cash(l.price)}</td>
              <td className="text-right tabular-nums">{cash(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-4 ml-auto max-w-xs space-y-1 break-inside-avoid tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-6">
        {(d.discount > 0 || d.tax > 0) && <div><dt className="text-soft">Subtotal</dt><dd>{cash(d.subtotal)}</dd></div>}
        {d.discount > 0 && <div><dt className="text-soft">Discount</dt><dd>-{cash(d.discount)}</dd></div>}
        {(d.tax > 0 || d.taxName) && <div><dt className="text-soft">{d.taxName} ({percentText(d.taxRate)})</dt><dd>{cash(d.tax)}</dd></div>}
        <div className="border-t border-line pt-2 text-lg font-semibold"><dt>Total</dt><dd>{cash(d.total)}</dd></div>
        {children}
      </dl>
    </>
  );
}

export const Terms = ({ children }: { children: string | null }) => children && <section className="mt-10 border-t border-line pt-4"><h2 className="mb-1 text-sm font-semibold">Terms</h2><p className="text-sm whitespace-pre-wrap text-soft">{children}</p></section>;

type Row = { name: string; description: string | null; quantity: number; unit: string | null; unitPriceCents: number; amountCents: number };
type Saved = { title: string; notes: string | null; currency: string; subtotalCents: number; discountCents: number; taxCents: number; taxName: string | null; taxRate: number; totalCents: number };
/** A saved estimate or invoice in the shape the customer's page uses, so staff see exactly the same thing. */
export const bodyOf = (s: Saved, to: string, lines: Row[]): DocumentBody => ({
  title: s.title, to, notes: s.notes, currency: s.currency, subtotal: s.subtotalCents, discount: s.discountCents, tax: s.taxCents, taxName: s.taxName, taxRate: s.taxRate, total: s.totalCents,
  lines: lines.map((l) => ({ name: l.name, description: l.description, quantity: l.quantity, unit: l.unit, price: l.unitPriceCents, amount: l.amountCents })),
});

/** When the money is due and what is left of each part. */
export const PaymentPlan = ({ rows, currency, today }: { rows: { label: string; dueOn: string; amount: number; open: number }[]; currency: string; today: string }) => (
  <section className="mt-8 break-inside-avoid">
    <h2 className="mb-1 text-sm font-semibold">{rows.length > 1 ? "Payments" : "Due"}</h2>
    <ul className="divide-y divide-line border-y border-line tabular-nums">
      {rows.map((r, i) => (
        <li key={i} className="flex justify-between gap-4 py-2">
          <span>{rows.length > 1 && `${r.label}, `}<span className={r.open && r.dueOn < today ? "font-semibold text-bad" : "text-soft"}>{r.open && r.dueOn < today ? "was due" : "due"} {calendarDay(r.dueOn)}</span></span>
          <span>{r.open === 0 ? "Paid" : r.open < r.amount ? `${exact(r.open, currency)} of ${exact(r.amount, currency)} left` : exact(r.amount, currency)}</span>
        </li>
      ))}
    </ul>
  </section>
);
