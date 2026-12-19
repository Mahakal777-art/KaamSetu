import { formatPaise, parseRupeesToPaise } from "./money.js";
import { suffixCandidates } from "./manual-upi.js";
import { getPaymentProvider } from "./providers/index.js";
import { HttpError } from "./auth.js";

const nowSeconds = () => Math.floor(Date.now() / 1000);
const uid = () => crypto.randomUUID();
const json = value => JSON.stringify(value);

export function assertCanApprove(status, overrideExpired = false) {
  if (status === "APPROVED") return { idempotent: true };
  if (status === "EXPIRED" && !overrideExpired) throw new HttpError(409, "Expired order requires explicit admin override");
  if (status !== "SUBMITTED" && !(status === "EXPIRED" && overrideExpired)) throw new HttpError(409, "Only submitted orders can be approved");
  return { idempotent: false };
}

export async function createOrder(env, userId, productId, idempotencyKey, request) {
  if (!/^[A-Za-z0-9._:-]{12,128}$/.test(idempotencyKey || "")) throw new HttpError(400, "A valid Idempotency-Key header is required");
  if (!env.UPI_VPA || !env.UPI_PAYEE_NAME) throw new HttpError(503, "UPI_VPA and UPI_PAYEE_NAME must be configured before accepting orders");
  const provider = getPaymentProvider(env);
  const db = env.DB, now = nowSeconds();
  await db.prepare("UPDATE orders SET status='EXPIRED', updated_at=? WHERE status IN ('CREATED','SUBMITTED') AND expires_at<=?").bind(now, now).run();
  const existing = await db.prepare("SELECT * FROM orders WHERE user_id=? AND idempotency_key=?").bind(userId, idempotencyKey).first();
  if (existing) return await orderPayload(env, existing);
  await consumeRateLimit(db, "order:" + await digest(userId + ":" + clientIp(request)), 10, 3600, now);
  const product = await db.prepare("SELECT * FROM products WHERE id=? AND active=1").bind(productId).first();
  if (!product) throw new HttpError(404, "Product not found or unavailable");
  if (!Number.isSafeInteger(product.price_paise) || product.price_paise <= 0 || product.price_paise % 100 !== 0) {
    throw new HttpError(500, "Product base price must be a positive whole-rupee amount");
  }
  const seedBytes = crypto.getRandomValues(new Uint8Array(1));
  for (const suffix of suffixCandidates((seedBytes[0] % 99) + 1)) {
    const id = uid();
    const reference = "KS" + Date.now().toString(36).toUpperCase() + crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
    const amountPaise = product.price_paise + suffix;
    const result = await db.prepare(
      "INSERT OR IGNORE INTO orders(id,user_id,product_id,amount_paise,unique_ref,provider,status,expires_at,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,?,?,'CREATED',?,?,?,?)"
    ).bind(id, userId, productId, amountPaise, reference, provider.name, now + 86400, idempotencyKey, now, now).run();
    if ((result.meta?.changes ?? 0) === 1) {
      const created = await db.prepare("SELECT * FROM orders WHERE id=?").bind(id).first();
      return await orderPayload(env, created);
    }
    const replay = await db.prepare("SELECT * FROM orders WHERE user_id=? AND idempotency_key=?").bind(userId, idempotencyKey).first();
    if (replay) return await orderPayload(env, replay);
  }
  throw new HttpError(409, "All 99 paise suffixes for this base price are in use by pending orders. Retry after an order completes or expires.");
}

async function orderPayload(env, order) {
  const product = await env.DB.prepare("SELECT name FROM products WHERE id=?").bind(order.product_id).first();
  const payment = await env.DB.prepare("SELECT utr FROM payments WHERE order_id=?").bind(order.id).first();
  const provider = getPaymentProvider(env);
  const result = order.status === "CREATED"
    ? await provider.createOrder({
        orderId: order.id, userId: order.user_id, productId: order.product_id,
        amountPaise: order.amount_paise, reference: order.unique_ref
      }, env)
    : null;
  return {
    id: order.id, productId: order.product_id, productName: product?.name || "",
    amountPaise: order.amount_paise, amount: formatPaise(order.amount_paise),
    uniqueRef: order.unique_ref, status: order.status, expiresAt: order.expires_at,
    utr: payment?.utr || null, payInstructions: result?.payInstructions || null
  };
}

export async function getUserOrder(env, userId, orderId) {
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id=? AND user_id=?").bind(orderId, userId).first();
  if (!order) throw new HttpError(404, "Order not found");
  return await orderPayload(env, order);
}

