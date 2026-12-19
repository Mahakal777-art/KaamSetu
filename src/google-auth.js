const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function stringToBase64Url(value) {
  return bytesToBase64Url(encoder.encode(value));
}
function base64UrlToBytes(value) {
  const normal = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normal + "=".repeat((4 - normal.length % 4) % 4);
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}
function decodeJsonPart(value) {
  return JSON.parse(decoder.decode(base64UrlToBytes(value)));
}
function parseJwt(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("Invalid token structure");
  return {
    header: decodeJsonPart(parts[0]),
    payload: decodeJsonPart(parts[1]),
    signature: base64UrlToBytes(parts[2]),
    signingInput: parts[0] + "." + parts[1]
  };
}
function safeCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const item = raw.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  if (!item) return "";
  try { return decodeURIComponent(item.slice(name.length + 1)); }
  catch { return ""; }
}
function randomToken(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}
function setCookie(name, value, maxAge, options = {}) {
  const secure = options.secure === false ? "" : "; Secure";
  const httpOnly = options.httpOnly ? "; HttpOnly" : "";
  const sameSite = options.sameSite || "Lax";
  return name + "=" + encodeURIComponent(value) + "; Path=/; Max-Age=" + maxAge +
    "; SameSite=" + sameSite + secure + httpOnly;
}
function clearCookie(name, options = {}) {
  return setCookie(name, "", 0, options);
}
function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function missingGoogleConfig(env) {
  return ["SESSION_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"]
    .filter(name => typeof env?.[name] !== "string" || !env[name].trim() ||
      (name === "SESSION_SECRET" && env[name].length < 32));
}

export async function createSessionToken(claims, secret, nowSeconds = Math.floor(Date.now() / 1000), ttlSeconds = SESSION_TTL_SECONDS) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
  if (!claims?.sub || !claims?.email) throw new TypeError("Session requires sub and email");
  const header = stringToBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = stringToBase64Url(JSON.stringify({
    iss: "kaamsetu",
    aud: "kaamsetu-web",
    sub: String(claims.sub),
    email: String(claims.email).toLowerCase(),
    role: claims.role === "admin" ? "admin" : "user",
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds
  }));
  const input = header + "." + payload;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return input + "." + bytesToBase64Url(signature);
}

export async function verifySessionToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Invalid session configuration");
  let jwt;
  try { jwt = parseJwt(token); }
  catch { throw new Error("Invalid session token"); }
  if (jwt.header.alg !== "HS256" || jwt.payload.iss !== "kaamsetu" || jwt.payload.aud !== "kaamsetu-web") {
    throw new Error("Invalid session token");
  }
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, jwt.signature, encoder.encode(jwt.signingInput));
  if (!valid || !jwt.payload.sub || !jwt.payload.email) throw new Error("Invalid session token");
  if (!Number.isSafeInteger(jwt.payload.exp) || jwt.payload.exp <= nowSeconds) throw new Error("Session expired");
  if (jwt.payload.iat > nowSeconds + 60) throw new Error("Invalid session issue time");
  return jwt.payload;
}

export async function verifyGoogleIdToken(token, { clientId, nonce, nowSeconds = Math.floor(Date.now() / 1000), jwks }) {
  const jwt = parseJwt(token);
  if (jwt.header.alg !== "RS256" || !jwt.header.kid) throw new Error("Google ID token algorithm is unsupported");
  const keyData = (jwks?.keys || []).find(candidate => candidate.kid === jwt.header.kid && candidate.kty === "RSA");
  if (!keyData) throw new Error("Google ID token signing key was not found");
  const key = await crypto.subtle.importKey(
    "jwk", keyData, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
  );
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, jwt.signature, encoder.encode(jwt.signingInput));
  if (!valid) throw new Error("Google ID token signature is invalid");
  const claims = jwt.payload;
  const issuerOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!issuerOk) throw new Error("Google ID token issuer is invalid");
  if (!audience.includes(clientId)) throw new Error("Google ID token audience is invalid");
  if (claims.nonce !== nonce) throw new Error("Google ID token nonce is invalid");
  if (claims.email_verified !== true) throw new Error("Google account email is not verified");
  if (!claims.sub || !claims.email || !Number.isSafeInteger(claims.exp) || claims.exp <= nowSeconds) {
    throw new Error("Google ID token is expired or incomplete");
  }
  if (Number.isSafeInteger(claims.iat) && claims.iat > nowSeconds + 60) {
    throw new Error("Google ID token issue time is invalid");
  }
  return {
    sub: String(claims.sub),
    email: String(claims.email).trim().toLowerCase(),
    name: typeof claims.name === "string" ? claims.name.slice(0, 160) : ""
  };
}

function callbackRedirectUri(request, env) {
  const configured = new URL(env.GOOGLE_REDIRECT_URI);
  const current = new URL(request.url);
  if (configured.protocol !== "https:" && configured.hostname !== "localhost") {
    throw new Error("GOOGLE_REDIRECT_URI must use HTTPS");
  }
  if (configured.origin !== current.origin || configured.pathname !== "/auth/google/callback" ||
      configured.search || configured.hash) {
    throw new Error("GOOGLE_REDIRECT_URI must match this host's /auth/google/callback endpoint");
  }
  return configured.toString();
}

