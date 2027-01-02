import path from "node:path";
import { defineConfig } from "vitest/config";

const owner = new URL(process.env.TEST_DATABASE_OWNER_URL ?? "postgres://os_owner:owner-dev@localhost:5432/universal_crm_test");
if (!owner.pathname.endsWith("_test")) throw new Error("The test database is wiped on every run; its name must end in _test.");
const as = (role: string) => Object.assign(new URL(owner), { username: role, password: `${role}-test` }).toString();

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src"), "server-only": path.resolve(import.meta.dirname, "tests/support/empty.ts") } },
  test: {
    globalSetup: ["tests/support/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      DATABASE_OWNER_URL: owner.toString(),
      DATABASE_APP_URL: as("os_app"),
      DATABASE_AUTH_URL: as("os_auth"),
      DATABASE_PLATFORM_URL: as("os_platform"),
      DATABASE_PORTAL_URL: as("os_portal"),
      ROOT_DOMAIN: "crm.test",
      ENCRYPTION_KEYS: `t1:${Buffer.alloc(32, 7).toString("base64")}`,
      RESEND_API_KEY: "",
    },
  },
});
