import { test, expect } from "bun:test";
import { formatMinor, percentToBps } from "../src/lib/finance";
test("financial presentation preserves cents beyond JavaScript's safe integer boundary", () => {
  expect(formatMinor("900719925474099301")).toEndWith("٫٠١ ر.ي");
  expect(formatMinor("-900719925474099399")).toStartWith("−");
  expect(formatMinor("-900719925474099399")).toEndWith("٫٩٩ ر.ي");
  expect(formatMinor("0")).toEndWith("٫٠٠ ر.ي");
  expect(formatMinor("1250000")).toBe("١٢٬٥٠٠٫٠٠ ر.ي");
});
test("explicit percentages preserve basis points without inventing a default", () => {
  expect(percentToBps("7.50")).toBe(750);
  expect(percentToBps("٥.٢٥")).toBe(525);
  expect(percentToBps("٧٫٥٠")).toBe(750);
  expect(percentToBps("۷.۵")).toBe(750);
  expect(percentToBps("0")).toBe(0);
  expect(percentToBps("100")).toBe(10000);
  for (const invalid of ["", "-5", "100.01", "7.555", "1e2", "Infinity", "5%"])
    expect(() => percentToBps(invalid)).toThrow();
});
