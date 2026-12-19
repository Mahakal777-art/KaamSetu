import { ManualUpiProvider } from "./manual-upi.js";
import { HttpError } from "../auth.js";

const manualUpi = new ManualUpiProvider();
const providers = new Map([
  ["manual-upi", manualUpi],
  ["manual_upi", manualUpi]
]);

export function getPaymentProvider(env, storedProvider) {
  const name = String(storedProvider || env.PAYMENTS_PROVIDER || "manual-upi").toLowerCase();
  const provider = providers.get(name);
  if (!provider) throw new HttpError(503, "Unsupported payments provider: " + name);
  return provider;
}
