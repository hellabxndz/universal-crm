import postgres from "postgres";
import type { TestProject } from "vitest/node";
import { migrate } from "../../src/db/migrate";

/** Rebuilds the test database from the real migrations, so tests run against what ships. */
export default async function setup(project: TestProject) {
  const env = project.config.env as Record<string, string>;
  const sql = postgres(env.DATABASE_OWNER_URL!, { max: 1, onnotice: () => {} });
  await sql.unsafe("drop schema if exists app cascade; drop schema public cascade; create schema public;");
  await sql.end();
  await migrate(env, () => {});
}
