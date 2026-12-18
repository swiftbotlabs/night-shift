import assert from "node:assert/strict";
import { test } from "node:test";
import { tipFor } from "../src/ledger.js";

test("an 18% tip on 33.33 is printed as 6.00", () => {
  assert.equal(tipFor(33.33, 18), 6);
});

test("no tip on an empty tab", () => {
  assert.equal(tipFor(0, 18), 0);
});
