/** Prints a one-time password reset link, for deployments where account email isn't connected.
 *   npm run user:reset-link -- someone@company.com */
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const { createResetLink } = await import("@/lib/auth/service");
  const { rootUrl } = await import("@/lib/hosts");
  const link = await createResetLink(process.argv[2] ?? "", rootUrl());
  console.log(link ? `Works once, for an hour:\n${link.url}` : "No active account with that email.");
  await (await import("@/db")).closeDb();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
