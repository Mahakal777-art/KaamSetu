export function formatPaise(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new TypeError("amount must be non-negative integer paise");
  const rupees = Math.floor(paise / 100);
  const cents = String(paise % 100).padStart(2, "0");
  return rupees + "." + cents;
}

export function parseRupeesToPaise(value) {
  const raw = String(value ?? "").trim().replace(/,/g, "");
  if (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(raw)) throw new TypeError("invalid rupee amount");
  const [rupees, fraction = ""] = raw.split(".");
  return Number(rupees) * 100 + Number((fraction + "00").slice(0, 2));
}
