"use client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-2xl font-semibold">This page didn&apos;t load</h1>
      <p className="mt-2 text-soft">The problem has been logged. Nothing you saved was lost.</p>
      {error.digest && <p className="mt-2 text-sm text-soft">Reference: {error.digest}</p>}
      <button className="btn-primary mt-6" onClick={reset}>Try again</button>
    </main>
  );
}