export async function startGoogleSignIn(request, env) {
  const missing = missingGoogleConfig(env);
  if (missing.length) return jsonError(503, "Google sign-in is not configured. Missing: " + missing.join(", "));
  let redirectUri;
  try { redirectUri = callbackRedirectUri(request, env); }
  catch (error) { return jsonError(503, error.message); }
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const challenge = bytesToBase64Url(await crypto.subtle.digest("SHA-256", encoder.encode(verifier)));
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account"
  }).toString();
  const secure = new URL(request.url).protocol === "https:";
  const response = new Response(null, {
    status: 302,
    headers: { Location: authUrl.toString(), "Cache-Control": "no-store" }
  });
  response.headers.append("Set-Cookie", setCookie("__Host-ks_oauth", stringToBase64Url(JSON.stringify({
    state, nonce, verifier, issuedAt: Math.floor(Date.now() / 1000)
  })), 300, { secure, httpOnly: true, sameSite: "Lax" }));
  return response;
}

export async function finishGoogleSignIn(request, env) {
  const clearOAuthCookie = clearCookie("__Host-ks_oauth", { httpOnly: true, sameSite: "Lax" });
  const missing = missingGoogleConfig(env);
  if (missing.length) return jsonError(503, "Google sign-in is not configured. Missing: " + missing.join(", "));
  const requestUrl = new URL(request.url);
  const oauthCookie = safeCookie(request, "__Host-ks_oauth");
  if (!oauthCookie) return jsonError(400, "Google sign-in session is missing or expired");
  let oauth;
  try { oauth = JSON.parse(decoder.decode(base64UrlToBytes(oauthCookie))); }
  catch { return jsonError(400, "Google sign-in session is invalid"); }
  const state = requestUrl.searchParams.get("state") || "";
  const code = requestUrl.searchParams.get("code") || "";
  if (!state || state !== oauth.state || !Number.isSafeInteger(oauth.issuedAt) ||
      Math.floor(Date.now() / 1000) - oauth.issuedAt > 300) {
    const response = jsonError(400, "Google sign-in state is invalid or expired");
    response.headers.append("Set-Cookie", clearOAuthCookie);
    return response;
  }
  if (requestUrl.searchParams.has("error") || !code) {
    const response = jsonError(400, "Google sign-in was cancelled or denied");
    response.headers.append("Set-Cookie", clearOAuthCookie);
    return response;
  }

  let identity;
  try {
    const redirectUri = callbackRedirectUri(request, env);
    const form = new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: oauth.verifier
    });
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString()
    });
    if (!tokenResponse.ok) throw new Error("Google token exchange failed");
    const tokenBody = await tokenResponse.json();
    if (typeof tokenBody.id_token !== "string") throw new Error("Google did not return an ID token");
    const keyResponse = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!keyResponse.ok) throw new Error("Google signing keys could not be retrieved");
    identity = await verifyGoogleIdToken(tokenBody.id_token, {
      clientId: env.GOOGLE_CLIENT_ID,
      nonce: oauth.nonce,
      nowSeconds: Math.floor(Date.now() / 1000),
      jwks: await keyResponse.json()
    });
  } catch {
    const response = jsonError(502, "Google sign-in could not be verified. Please retry.");
    response.headers.append("Set-Cookie", clearOAuthCookie);
    return response;
  }

  const { isAdminEmail } = await import("./health.js");
  const role = isAdminEmail(identity.email, env.ADMIN_EMAILS) ? "admin" : "user";
  try {
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      "INSERT INTO users(id,google_sub,email,display_name,role,created_at,updated_at,last_login_at) " +
      "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email," +
      "display_name=excluded.display_name,role=excluded.role,updated_at=excluded.updated_at,last_login_at=excluded.last_login_at"
    ).bind(identity.sub, identity.sub, identity.email, identity.name, role, now, now, now).run();
    const token = await createSessionToken({ sub: identity.sub, email: identity.email, role }, env.SESSION_SECRET, now);
    const secure = requestUrl.protocol === "https:";
    const response = new Response(null, { status: 302, headers: { Location: "/", "Cache-Control": "no-store" } });
    response.headers.append("Set-Cookie", setCookie("__Host-ks_session", token, SESSION_TTL_SECONDS, {
      secure, httpOnly: true, sameSite: "Lax"
    }));
    response.headers.append("Set-Cookie", clearCookie("__Host-ks_oauth", { secure, httpOnly: true, sameSite: "Lax" }));
    response.headers.append("Set-Cookie", setCookie("ks_csrf", randomToken(24), SESSION_TTL_SECONDS, {
      secure, httpOnly: false, sameSite: "Strict"
    }));
    return response;
  } catch {
    const response = jsonError(503, "KaamSetu could not finish creating your session. Please retry.");
    response.headers.append("Set-Cookie", clearOAuthCookie);
    return response;
  }
}

export function logoutResponse(request) {
  const secure = new URL(request.url).protocol === "https:";
  const response = new Response(null, {
    status: 302,
    headers: { Location: "/", "Cache-Control": "no-store" }
  });
  response.headers.append("Set-Cookie", clearCookie("__Host-ks_session", { secure, httpOnly: true, sameSite: "Lax" }));
  response.headers.append("Set-Cookie", clearCookie("__Host-ks_oauth", { secure, httpOnly: true, sameSite: "Lax" }));
  response.headers.append("Set-Cookie", clearCookie("ks_csrf", { secure, sameSite: "Strict" }));
  return response;
}
