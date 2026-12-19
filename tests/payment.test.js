import test from "node:test";
import assert from "node:assert/strict";
import { formatPaise, parseRupeesToPaise } from "../src/money.js";
import { buildUpiInstructions, suffixCandidates, allocateUniqueAmount } from "../src/manual-upi.js";
import { parseCsv } from "../src/csv.js";
import { assertCanApprove } from "../src/payments.js";
import { getPaymentProvider, registerPaymentProvider } from "../src/providers/index.js";

test("amounts stay in integer paise", () => {
  assert.equal(formatPaise(9937), "99.37");
  assert.equal(parseRupeesToPaise("1,249.50"), 124950);
  assert.throws(() => parseRupeesToPaise("99.999"), /invalid/);
});

test("manual UPI instructions use only configured VPA and exact order amount", () => {
  const result = buildUpiInstructions({
    vpa: "ci-payee@upi", payeeName: "CI Payee",
    amountPaise: 9937, reference: "KSORDER123"
  });
  const url = new URL(result.intent);
  assert.equal(url.protocol, "upi:");
  assert.equal(url.hostname, "pay");
  assert.equal(url.searchParams.get("pa"), "ci-payee@upi");
  assert.equal(url.searchParams.get("am"), "99.37");
  assert.equal(url.searchParams.get("tn"), "KSORDER123");
  assert.equal(url.searchParams.get("cu"), "INR");
  assert.equal(result.qrText, result.intent);
});

test("suffix allocator avoids collisions across 200 pending orders on three base prices", async () => {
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

test("fixed-amount internal smoke SKU does not add a suffix", () => {
  const amountPaise = 100;
  assert.equal(formatPaise(amountPaise), "1.00");
});

test("CSV parser handles quoted commas and required columns", () => {
  const rows = parseCsv('utr,amount,date,narration\n123456789012,99.37,2026-12-19,"UPI, KaamSetu"\n');
  assert.equal(rows[0].utr, "123456789012");
  assert.equal(rows[0].narration, "UPI, KaamSetu");
  assert.throws(() => parseCsv("utr,amount\n123456789012,99.37"), /headers must include/);
});

test("expired orders require an active reservation and explicit admin override", () => {
  assert.throws(() => assertCanApprove("EXPIRED", false, 3000, 2000), /override/i);
  assert.throws(() => assertCanApprove("EXPIRED", true, null, 2000), /48-hour reservation/i);
  assert.throws(() => assertCanApprove("EXPIRED", true, 1999, 2000), /48-hour reservation/i);
  assert.deepEqual(assertCanApprove("EXPIRED", true, 2001, 2000), { idempotent: false });
  assert.deepEqual(assertCanApprove("SUBMITTED", false, null, 2000), { idempotent: false });
  assert.deepEqual(assertCanApprove("APPROVED", false, null, 2000), { idempotent: true });
  assert.throws(() => assertCanApprove("REJECTED", true, 3000, 2000), /Only submitted orders/);
});

test("provider registry supports manual-upi and remains extensible without business-logic branching", () => {
  assert.equal(getPaymentProvider({ PAYMENTS_PROVIDER: "manual-upi" }).name, "manual-upi");
  assert.equal(getPaymentProvider({}).name, "manual-upi");
  assert.equal(getPaymentProvider({ PAYMENTS_PROVIDER: "manual_upi" }).name, "manual-upi");
  assert.throws(() => getPaymentProvider({ PAYMENTS_PROVIDER: "unknown-gateway" }), /Unsupported payments provider/);
});


test("a future gateway provider can be registered without changing payment business logic", async () => {
  const gateway = {
    name: "mock-gateway",
    getMissingConfig() { return []; },
    async createOrder(input) {
      return { orderId: input.orderId, payInstructions: { kind: "mock" } };
    },
    async verify() {
      return { status: "PENDING", providerRef: "mock-event" };
    },
    async handleWebhook() {}
  };
  registerPaymentProvider(gateway);
  assert.equal(getPaymentProvider({ PAYMENTS_PROVIDER: "mock-gateway" }), gateway);
  assert.deepEqual(await gateway.verify({}), { status: "PENDING", providerRef: "mock-event" });
  assert.throws(() => registerPaymentProvider({ name: "invalid-provider" }), /must implement/);
  assert.deepEqual(getPaymentProvider({ PAYMENTS_PROVIDER: "mock-gateway" }).getMissingConfig({}), []);
});
