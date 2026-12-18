import assert from "node:assert/strict";
import { test } from "node:test";
import { newReceiptToken } from "../src/token.js";

test("receipt tokens look like rcpt_ and are unique", () => {
  const a = newReceiptToken();
  const b = newReceiptToken();
  assert.match(a, /^rcpt_[0-9a-z]+$/);
  assert.notEqual(a, b);
});
