# KaamSetu payment operations

## Scope

This release uses manual UPI only. It collects KaamSetu's own paid-service and Kendra subscription charges. Government application fees must be paid only through the relevant official government portal.

UPI payee identity is read from Worker environment bindings. Never put the payee VPA or payee name in source code, logs, README, issues, screenshots or commits.

The checkout must not ask for, log or store UPI PINs, OTPs, card data, full bank credentials or payment screenshots.

## Manual approval runbook

1. Open /admin after signing in with Google using an email in ADMIN_EMAILS.
2. Choose SUBMITTED orders.
3. Open the bank/UPI app or statement independently.
4. Match exact amount, UTR/reference and credited date; confirm the transaction is a completed credit, not pending.
5. Approve only after the actual credit is visible. Approval is idempotent and activates one entitlement.
6. Reject with a reason when the bank credit cannot be found. Rejection releases the reserved amount.
7. Expired orders can be manually approved only when the 48-hour amount reservation remains active and the actual credit is independently verified.
8. Refunds are recorded only after the manual refund has already been sent. The API does not transfer money.
9. CSV reconciliation is advisory; a matched CSV row never approves an order.

## Amount reservations

- Standard product prices use whole-rupee integer paise plus a unique suffix from 01 to 99 paise.
- A fixed-price product uses its exact configured amount.
- amount_reservations.amount_paise is globally unique.
- Pending orders reserve their amount through the payment expiry plus 48 hours.
- EXPIRED orders retain their amount through that 48-hour reconciliation window.
- Approval, rejection and recorded refund release an amount reservation.
- Reservation cleanup runs during order creation, admin listing and the scheduled daily summary.
- A product with all 99 suffixes reserved fails closed; no duplicate amount is generated.

## Internal ₹1 smoke test

The internal-live-test-rupee product is:
- Hidden from the public product catalogue.
- Exposed only through GET /api/admin/products.
- Available to order creation only when the signed-in email belongs to ADMIN_EMAILS.
- A fixed ₹1.00 amount (no unique suffix); only one such live/reserved order can exist at a time.

Use it only for an owner-controlled live payment and refund check. Verify the actual bank credit before approving it. Do not use it as a public pricing product.

## Google Sign-In

- Start: GET /auth/google
- Callback: GET /auth/google/callback
- Logout: GET or POST /auth/logout
- The Google OAuth client must be configured with the exact staging and production callback URIs in OWNER_CHECKLIST.md.
- User email is accepted only when Google's ID token signature, issuer, audience, nonce, expiry and email_verified are verified.
- Administrator access is checked against ADMIN_EMAILS on each request. A saved role claim does not override the allowlist.

## Admin access fallback

The application protects admin APIs using the Google session and ADMIN_EMAILS. Cloudflare Access can be added in front of /admin and /api/admin/* once Access is enabled for the account. Until then, the Worker-side allowlist is mandatory and must be configured before production use.

## Environment configuration

All environment names and the owner setup process are in OWNER_CHECKLIST.md. Never commit their values. Optional Telegram settings are not required for order creation; notification failures do not fail the payment order.

## Gateway extension trigger (future only)

Consider a merchant gateway only if any of these occurs:
- More than 30 paid orders/month.
- Manual verification takes more than 15 minutes/day.
- The bank/provider flags or restricts the current payment account.

A future provider should implement the provider interface and register in the provider registry. Keep current manual orders intact during any provider transition.
