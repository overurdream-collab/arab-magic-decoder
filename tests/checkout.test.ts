import { test } from "node:test";
import assert from "node:assert/strict";
import { validateQuote, confirmationArguments, validateReceipt } from "../src/lib/checkout.ts";
const offer = "95000000-0000-4000-8000-000000000001";
const address = {
  id: "96000000-0000-4000-8000-000000000001",
  label: "المنزل",
  recipient: "عميل اختبار",
  phone: "777123456",
  city: "صنعاء",
  street: "شارع الاختبار",
  notes: "",
};
const cart = [{ offerId: offer, name: "cached name", price: 1, stock: 10, quantity: 2 }];
const quote = {
  lines: [{ offerId: offer, name: "server name", seller: "seller", price: 1000, quantity: 2 }],
  address,
  subtotal: 2000,
};
test("review uses server price and rejects mismatched items, quantities, totals and address", () => {
  assert.equal(validateQuote(quote, cart, address.id).subtotal, 2000);
  for (const invalid of [
    { ...quote, subtotal: 1 },
    { ...quote, lines: [] },
    { ...quote, lines: [{ ...quote.lines[0], quantity: 1 }] },
    { ...quote, lines: [{ ...quote.lines[0], price: -1 }] },
  ]) {
    assert.throws(() => validateQuote(invalid, cart, address.id));
  }
  assert.throws(() => validateQuote(quote, cart, "another-address"));
});
test("confirmation preserves reviewed price and address and uses the same token on retry", () => {
  const first = confirmationArguments(quote, "retry-token");
  assert.deepEqual(first, confirmationArguments(quote, "retry-token"));
  assert.deepEqual(first._prices, [1000]);
  assert.equal(first._expected_address.street, address.street);
});
test("malformed receipt cannot clear cart as if successfully submitted", () => {
  const receipt = {
    checkout_id: "97000000-0000-4000-8000-000000000001",
    request_ids: ["98000000-0000-4000-8000-000000000001"],
    subtotal: 2000,
    address,
  };
  assert.equal(validateReceipt(receipt, quote).length, 1);
  for (const invalid of [
    { ...receipt, request_ids: [] },
    { ...receipt, subtotal: 1 },
    { ...receipt, address: { ...address, city: "different" } },
  ])
    assert.throws(() => validateReceipt(invalid, quote));
});
