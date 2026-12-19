import { buildUpiInstructions } from "../manual-upi.js";

export class ManualUpiProvider {
  name = "manual-upi";

  getMissingConfig(env) {
    return ["UPI_VPA", "UPI_PAYEE_NAME"].filter(name =>
      typeof env?.[name] !== "string" || env[name].trim().length === 0
    );
  }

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
    return { status: "PENDING" };
  }
}
