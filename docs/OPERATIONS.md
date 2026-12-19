# KaamSetu manual UPI operations

## Current collection method

Only manual UPI to the configured VPA is implemented. This module does not connect to Razorpay or any other payment gateway.

- Payee VPA is configured with \`UPI_VPA\`.
- The displayed payee name must exactly match the name shown by the UPI app for that VPA.
- Each order amount is the product's whole-rupee base price plus a unique 01–99 paise suffix.
- A suffix is not reused while an order with that exact amount is in CREATED or SUBMITTED state.
- The suffix pool is limited to 99 pending orders per base price. New orders fail closed when all 99 slots are occupied.
- User-entered UTR only moves an order to SUBMITTED. It never activates an entitlement.
- Admin must find the matching credit in the bank/UPI app or bank statement and explicitly approve it.
- Screenshots and typed UTRs are not proof of payment by themselves.

## Daily approval runbook

1. Open \`/admin.html\` through the Cloudflare Access-protected hostname.
2. Select SUBMITTED orders.
3. Open the bank/UPI app or statement independently.
4. Match the exact amount, UTR/reference and credit date. Confirm the credit is received, not merely pending.
5. Click Approve only after the credit is visible in the account. The approval is audited and the entitlement is created idempotently.
6. If no matching credit exists, reject with a clear reason. Do not approve from a screenshot.
7. Check EXPIRED orders separately. An expired order needs the explicit override option and a matching bank credit before approval.
8. Reconcile a bank CSV using the required headers \`utr,amount,date\`. CSV matching is advisory and does not activate a service.
9. Review the daily Telegram summary (21:00 IST) when Telegram is configured.

## Customer-facing disclaimer

The payment page must state: "This payment is only for KaamSetu's own paid services/subscriptions. We do not collect government application fees. Pay government fees only on the relevant official government portal."

## Manual refund runbook

1. Verify the original payment and the amount.
2. Send the refund manually to the customer's original UPI source using the bank/UPI app.
3. Only after the refund is actually sent, record the refund in admin and tick the confirmation.
4. The module records the refund, revokes the entitlement and writes an audit entry. It does not transfer money.

## Environment and setup

Required:
- \`UPI_VPA=9284769061@ptaxis\`
- \`UPI_PAYEE_NAME\`: exact beneficiary display name returned by the UPI app.
- \`SESSION_SECRET\`: at least 32 random characters. The host application's authenticated session issuer must sign HS256 JWTs with \`sub\` and \`exp\` using this same secret.
- D1 binding \`DB\`, migration 0001.
- Cloudflare Access application for \`/admin.html\` and \`/admin/api/*\`, with the exact team domain, application audience and a non-empty admin email allowlist.

Optional:
- Telegram bot token and chat ID. Absence or Telegram outage does not fail payment actions.
- Public base URL for the admin deep link in Telegram messages.

## Gateway / merchant UPI migration checklist (future only; not implemented)

Consider a merchant collection integration if any of these become true:
- More than 30 paid orders/month.
- Manual verification takes more than 15 minutes/day.
- The personal/low-trust payee account is flagged or the bank/payment provider requires a merchant setup.

Before changing the provider:
1. Complete merchant onboarding/KYC with the chosen regulated provider.
2. Confirm the approved merchant VPA and settlement account.
3. Obtain provider credentials through the provider's secure dashboard and store them as secrets.
4. Register and verify webhook URL/signing secret where supported.
5. Pass a test-mode order, callback/signature and duplicate-event replay tests end to end.
6. Add the provider behind the PaymentProvider registry in a separate reviewed change.
7. Reconcile outstanding manual UPI orders; do not silently migrate pending orders.

No Razorpay provider or Razorpay keys are part of this build. SBI Merchant UPI/dynamic QR remains a design-only possibility.
