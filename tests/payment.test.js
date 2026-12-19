import test from "node:test";
import assert from "node:assert/strict";
import { formatPaise, parseRupeesToPaise } from "../src/money.js";
import { buildUpiInstructions, suffixCandidates, allocateUniqueAmount } from "../src/manual-upi.js";
import { parseCsv } from "../src/csv.js";
import { assertCanApprove } from "../src/payments.js";
import { getPaymentProvider } from "../src/providers/index.js";

test("amounts stay in integer paise", () => {
  assert.equal(formatPaise(9937), "99.37");
  assert.equal(parseRupeesToPaise("1,249.50"), 124950);
  assert.throws(() => parseRupeesToPaise("99.999"), /invalid/);
});

test("manual UPI instructions use only configured VPA and exact order amount", () => {
  const result = buildUpiInstructions({
    vpa: "9284769061@ptaxis", payeeName: "KaamSetu Payee",
    amountPaise: 9937, reference: "KSORDER123"
  });
  const url = new URL(result.intent);
  assert.equal(url.protocol, "upi:");
  assert.equal(url.hostname, "pay");
  assert.equal(url.searchParams.get("pa"), "9284769061@ptaxis");
  assert.equal(url.searchParams.get("am"), "99.37");
  assert.equal(url.searchParams.get("tn"), "KSORDER123");
  assert.equal(url.searchParams.get("cu"), "INR");
  assert.equal(result.qrText, result.intent);
});

test("suffix allocator avoids collisions across 200 concurrent pending orders on three price bands", async () => {
  const basePrices = [9900, 49900, 499000];
  const used = new Set();
  const results = await Promise.all(Array.from({ length: 200 }, async (_, index) => {
    await Promise.resolve();
    const base = basePrices[index % basePrices.length];
    const amount = allocateUniqueAmount(base, used, (index % 99) + 1);
    used.add(amount);
    return amount;
  }));
  assert.equal(results.length, 200);
  assert.equal(new Set(results).size, 200);
});

test("only 99 suffixes are available per identical base price", () => {
  const used = new Set();
  for (const suffix of suffixCandidates(1)) used.add(9900 + suffix);
  assert.equal(used.size, 99);
  assert.throws(() => allocateUniqueAmount(9900, used), /No pending UPI amount slot/);
});

test("CSV parser handles quoted commas and required columns", () => {
  const rows = parseCsv('utr,amount,date,narration\n123456789012,99.37,2026-12-19,"UPI, KaamSetu"\n');
  assert.equal(rows[0].utr, "123456789012");
  assert.equal(rows[0].narration, "UPI, KaamSetu");
  assert.throws(() => parseCsv("utr,amount\n123456789012,99.37"), /headers must include/);
});

test("expired orders require explicit admin override; approval is idempotent", () => {
  assert.throws(() => assertCanApprove("EXPIRED", false), /requires explicit admin override/);
  assert.deepEqual(assertCanApprove("EXPIRED", true), { idempotent: false });
  assert.deepEqual(assertCanApprove("SUBMITTED", false), { idempotent: false });
  assert.deepEqual(assertCanApprove("APPROVED", false), { idempotent: true });
  assert.throws(() => assertCanApprove("REJECTED", true), /Only submitted orders/);
});

test("provider registry supports manual UPI only; business logic does not select gateway directly", () => {
  assert.equal(getPaymentProvider({ PAYMENTS_PROVIDER: "manual_upi" }).name, "manual_upi");
  assert.equal(getPaymentProvider({}).name, "manual_upi");
  assert.throws(() => getPaymentProvider({ PAYMENTS_PROVIDER: "razorpay" }), /supports manual_upi only/);
});
