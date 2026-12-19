# Payment provider interface

The current provider is manual-upi. Business logic resolves the active provider through getPaymentProvider(env) and uses this contract:

    {
      name: "provider-name",
      async createOrder(input, env) {
        return { orderId, payInstructions };
      },
      async verify(input, env) {
        return { status: "PAID" | "PENDING" | "FAILED", providerRef };
      },
      async handleWebhook(rawBody, headers, env) {
        // Optional. Verify the provider signature and deduplicate its event ID.
      }
    }

To add a future gateway:
1. Add a provider module implementing the contract.
2. Register it in src/providers/index.js.
3. Add provider-specific config names and tests.

The order lifecycle, entitlement creation, invoice numbering, refunds, reconciliation, audit log and admin workflows must not import or branch on a concrete provider. The SQL orders.provider field is intentionally not constrained to a hard-coded provider name.
