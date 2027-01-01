import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-2xl font-semibold">There&apos;s nothing at this address</h1>
      <p className="mt-2 text-soft">The link may be wrong, or your role may not include this page.</p>
      <p className="mt-6"><Link className="link" href="/">Go to your workspace</Link></p>
    </main>
  );
}
