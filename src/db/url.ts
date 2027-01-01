/** Drops libpq-only options (Neon's copy-paste URLs carry channel_binding) that postgres.js would send to the server as settings. */
export function normalizeDatabaseUrl(url: string) {
  const u = new URL(url);
  for (const k of ["channel_binding", "gssencmode", "krbsrvname", "requiressl", "sslcompression"]) u.searchParams.delete(k);
  return u.toString();
}
