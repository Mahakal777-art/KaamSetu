import { ManualUpiProvider } from "./manual-upi.js";
import { HttpError } from "../errors.js";

const manualUpi = new ManualUpiProvider();
const providers = new Map([
  ["manual-upi", manualUpi],
  ["manual_upi", manualUpi]
]);

/**
 * PaymentProvider contract:
 * - name: stable provider identifier
 * - getMissingConfig(env): string[] of required environment binding names
 * - createOrder(input, env): Promise<{orderId, payInstructions}>
 * - verify(input, env): Promise<{status: "PAID"|"PENDING"|"FAILED", providerRef?}>
 * - handleWebhook(rawBody, headers, env): optional Promise<void>
 *
 * Register a provider here. Business logic uses only this registry.
 */
export function registerPaymentProvider(provider) {
  if (!provider || typeof provider.name !== "string" || !/^[a-z0-9-]{2,40}$/.test(provider.name) ||
      typeof provider.getMissingConfig !== "function" ||
      typeof provider.createOrder !== "function" ||
      typeof provider.verify !== "function") {
    throw new TypeError("PaymentProvider must implement name, getMissingConfig, createOrder and verify");
  }
  if (provider.handleWebhook !== undefined && typeof provider.handleWebhook !== "function") {
    throw new TypeError("PaymentProvider.handleWebhook must be a function when provided");
  }
  providers.set(provider.name, provider);
  return provider;
}

export function getPaymentProvider(env, storedProvider) {
  const name = String(storedProvider || env.PAYMENTS_PROVIDER || "manual-upi").toLowerCase();
  const provider = providers.get(name);
  if (!provider) throw new HttpError(503, "Unsupported payments provider: " + name);
  return provider;
}
