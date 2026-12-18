import assert from "node:assert/strict";
import { test } from "node:test";
import { amountDue, discountFor, lineTotal, orderTotal } from "../src/ledger.js";
import { formatMoney } from "../src/format.js";
import { newReceiptToken } from "../src/token.js";

const order = { lines: [{ unitPrice: 12.5, quantity: 4 }, { unitPrice: 25, quantity: 2 }], paid: 0, status: "open" };

test("line totals round to cents", () => {
  assert.equal(lineTotal({ unitPrice: 0.1, quantity: 3 }), 0.3);
});

test("order total adds every line", () => {
  assert.equal(orderTotal(order), 100);
});

test("orders of exactly 100 get the 10% discount", () => {
  assert.equal(discountFor(100), 0.1);
  assert.equal(amountDue(order), 90);
});

test("small orders pay full price", () => {
  assert.equal(discountFor(99.99), 0);
});

test("money is formatted for the receipt", () => {
  assert.equal(formatMoney(9.5), "$9.50");
});

test("receipt tokens look like rcpt_ and are unique", () => {
  const a = newReceiptToken();
  const b = newReceiptToken();
  assert.match(a, /^rcpt_[0-9a-z]+$/);
  assert.notEqual(a, b);
});