export async function submitUtr(env, request, userId, orderId, utr) {
  if (!/^\d{12}$/.test(utr || "")) throw new HttpError(400, "UTR must contain exactly 12 digits");
  const db = env.DB, now = nowSeconds();
  await consumeRateLimit(db, "utr:" + await digest(userId + ":" + clientIp(request)), 5, 3600, now);
  await db.prepare("UPDATE orders SET status='EXPIRED', updated_at=? WHERE id=? AND user_id=? AND status='CREATED' AND expires_at<=?")
    .bind(now, orderId, userId, now).run();
  const existingForOrder = await db.prepare("SELECT utr FROM payments WHERE order_id=?").bind(orderId).first();
  const order = await db.prepare("SELECT status FROM orders WHERE id=? AND user_id=?").bind(orderId, userId).first();
  if (!order) throw new HttpError(404, "Order not found");
  if (existingForOrder) {
    if (existingForOrder.utr === utr && order.status === "SUBMITTED") return { status: "SUBMITTED", message: "This UTR was already submitted for this order." };
    throw new HttpError(409, "A UTR has already been submitted for this order");
  }
  if (order.status !== "CREATED") throw new HttpError(409, "This order is not open for UTR submission");
  try {
    const insert = await db.prepare(
      "INSERT OR IGNORE INTO payments(id,order_id,utr) SELECT ?,id,? FROM orders WHERE id=? AND user_id=? AND status='CREATED' AND expires_at>?"
    ).bind(uid(), utr, orderId, userId, now).run();
    if ((insert.meta?.changes ?? 0) !== 1) {
      const duplicate = await db.prepare("SELECT order_id FROM payments WHERE utr=?").bind(utr).first();
      if (duplicate) throw new HttpError(409, "This UTR has already been submitted");
      throw new HttpError(409, "Order expired or already changed; refresh the order");
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const duplicate = await db.prepare("SELECT order_id FROM payments WHERE utr=?").bind(utr).first();
    if (duplicate) throw new HttpError(409, "This UTR has already been submitted");
    throw new HttpError(409, "Order expired or changed while submitting UTR");
  }
  const submitted = await db.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first();
  if (submitted?.status !== "SUBMITTED") throw new HttpError(409, "UTR could not be attached to an open order");
  await notifyAdmin(env, [
    "KaamSetu UPI payment submitted", "Order: " + submitted.id,
    "User: " + submitted.user_id, "Amount: ₹" + formatPaise(submitted.amount_paise),
    "UTR: " + utr, "Review: " + String(env.PUBLIC_BASE_URL || "").replace(/\/$/, "") + "/admin.html?order=" + encodeURIComponent(orderId)
  ].join("\n"));
  return { status: "SUBMITTED", message: "UTR submitted. Service activates only after manual bank-credit verification." };
}

async function consumeRateLimit(db, key, limit, windowSeconds, now) {
  const result = await db.prepare(
    "INSERT INTO rate_limits(key,count,reset_at) VALUES(?,1,?) " +
    "ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END, reset_at=CASE WHEN reset_at<=? THEN ? ELSE reset_at END RETURNING count"
  ).bind(key, now + windowSeconds, now, now, now + windowSeconds).first();
  if ((result?.count ?? limit + 1) > limit) throw new HttpError(429, "Too many attempts. Try again later.");
}
function clientIp(request) { return request?.headers?.get("CF-Connecting-IP") || "unknown"; }
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
async function notifyAdmin(env, message) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.warn("Telegram notification skipped: Telegram credentials are not configured");
    return;
  }
  try {
    const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true })
    });
    if (!response.ok) console.warn("Telegram notification failed with HTTP", response.status);
  } catch (error) { console.warn("Telegram notification failed:", error?.message || "network error"); }
}

export async function listAdminOrders(env, status = "SUBMITTED") {
  const now = nowSeconds();
  await env.DB.prepare("UPDATE orders SET status='EXPIRED',updated_at=? WHERE status IN ('CREATED','SUBMITTED') AND expires_at<=?").bind(now, now).run();
  const allowed = new Set(["CREATED", "SUBMITTED", "APPROVED", "REJECTED", "EXPIRED", "REFUNDED"]);
  if (!allowed.has(status)) throw new HttpError(400, "Invalid order status");
  const result = await env.DB.prepare(
    "SELECT o.id,o.user_id,o.product_id,p.name AS product_name,o.amount_paise,o.unique_ref,o.status,o.expires_at,o.created_at,o.updated_at,pm.utr " +
    "FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN payments pm ON pm.order_id=o.id WHERE o.status=? ORDER BY o.created_at DESC LIMIT 200"
  ).bind(status).all();
  return result.results || [];
}

