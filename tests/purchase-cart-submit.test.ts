import { test } from "node:test";
import assert from "node:assert/strict";
import { submitPurchaseCart } from "../src/lib/purchase-cart-submit.ts";

const lines = [
  { offerId: "a", name: "A", price: 10, stock: 5, quantity: 2 },
  { offerId: "b", name: "B", price: 7, stock: 3, quantity: 1 },
];

test("submits matching arrays once and preserves server ID order", async () => {
  let calls = 0;
  const ids = await submitPurchaseCart(lines, async (args) => {
    calls++;
    assert.deepEqual(args, { _offers: ["a", "b"], _quantities: [2, 1] });
    return { data: ["request-b", "request-a"], error: null };
  });
  assert.equal(calls, 1);
  assert.deepEqual(ids, ["request-b", "request-a"]);
});

test("rejects RPC error and malformed acknowledgements without mutating cart", async () => {
  const before = structuredClone(lines);
  await assert.rejects(
    submitPurchaseCart(lines, async () => {
      throw new Error("network");
    }),
    /network/,
  );
  await assert.rejects(
    submitPurchaseCart(lines, async () => ({
      data: null,
      error: new Error("stock changed"),
    })),
    /stock changed/,
  );
  for (const data of [null, [], ["one"], ["one", "one"], ["one", ""]]) {
    await assert.rejects(
      submitPurchaseCart(lines, async () => ({ data, error: null })),
      /Unconfirmed/,
    );
  }
  assert.deepEqual(lines, before);
});

test("invalid cart never reaches RPC", async () => {
  let calls = 0;
  await assert.rejects(
    submitPurchaseCart([], async () => {
      calls++;
      return { data: [], error: null };
    }),
    /empty cart/,
  );
  assert.equal(calls, 0);
});
