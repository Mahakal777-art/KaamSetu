# Payment provider interface

The current provider is manual-upi. Business logic resolves providers through the registry in src/providers/index.js.

Each provider implements:
- name: stable provider identifier
- getMissingConfig(env): string[] of required Worker binding names
- createOrder(input, env): Promise<{orderId, payInstructions}>
- verify(input, env): Promise<{status: PAID|PENDING|FAILED, providerRef?}>
- handleWebhook(rawBody, headers, env): optional Promise<void>

getMissingConfig returns configuration names only, never values. The health endpoint uses the selected provider's requirements, so gateway-specific secrets can be declared by the provider rather than hard-coded in payment business logic.

To add a gateway:
1. Implement the provider contract in a new provider module.
2. Register it with registerPaymentProvider() in src/providers/index.js.
3. Configure its required secrets through Worker bindings.
4. Add provider-focused tests for signatures, idempotency and event replay.

Order creation, entitlement activation, invoice numbering, refunds, reconciliation, admin approval and audit logging continue to use the generic registry. Do not add gateway-specific branches to these business workflows.
