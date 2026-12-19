# KaamSetu

KaamSetu is a citizen-service companion with a service-centre workflow. The payments module collects only KaamSetu's own paid-service and Kendra subscription fees.

## Payment collection

- Manual UPI only; no Razorpay or other payment gateway is enabled.
- UPI payee details are read only from Worker environment bindings.
- Each standard order receives an exact order amount with a unique paise suffix and a 24-hour payment window.
- An expired order's amount reservation remains active for 48 hours after the order's expiry for bank-statement reconciliation.
- The hidden internal test product is a fixed ₹1.00 amount. It appears only in the admin product API and is available only to an allowlisted administrator.
- The customer submits a 12-digit UTR. This changes the order to SUBMITTED; it does not activate service.
- An admin must verify the actual credit in the bank/UPI app or statement and explicitly approve.
- Screenshots and user-entered UTRs are never automatic proof of payment.
- KaamSetu never collects government application fees. Government fees must be paid on the relevant official government portal.
- The application never requests or stores UPI PINs, OTPs, card data, or full bank credentials.

## Authentication

Google Sign-In uses OAuth authorization-code flow with PKCE, state and nonce. The callback verifies Google's ID-token signature and OIDC claims, then issues a 12-hour HS256 session cookie. The cookie is HttpOnly, Secure on HTTPS, SameSite=Lax and Path=/.

Administrator access is determined on every request using the case-insensitive ADMIN_EMAILS allowlist. The admin role inside a session is informational only; changing the allowlist immediately changes access.

## Public health endpoint

GET /api/health is unauthenticated and returns only:
- ok
- missing (configuration names only; never values)
- migrations_applied
- provider (manual-upi)

Health returns ok=true only when all required configuration names are present and the required D1 migrations are applied.

## Local development and tests

Production code uses Cloudflare Worker APIs and the JavaScript standard library. Test-only dependencies run unit tests and the Worker in the local Miniflare/workerd runtime with D1 migrations applied from this repository.

Commands:
- npm install --no-audit --no-fund
- npm test

npm test runs:
1. Node unit tests (amount handling, provider selection, auth, OIDC validation and reservation rules).
2. Cloudflare Workers Vitest integration tests against local Miniflare and D1.
3. Python standard-library SQLite migration, uniqueness and concurrency tests.

## Deployments and D1 environments

- Production Worker: kaamsetu
- Staging Worker: kaamsetu-staging
- Production D1: kaamsetu-db-prod
- Staging D1: kaamsetu-db-staging

Apply staging migrations before production:

    npx wrangler d1 migrations apply kaamsetu-db-staging --env staging --remote
    npx wrangler d1 migrations apply kaamsetu-db-prod --remote
    npx wrangler deploy --env staging
    npx wrangler deploy

The real resource IDs are in wrangler.toml; they are identifiers, not secrets. Owner-controlled environment values are documented in OWNER_CHECKLIST.md.

## Provider interface

Payment business logic resolves a provider through src/providers/index.js. A future provider implements name, createOrder(input, env), verify(input, env) and optional handleWebhook(rawBody, headers, env), then registers itself in the provider map. The order, entitlement, audit and reconciliation business logic does not import or branch on a concrete provider.

See docs/PROVIDER_INTERFACE.md.

## Manual operation

See docs/OPERATIONS.md and OWNER_CHECKLIST.md before enabling customer payments.
