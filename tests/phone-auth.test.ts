import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePhone } from "../src/lib/phone-auth.ts";
test("phone normalization keeps country code and Arabic digits without guessing account identity", () => {
  assert.equal(normalizePhone(" +٩٦٧ (٧٧٧) ١٢٣-٤٥٦ "), "+967777123456");
  assert.equal(normalizePhone("+۹۶۷۷۷۷۱۲۳۴۵۶"), "+967777123456");
  for (const value of ["777123456", "+0123456789", "+967<script>", "+123", "+1234567890123456"])
    assert.throws(() => normalizePhone(value));
});
