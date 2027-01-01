/**
 * Creates the first agency administrator (or promotes an existing account) and prints a one-time link
 * to set a password. Runs with the owner connection because no runtime role may grant agency access.
 *   npm run platform:create-admin -- someone@agency.com "Their Name"
 */
import { config } from "dotenv";
import postgres from "postgres";
import { normalizeDatabaseUrl } from "@/db/url";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const [rawEmail, name] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  if (!email?.includes("@") || !name?.trim()) throw new Error('Usage: npm run platform:create-admin -- someone@agency.com "Their Name"');
  const sql = postgres(normalizeDatabaseUrl(process.env.DATABASE_OWNER_URL!), { max: 1 });
  await sql.begin(async (tx) => {
    await tx`insert into users (email, name) values (${email}, ${name.trim()}) on conflict (email) do nothing`;
    await tx`insert into platform_staff (user_id, role) select id, 'admin' from users where email = ${email}
             on conflict (user_id) do update set role = 'admin', disabled_at = null`;
  });
  await sql.end();
  const { createResetLink } = await import("@/lib/auth/service");
  const { rootUrl } = await import("@/lib/hosts");
  const link = await createResetLink(email, rootUrl());
  console.log(`${email} is an agency administrator.\nSet the password within an hour (the link works once):\n${link!.url}`);
  await (await import("@/db")).closeDb();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
