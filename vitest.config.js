import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(path.join(root, "migrations"));
      return {
        wrangler: { configPath: path.join(root, "wrangler.toml") },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            UPI_VPA: "ci-payee@upi",
            UPI_PAYEE_NAME: "CI Payee",
            SESSION_SECRET: "ci-only-session-secret-32-characters-minimum",
            GOOGLE_CLIENT_ID: "ci-google-client-id",
            GOOGLE_CLIENT_SECRET: "ci-google-client-secret",
            GOOGLE_REDIRECT_URI: "https://ci.example.invalid/auth/google/callback",
            ADMIN_EMAILS: "admin@example.invalid"
          }
        }
      };
    })
  ],
  test: {
    include: ["tests/worker/**/*.integration.test.js"],
    setupFiles: ["./tests/worker/setup.js"],
    testTimeout: 30000,
    hookTimeout: 30000
  }
});
