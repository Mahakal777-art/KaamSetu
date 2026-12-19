import { buildUpiInstructions } from "../manual-upi.js";

export class ManualUpiProvider {
  name = "manual-upi";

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
    // Manual UPI requires bank-side confirmation; an entered UTR is not verification.
    return { status: "PENDING" };
  }
}
