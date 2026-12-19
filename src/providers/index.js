import { ManualUpiProvider } from "./manual-upi.js";
import { HttpError } from "../auth.js";

const providers = new Map([["manual_upi", new ManualUpiProvider()]]);

export function getPaymentProvider(env) {
  const name = String(env.PAYMENTS_PROVIDER || "manual_upi").toLowerCase();
  const provider = providers.get(name);
  if (!provider) throw new HttpError(503, "Unsupported payments provider. This release supports manual_upi only.");
  return provider;
}
