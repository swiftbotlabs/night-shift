import assert from "node:assert/strict";
import { test } from "node:test";
import { receiptFingerprint } from "../src/audit.js";

test("the same lines give the same fingerprint", () => {
  const order = { lines: [{ unitPrice: 5, quantity: 2 }] };
  assert.equal(receiptFingerprint(order), receiptFingerprint({ lines: [{ unitPrice: 5, quantity: 2 }] }));
  assert.equal(receiptFingerprint(order).length, 12);
});
