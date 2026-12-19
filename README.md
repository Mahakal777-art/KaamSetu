# KaamSetu

KaamSetu citizen-service companion. This repository currently contains the manual UPI payments module.

## Current payment scope

- Collects only KaamSetu's own paid-service and Kendra subscription charges.
- Uses only the owner's configured UPI VPA: \`9284769061@ptaxis\`.
- Produces an order-specific UPI Intent and QR locally in the browser. The payee remains the configured VPA; amount and reference vary by order.
- Customer submits a 12-digit UTR. The order becomes \`SUBMITTED\`; it is not automatically paid or activated.
- Admin checks the actual bank/UPI credit and manually approves or rejects.
- Razorpay is not implemented or enabled.
- Government application fees must be paid on the relevant official government portal, never to KaamSetu.

## Stack

Cloudflare Worker + D1, static HTML/CSS/Vanilla JS, and Node/Python standard-library tests. The QR encoder is vendored locally under \`web/vendor\` with its MIT license; no QR API/CDN is called at runtime.

## Local checks

\`\`\`sh
npm test
python -m unittest discover -s tests -p 'test_*.py'
\`\`\`

## Cloudflare setup

1. Create a D1 database named \`kaamsetu\`.
2. Replace \`REPLACE_WITH_D1_DATABASE_ID\` in \`wrangler.toml\`.
3. Install Wrangler in your local development environment or invoke it with \`npx wrangler\`.
4. Apply the migration: \`npx wrangler d1 migrations apply kaamsetu --remote\`.
5. Configure Worker variables/secrets described in \`.env.example\` and \`docs/OPERATIONS.md\`.
6. Configure Cloudflare Access to protect \`/admin.html\` and \`/admin/api/*\`. The Worker independently validates the Access JWT and checks \`ADMIN_ALLOWED_EMAILS\`.
7. Deploy with \`npx wrangler deploy\`.

## Existing KaamSetu authentication integration

This payment module expects the host application to issue a signed HS256 session JWT in the \`__Host-ks_session\` cookie (or a Bearer token). Required claims: \`sub\` (stable user ID) and \`exp\` (Unix seconds). The issuer must use the same \`SESSION_SECRET\` configured on this Worker. The repository does not yet contain a sign-in/session issuer; do not expose order creation publicly until it is integrated.

Mutating browser requests also require a double-submit CSRF value in the \`ks_csrf\` cookie and \`X-KaamSetu-CSRF\` header.

## Important manual controls

- Per base product price there are 99 live paise suffixes (01–99). More than 99 simultaneously pending orders at the same base price are rejected rather than assigned a duplicate amount.
- Pending orders expire after 24 hours.
- UTR is globally unique and can belong to only one order.
- Screenshots or user-entered UTR never activate service.
- Admin approval is idempotent and creates one entitlement/invoice record.
- Refund endpoint only records an already-sent manual refund; it does not transfer money.
- CSV reconciliation is advisory; matched rows remain pending admin approval.
- All amounts are integer paise.
- Do not store OTPs, UPI PINs, card data or full bank credentials.
