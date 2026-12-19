import { describe, it, expect } from "vitest";
import { env, SELF } from "cloudflare:test";

describe("KaamSetu Worker on Miniflare + local D1", () => {
  it("serves a public health response without exposing configuration values", async () => {
    const response = await SELF.fetch("https://kaamsetu.test/api/health");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      ok: true,
      missing: [],
      migrations_applied: true,
      provider: "manual-upi"
    });
    expect(JSON.stringify(body)).not.toContain(env.UPI_VPA);
    expect(JSON.stringify(body)).not.toContain(env.SESSION_SECRET);
  });

  it("has applied the actual repository migrations to local D1", async () => {
    const result = await env.DB.prepare(
      "SELECT name FROM d1_migrations ORDER BY name"
    ).all();
    expect(result.results.map(row => String(row.name).replace(/\.sql$/, ""))).toEqual([
      "0001_payments",
      "0002_auth_reservations"
    ]);
    const hidden = await env.DB.prepare(
      "SELECT id,price_paise,hidden,amount_mode FROM products WHERE id='internal-live-test-rupee'"
    ).first();
    expect(hidden).toEqual({
      id: "internal-live-test-rupee",
      price_paise: 100,
      hidden: 1,
      amount_mode: "fixed"
    });
  });

  it("does not expose hidden products to public product listing", async () => {
    const response = await SELF.fetch("https://kaamsetu.test/api/products");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.products.some(product => product.id === "internal-live-test-rupee")).toBe(false);
  });
});
