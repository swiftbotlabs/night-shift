import assert from "node:assert/strict";
import { test } from "node:test";
import { boardPrices, cheapest } from "../src/menu.js";

const menu = [{ name: "stout", price: 12 }, { name: "lager", price: 9 }, { name: "soda", price: 4.5 }];

test("the board lists prices cheapest first", () => {
  assert.deepEqual(boardPrices(menu), [4.5, 9, 12]);
});

test("deal of the night is the cheapest drink", () => {
  assert.equal(cheapest(menu), 4.5);
});
