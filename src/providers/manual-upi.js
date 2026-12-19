import { buildUpiInstructions } from "../manual-upi.js";

export class ManualUpiProvider {
  name = "manual_upi";

  async createOrder(input, env) {
    return {
      orderId: input.orderId,
      payInstructions: buildUpiInstructions({
        vpa: env.UPI_VPA,
        payeeName: env.UPI_PAYEE_NAME,
        amountPaise: input.amountPaise,
        reference: input.reference
      })
    };
  }

  async verify() {
    // Manual UPI cannot be verified by this app without a bank-side confirmation.
    return { status: "PENDING" };
  }
}
