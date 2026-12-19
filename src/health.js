export const REQUIRED_CONFIGS = Object.freeze([
  "UPI_VPA",
  "UPI_PAYEE_NAME",
  "SESSION_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI",
  "ADMIN_EMAILS"
]);

export function missingConfigNames(env = {}) {
  return REQUIRED_CONFIGS.filter(name => {
    const value = env?.[name];
    return typeof value !== "string" || value.trim().length === 0;
  });
}

export function isAdminEmail(email, adminEmails) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized || !String(adminEmails || "").trim()) return false;
  const allowed = new Set(
    String(adminEmails).split(",").map(value => value.trim().toLowerCase()).filter(Boolean)
  );
  return allowed.has(normalized);
}

export function reservationUntil(expiresAt) {
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new TypeError("expiresAt must be a positive Unix timestamp in seconds");
  }
  return expiresAt + 48 * 60 * 60;
}

export function isReservationActive(nowSeconds, reservedUntil) {
  return Number.isSafeInteger(nowSeconds) &&
    Number.isSafeInteger(reservedUntil) &&
    reservedUntil > nowSeconds;
}

export async function migrationsApplied(db) {
  if (!db) return false;
  try {
    const rows = await db.prepare("SELECT name FROM d1_migrations").all();
    const names = new Set((rows.results || []).map(row => String(row.name || "")));
    const hasPayments = [...names].some(name => name === "0001_payments" || name === "0001_payments.sql");
    const hasAuth = [...names].some(name => name === "0002_auth_reservations" || name === "0002_auth_reservations.sql");
    return hasPayments && hasAuth;
  } catch {
    return false;
  }
}

export async function healthPayload(env) {
  const missing = missingConfigNames(env);
  const applied = await migrationsApplied(env?.DB);
  return {
    ok: missing.length === 0 && applied,
    missing,
    migrations_applied: applied,
    provider: "manual-upi"
  };
}

export function missingPaymentConfigNames(env = {}) {
  return ["UPI_VPA", "UPI_PAYEE_NAME", "SESSION_SECRET"].filter(name => {
    const value = env?.[name];
    return typeof value !== "string" || value.trim().length === 0 ||
      (name === "SESSION_SECRET" && value.length < 32);
  });
}
