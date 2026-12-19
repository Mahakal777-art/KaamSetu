const encoder = new TextEncoder();
const decoder = new TextDecoder();

function decodeB64Url(value) {
  const normal = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normal + "=".repeat((4 - normal.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
function parseJwt(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("invalid token");
  return { header: JSON.parse(decoder.decode(decodeB64Url(parts[0]))), payload: JSON.parse(decoder.decode(decodeB64Url(parts[1]))), signature: decodeB64Url(parts[2]), signingInput: parts[0] + "." + parts[1] };
}
function cookieValue(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

export async function requireUser(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : cookieValue(request, "__Host-ks_session");
  if (!token || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new HttpError(401, "Authentication required");
  let jwt;
  try { jwt = parseJwt(token); } catch { throw new HttpError(401, "Invalid session token"); }
  if (jwt.header.alg !== "HS256") throw new HttpError(401, "Unsupported session token");
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, jwt.signature, encoder.encode(jwt.signingInput));
  if (!valid || !jwt.payload.sub || !Number.isFinite(jwt.payload.exp) || jwt.payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(401, "Invalid or expired session");
  }
  return { userId: String(jwt.payload.sub), email: String(jwt.payload.email || "") };
}

let cachedAccessKeys;
let cachedAccessAt = 0;
export async function requireAdmin(request, env) {
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  const team = String(env.CF_ACCESS_TEAM_DOMAIN || "").replace(/\/$/, "");
  const audience = String(env.CF_ACCESS_AUD || "");
  const allowed = String(env.ADMIN_ALLOWED_EMAILS || "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  if (!assertion || !team.startsWith("https://") || !audience || !allowed.length) {
    throw new HttpError(503, "Cloudflare Access admin allowlist is not fully configured");
  }
  let jwt;
  try { jwt = parseJwt(assertion); } catch { throw new HttpError(403, "Invalid admin assertion"); }
  if (jwt.header.alg !== "RS256" || !jwt.header.kid) throw new HttpError(403, "Invalid admin assertion");
  const now = Date.now();
  if (!cachedAccessKeys || now - cachedAccessAt > 5 * 60 * 1000) {
    const response = await fetch(team + "/cdn-cgi/access/certs");
    if (!response.ok) throw new HttpError(503, "Unable to refresh admin verification keys");
    cachedAccessKeys = await response.json();
    cachedAccessAt = now;
  }
  const jwk = cachedAccessKeys.keys?.find(k => k.kid === jwt.header.kid);
  if (!jwk) throw new HttpError(403, "Unknown admin signing key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, jwt.signature, encoder.encode(jwt.signingInput));
  const claims = jwt.payload;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!valid || claims.iss !== team || !aud.includes(audience) || !Number.isFinite(claims.exp) || claims.exp <= Math.floor(now / 1000) || !claims.email || !allowed.includes(String(claims.email).toLowerCase())) {
    throw new HttpError(403, "Admin access denied");
  }
  return { email: String(claims.email).toLowerCase() };
}

export function assertCsrf(request) {
  const cookie = cookieValue(request, "ks_csrf");
  const header = request.headers.get("X-KaamSetu-CSRF") || "";
  if (!cookie || !header || cookie !== header) throw new HttpError(403, "CSRF validation failed");
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
