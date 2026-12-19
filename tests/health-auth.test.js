import test from "node:test";
import assert from "node:assert/strict";
import {
  REQUIRED_CONFIGS,
  missingConfigNames,
  isAdminEmail,
  reservationUntil,
  isReservationActive
} from "../src/health.js";
import { requireUser } from "../src/auth.js";
import {
  createSessionToken,
  verifySessionToken,
  verifyGoogleIdToken
} from "../src/google-auth.js";

const dummyEnv = {
  UPI_VPA: "ci-payee@upi",
  UPI_PAYEE_NAME: "CI Payee",
  SESSION_SECRET: "ci-only-session-secret-32-characters-minimum",
  GOOGLE_CLIENT_ID: "ci-google-client-id",
  GOOGLE_CLIENT_SECRET: "ci-google-client-secret",
  GOOGLE_REDIRECT_URI: "https://ci.example.invalid/auth/google/callback",
  ADMIN_EMAILS: "admin@example.invalid, billing@example.invalid"
};

test("health config reports only missing config names", () => {
  const missing = missingConfigNames({});
  assert.deepEqual(missing, REQUIRED_CONFIGS);
  assert.equal(missing.some(x => x.includes("=") || x.includes("@")), false);
  assert.deepEqual(missingConfigNames(dummyEnv), []);
  assert.deepEqual(missingConfigNames({ ...dummyEnv, GOOGLE_CLIENT_SECRET: "" }), ["GOOGLE_CLIENT_SECRET"]);
});

test("admin allowlist is exact, normalized, and ignores display-name injection", () => {
  assert.equal(isAdminEmail("ADMIN@example.invalid", dummyEnv.ADMIN_EMAILS), true);
  assert.equal(isAdminEmail("admin@example.invalid.evil", dummyEnv.ADMIN_EMAILS), false);
  assert.equal(isAdminEmail("other@example.invalid", dummyEnv.ADMIN_EMAILS), false);
  assert.equal(isAdminEmail("admin@example.invalid", ""), false);
});

test("expired amount reservation remains active for 48 hours after order expiry", () => {
  const expiry = 2_000_000_000;
  assert.equal(reservationUntil(expiry), expiry + 172800);
  assert.equal(isReservationActive(expiry + 172799, expiry + 172800), true);
  assert.equal(isReservationActive(expiry + 172800, expiry + 172800), false);
});

test("HS256 session token verifies and rejects a changed payload", async () => {
  const token = await createSessionToken({
    sub: "google-subject-ci",
    email: "admin@example.invalid",
    role: "admin"
  }, dummyEnv.SESSION_SECRET, 1000);
  const claims = await verifySessionToken(token, dummyEnv.SESSION_SECRET, 1001);
  assert.equal(claims.sub, "google-subject-ci");
  assert.equal(claims.role, "admin");
  await assert.rejects(
    verifySessionToken(token, "different-ci-secret-which-is-long-enough", 1001),
    /invalid session/i
  );
  await assert.rejects(verifySessionToken(token, dummyEnv.SESSION_SECRET, 1000 + 43201), /expired/i);
});

test("Google ID token signature and OIDC claims are verified", async () => {
  const pair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256"
  }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "ci-key";
  const now = 2_000_000_000;
  const nonce = "ci-nonce-value";
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", kid: "ci-key", typ: "JWT" });
  const payload = encode({
    iss: "https://accounts.google.com",
    aud: dummyEnv.GOOGLE_CLIENT_ID,
    sub: "google-subject-ci",
    email: "admin@example.invalid",
    email_verified: true,
    nonce,
    iat: now - 5,
    exp: now + 300
  });
  const signingInput = header + "." + payload;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(signingInput));
  const token = signingInput + "." + Buffer.from(signature).toString("base64url");
  const result = await verifyGoogleIdToken(token, {
    clientId: dummyEnv.GOOGLE_CLIENT_ID,
    nonce,
    nowSeconds: now,
    jwks: { keys: [jwk] }
  });
  assert.equal(result.email, "admin@example.invalid");
  assert.equal(result.sub, "google-subject-ci");
  await assert.rejects(
    verifyGoogleIdToken(token, { clientId: "wrong-client", nonce, nowSeconds: now, jwks: { keys: [jwk] } }),
    /audience/i
  );
  await assert.rejects(
    verifyGoogleIdToken(token, { clientId: dummyEnv.GOOGLE_CLIENT_ID, nonce: "wrong-nonce", nowSeconds: now, jwks: { keys: [jwk] } }),
    /nonce/i
  );
});


test("payment endpoints fail closed with a clear config name when the session secret is missing", async () => {
  const request = new Request("https://kaamsetu.test/api/orders");
  await assert.rejects(
    requireUser(request, {}),
    error => error.status === 503 && error.message === "Authentication is not configured. Missing: SESSION_SECRET"
  );
});
