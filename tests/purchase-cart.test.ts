import { test } from "node:test";
import assert from "node:assert/strict";
import {
  putCartLine,
  removeCartLine,
  cartTotal,
  batchArguments,
} from "../src/lib/purchase-cart.ts";

const a = { offerId: "a", name: "Part A", price: 10, stock: 5, quantity: 2 };
const b = { offerId: "b", name: "Part B", price: 7, stock: 3, quantity: 3 };

test("multiple offers, replacement quantity and removal", () => {
  const lines = putCartLine(putCartLine([], a), b);
  assert.equal(cartTotal(lines), 41);
  const changed = putCartLine(lines, { ...a, quantity: 4 });
  assert.equal(cartTotal(changed), 61);
  assert.equal(cartTotal(lines), 41);
  assert.deepEqual(removeCartLine(changed, "a"), [b]);
});

test("batch arguments preserve matching offer and quantity arrays", () => {
  assert.deepEqual(batchArguments([a, b]), {
    _offers: ["a", "b"],
    _quantities: [2, 3],
  });
});

test("reject invalid quantities, duplicate offers and empty batches", () => {
  for (const quantity of [0, -1, 1.5, 6, NaN]) {
    assert.throws(() => putCartLine([], { ...a, quantity }));
  }
  assert.throws(() => batchArguments([a, a]));
  assert.throws(() => batchArguments([]));
  assert.throws(() => putCartLine([], { ...a, price: Infinity }));
});

test("limit distinct offers without preventing quantity updates", () => {
  const lines = Array.from({ length: 20 }, (_, i) => ({ ...a, offerId: String(i) }));
  assert.throws(() => putCartLine(lines, a));
  assert.equal(putCartLine(lines, { ...lines[0], quantity: 3 }).length, 20);
});

test("quantity changes preserve row order and copy input", () => {
  const input = { ...a, quantity: 3 };
  const changed = putCartLine([a, b], input);
  assert.deepEqual(batchArguments(changed), { _offers: ["a", "b"], _quantities: [3, 3] });
  input.quantity = 1;
  assert.equal(changed[0].quantity, 3);
});
