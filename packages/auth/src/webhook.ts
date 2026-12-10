import { createHmac, timingSafeEqual } from "node:crypto";

export function signWebhookPayload(
  payload: string,
  secret: string,
  timestampSeconds = Math.floor(Date.now() / 1000)
): string {
  const signedContent = `${timestampSeconds}.${payload}`;
  const digest = createHmac("sha256", secret).update(signedContent, "utf8").digest("hex");
  return `t=${timestampSeconds},v1=${digest}`;
}

export function verifyWebhookSignature(
  payload: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000)
): { valid: boolean; reason?: string } {
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const idx = kv.indexOf("=");
      if (idx === -1) return ["", ""];
      return [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()];
    })
  );

  const timestamp = Number(parts.t);
  const sigHex = parts.v1;
  if (!Number.isFinite(timestamp) || !sigHex) {
    return { valid: false, reason: "Missing t or v1 in webhook signature header" };
  }

  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { valid: false, reason: "Webhook signature timestamp outside tolerance window" };
  }

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest();
  const provided = Buffer.from(sigHex, "hex");

  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return { valid: false, reason: "Webhook signature mismatch" };
  }

  return { valid: true };
}
