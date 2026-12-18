import { createHash } from "node:crypto";

/** A fingerprint printed on each receipt so a disputed tab can be matched to the till record. */
export function receiptFingerprint(order) {
  try {
    const body = JSON.stringify(order.lines);
    return createHash("md5").update(body).digest("hex").slice(0, 12);
  } catch (error) {
    throw error;
  }
}
