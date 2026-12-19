import { HttpError, requireUser, requireAdmin, assertCsrf } from "./auth.js";
import { createOrder, getUserOrder, submitUtr, listAdminOrders, approveOrder, rejectOrder, refundOrder, reconcileCsv, dailySummary } from "./payments.js";
import { parseCsv } from "./csv.js";

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
const errorReply = error => reply({ error: error.message || "Internal error" }, error.status || 500);
async function bodyJson(request, maxBytes = 32768) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new HttpError(413, "Request body too large");
  try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "Invalid JSON body"); }
}
async function route(request, env) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (method === "GET" && path === "/api/products") {
    const result = await env.DB.prepare("SELECT id,name,price_paise,type,period_days FROM products WHERE active=1 ORDER BY price_paise").all();
    return reply({ products: result.results || [] });
  }
  if (path.startsWith("/api/")) {
    const user = await requireUser(request, env);
    if (method !== "GET") assertCsrf(request);
    if (method === "POST" && path === "/api/orders") {
      const body = await bodyJson(request);
      return reply(await createOrder(env, user.userId, String(body.productId || ""), request.headers.get("Idempotency-Key") || "", request), 201);
    }
    const orderMatch = path.match(/^\/api\/orders\/([a-f0-9-]{36})(?:\/(submit-utr))?$/i);
    if (orderMatch && method === "GET" && !orderMatch[2]) return reply(await getUserOrder(env, user.userId, orderMatch[1]));
    if (orderMatch && method === "POST" && orderMatch[2]) {
      const body = await bodyJson(request);
      return reply(await submitUtr(env, request, user.userId, orderMatch[1], String(body.utr || "")));
    }
    throw new HttpError(404, "API route not found");
  }
  if (path.startsWith("/admin/api/")) {
    const admin = await requireAdmin(request, env);
    if (method !== "GET") assertCsrf(request);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (method === "GET" && path === "/admin/api/orders") return reply({ orders: await listAdminOrders(env, url.searchParams.get("status") || "SUBMITTED") });
    const match = path.match(/^\/admin\/api\/orders\/([a-f0-9-]{36})\/(approve|reject|refund)$/i);
    if (match && method === "POST") {
      const body = await bodyJson(request);
      if (match[2] === "approve") return reply(await approveOrder(env, match[1], admin.email, ip, body.overrideExpired === true));
      if (match[2] === "reject") return reply(await rejectOrder(env, match[1], admin.email, ip, body.reason));
      return reply(await refundOrder(env, match[1], admin.email, ip, body));
    }
    if (method === "POST" && path === "/admin/api/reconcile") {
      const body = await bodyJson(request, 1024 * 1024);
      const rows = parseCsv(String(body.csv || ""));
      const result = await reconcileCsv(env, rows);
      const now = Math.floor(Date.now()/1000);
      await env.DB.batch([
        env.DB.prepare("INSERT INTO reconciliation_runs(id,total,matched,unmatched,created_at) VALUES(?,?,?,?,?)")
          .bind(crypto.randomUUID(), result.total, result.matched, result.unmatched, now),
        env.DB.prepare("INSERT INTO audit_log(id,event_key,actor,action,entity,entity_id,after_json,ip,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
          .bind(crypto.randomUUID(), "reconcile:" + crypto.randomUUID(), admin.email, "BANK_CSV_RECONCILE", "bank_statement", "manual-upload", JSON.stringify({ total: result.total, matched: result.matched, unmatched: result.unmatched }), ip, now)
      ]);
      return reply(result);
    }
    throw new HttpError(404, "Admin API route not found");
  }
  if (env.ASSETS) return env.ASSETS.fetch(request);
  return new Response("KaamSetu payment service", { status: 200 });
}

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (error) { console.error("KaamSetu request failed:", error?.message || "Internal error"); return errorReply(error); }
  },
  async scheduled(_event, env, ctx) { ctx.waitUntil(dailySummary(env)); }
};