export async function approveOrder(env, orderId, adminEmail, ip, overrideExpired = false) {
  const db = env.DB, now = nowSeconds();
  const order = await db.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first();
  if (!order) throw new HttpError(404, "Order not found");
  const approval = assertCanApprove(order.status, overrideExpired);
  if (approval.idempotent) {
    await createInvoice(env, order);
    return { status: "APPROVED", idempotent: true };
  }
  const payment = await db.prepare("SELECT utr FROM payments WHERE order_id=?").bind(orderId).first();
  if (!payment) throw new HttpError(409, "No UTR exists for this order");
  await db.batch([
    db.prepare("UPDATE orders SET status='APPROVED',updated_at=? WHERE id=? AND status IN ('SUBMITTED','EXPIRED') AND (?=1 OR status<>'EXPIRED')")
      .bind(now, orderId, overrideExpired ? 1 : 0),
    db.prepare("INSERT OR IGNORE INTO entitlements(id,user_id,product_id,starts_at,ends_at,order_id,status,created_at) " +
      "SELECT ?,user_id,product_id,?,CASE WHEN p.period_days>0 THEN ? + p.period_days*86400 ELSE NULL END,id,'ACTIVE',? " +
      "FROM orders o JOIN products p ON p.id=o.product_id WHERE o.id=? AND o.status='APPROVED' AND NOT EXISTS(SELECT 1 FROM entitlements e WHERE e.order_id=o.id)")
      .bind(uid(), now, now, now, orderId),
    db.prepare("UPDATE payments SET verified_by=?,verified_at=? WHERE order_id=? AND verified_at IS NULL").bind(adminEmail, now, orderId),
    db.prepare("INSERT OR IGNORE INTO audit_log(id,event_key,actor,action,entity,entity_id,after_json,ip,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(uid(), "approve:" + orderId, adminEmail, "APPROVE", "order", orderId, json({ status: "APPROVED", overrideExpired }), ip, now),
    db.prepare("INSERT OR IGNORE INTO notifications(id,user_id,kind,message,entity_id,created_at) VALUES(?,?,?,?,?,?)")
      .bind(uid(), order.user_id, "PAYMENT_APPROVED", "Your KaamSetu payment has been verified and the service is active.", orderId, now)
  ]);
  const after = await db.prepare("SELECT status FROM orders WHERE id=?").bind(orderId).first();
  if (after?.status !== "APPROVED") throw new HttpError(409, "Order approval did not complete");
  await createInvoice(env, order);
  return { status: "APPROVED", idempotent: false };
}

async function createInvoice(env, order) {
  const existing = await env.DB.prepare("SELECT number FROM invoices WHERE order_id=?").bind(order.id).first();
  if (existing) return existing.number;
  const year = new Date(Date.now() + 19800 * 1000).getUTCFullYear();
  const counter = await env.DB.prepare(
    "INSERT INTO invoice_counters(year,last_number) VALUES(?,1) ON CONFLICT(year) DO UPDATE SET last_number=last_number+1 RETURNING last_number"
  ).bind(year).first();
  if (!counter?.last_number) throw new HttpError(500, "Invoice number allocation failed");
  const number = "KS-" + year + "-" + String(counter.last_number).padStart(5, "0");
  await env.DB.prepare("INSERT OR IGNORE INTO invoices(id,order_id,number,customer_name,amount_paise,gst_paise,created_at) VALUES(?,?,?,?,?,0,?)")
    .bind(uid(), order.id, number, "Customer name pending", order.amount_paise, nowSeconds()).run();
  return number;
}

export async function rejectOrder(env, orderId, adminEmail, ip, reason) {
  if (!String(reason || "").trim()) throw new HttpError(400, "A rejection reason is required");
  const now = nowSeconds(), cleanReason = String(reason).trim().slice(0, 500);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first();
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status === "REJECTED") return { status: "REJECTED", idempotent: true };
  if (order.status !== "SUBMITTED") throw new HttpError(409, "Only submitted orders can be rejected");
  await env.DB.batch([
    env.DB.prepare("UPDATE orders SET status='REJECTED',updated_at=? WHERE id=? AND status='SUBMITTED'").bind(now, orderId),
    env.DB.prepare("INSERT OR IGNORE INTO audit_log(id,event_key,actor,action,entity,entity_id,after_json,ip,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(uid(), "reject:" + orderId, adminEmail, "REJECT", "order", orderId, json({ reason: cleanReason }), ip, now),
    env.DB.prepare("INSERT OR IGNORE INTO notifications(id,user_id,kind,message,entity_id,created_at) VALUES(?,?,?,?,?,?)")
      .bind(uid(), order.user_id, "PAYMENT_REJECTED", "Your payment could not be verified. Contact KaamSetu support with your order reference.", orderId, now)
  ]);
  return { status: "REJECTED", idempotent: false };
}

export async function refundOrder(env, orderId, adminEmail, ip, body) {
  if (body?.refund_sent !== true) throw new HttpError(400, "Confirm the manual bank refund has already been sent");
  const reason = String(body.reason || "").trim().slice(0, 500);
  if (!reason) throw new HttpError(400, "Refund reason is required");
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(orderId).first();
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status === "REFUNDED") return { status: "REFUNDED", idempotent: true };
  if (order.status !== "APPROVED") throw new HttpError(409, "Only approved orders can be refunded");
  const now = nowSeconds();
  await env.DB.batch([
    env.DB.prepare("UPDATE orders SET status='REFUNDED',updated_at=? WHERE id=? AND status='APPROVED'").bind(now, orderId),
    env.DB.prepare("UPDATE entitlements SET status='REVOKED' WHERE order_id=? AND status='ACTIVE'").bind(orderId),
    env.DB.prepare("INSERT OR IGNORE INTO refunds(id,order_id,amount_paise,reason,status,created_by,created_at) VALUES(?,?,?,?, 'SENT',?,?)")
      .bind(uid(), orderId, order.amount_paise, reason, adminEmail, now),
    env.DB.prepare("INSERT OR IGNORE INTO audit_log(id,event_key,actor,action,entity,entity_id,after_json,ip,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(uid(), "refund:" + orderId, adminEmail, "REFUND_RECORDED", "order", orderId, json({ amountPaise: order.amount_paise, reason }), ip, now)
  ]);
  return { status: "REFUNDED", idempotent: false };
}

export async function reconcileCsv(env, csvRows) {
  const results = [];
  for (const row of csvRows) {
    const utr = row.utr || "";
    let amount;
    try { amount = row.amount_paise ? Number(row.amount_paise) : parseRupeesToPaise(row.amount || ""); }
    catch { results.push({ utr, result: "UNMATCHED", reason: "Invalid amount in bank CSV" }); continue; }
    const payment = await env.DB.prepare(
      "SELECT pm.order_id,pm.utr,o.amount_paise,o.created_at,o.status FROM payments pm JOIN orders o ON o.id=pm.order_id WHERE pm.utr=?"
    ).bind(utr).first();
    const bankDate = Date.parse(row.date || "");
    if (!payment) { results.push({ utr, result: "UNMATCHED", reason: "No submitted order uses this UTR" }); continue; }
    if (payment.amount_paise !== amount) { results.push({ utr, result: "UNMATCHED", reason: "Bank amount does not match the exact order amount" }); continue; }
    if (!Number.isFinite(bankDate) || Math.abs(Math.floor(bankDate / 1000) - payment.created_at) > 7 * 86400) {
      results.push({ utr, result: "UNMATCHED", reason: "Bank date is outside the 7-day matching window" }); continue;
    }
    results.push({ utr, orderId: payment.order_id, result: "MATCHED_PENDING_ADMIN_APPROVAL", status: payment.status });
  }
  return { total: results.length, matched: results.filter(r => r.result.startsWith("MATCHED")).length, unmatched: results.filter(r => r.result === "UNMATCHED").length, results };
}

export async function dailySummary(env) {
  const now = nowSeconds();
  const istStart = Math.floor((now + 19800) / 86400) * 86400 - 19800;
  await env.DB.prepare("UPDATE orders SET status='EXPIRED',updated_at=? WHERE status IN ('CREATED','SUBMITTED') AND expires_at<=?").bind(now, now).run();
  const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE status IN ('CREATED','SUBMITTED')").first();
  const approved = await env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(amount_paise),0) AS revenue FROM orders WHERE status='APPROVED' AND updated_at>=?").bind(istStart).first();
  const reconciliation = await env.DB.prepare("SELECT unmatched FROM reconciliation_runs ORDER BY created_at DESC LIMIT 1").first();
  const message = [
    "KaamSetu daily UPI summary (21:00 IST)",
    "Pending (created + submitted): " + (pending?.n || 0),
    "Approved today: " + (approved?.n || 0),
    "Revenue today: ₹" + formatPaise(approved?.revenue || 0),
    "Last CSV unmatched rows: " + (reconciliation?.unmatched ?? "not reconciled")
  ].join("\n");
  await notifyAdmin(env, message);
}
