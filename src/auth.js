import { verifySessionToken } from "./google-auth.js";
import { isAdminEmail } from "./health.js";
import { HttpError } from "./errors.js";
export { HttpError };

function cookieValue(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  if (!item) return "";
  try { return decodeURIComponent(item.slice(name.length + 1)); }
  catch { return ""; }
}

export async function requireUser(request, env) {
  const sessionSecret = typeof env?.SESSION_SECRET === "string" ? env.SESSION_SECRET : "";
  if (sessionSecret.length < 32) {
    throw new HttpError(503, "Authentication is not configured. Missing: SESSION_SECRET");
  }
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : cookieValue(request, "__Host-ks_session");
  if (!token) {
    throw new HttpError(401, "Authentication required. Sign in with Google.");
  }
  let claims;
  try { claims = await verifySessionToken(token, sessionSecret); }
  catch { throw new HttpError(401, "Session is invalid or expired. Sign in again."); }
  return {
    userId: String(claims.sub),
    email: String(claims.email).toLowerCase(),
    role: isAdminEmail(claims.email, env.ADMIN_EMAILS) ? "admin" : "user"
  };
}

export async function requireAdmin(request, env) {
  if (!String(env.ADMIN_EMAILS || "").trim()) {
    throw new HttpError(503, "Admin access is not configured. Missing: ADMIN_EMAILS");
  }
  const user = await requireUser(request, env);
  if (!isAdminEmail(user.email, env.ADMIN_EMAILS)) throw new HttpError(403, "Administrator access required");
  return user;
}

export function assertCsrf(request) {
  const cookie = cookieValue(request, "ks_csrf");
  const header = request.headers.get("X-KaamSetu-CSRF") || "";
  if (!cookie || !header || cookie !== header) throw new HttpError(403, "CSRF validation failed");
}
