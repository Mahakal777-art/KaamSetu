import { formatPaise } from "./money.js";

export function buildUpiInstructions({ vpa, payeeName, amountPaise, reference }) {
  if (!/^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/.test(vpa || "")) {
    throw new TypeError("UPI_VPA is missing or invalid");
  }
  if (!payeeName || payeeName.trim().length < 2) throw new TypeError("UPI_PAYEE_NAME is missing");
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new TypeError("invalid amount");
  if (!/^[A-Za-z0-9._-]{1,35}$/.test(reference || "")) throw new TypeError("invalid UPI reference");
  const params = new URLSearchParams({
    pa: vpa,
    pn: payeeName.trim(),
    am: formatPaise(amountPaise),
    tn: reference,
    cu: "INR"
  });
  const intent = "upi://pay?" + params.toString();
  return {
    provider: "manual-upi",
    payeeVpa: vpa,
    payeeName: payeeName.trim(),
    amountPaise,
    amount: formatPaise(amountPaise),
    reference,
    intent,
    qrText: intent,
    instructions: "Pay the exact amount shown. Keep the UTR from your UPI app. The service activates only after manual bank-credit verification."
  };
}

export function suffixCandidates(seed = 1) {
  const start = ((Number(seed) - 1) % 99 + 99) % 99;
  return Array.from({ length: 99 }, (_, index) => ((start + index) % 99) + 1);
}

export function allocateUniqueAmount(basePricePaise, usedAmounts, seed = 1) {
  if (!Number.isSafeInteger(basePricePaise) || basePricePaise <= 0 || basePricePaise % 100 !== 0) {
    throw new TypeError("base price must be a positive whole-rupee paise integer");
  }
  for (const suffix of suffixCandidates(seed)) {
    const candidate = basePricePaise + suffix;
    if (!usedAmounts.has(candidate)) return candidate;
  }
  throw new Error("No pending UPI amount slot available for this product price. Retry after an order completes or expires.");
}
