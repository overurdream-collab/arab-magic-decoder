import { z } from "zod";
import { batchArguments, type CartLine } from "./purchase-cart";

export const addressSchema = z.object({
  id: z.string().uuid(),
  label: z.string(),
  recipient: z.string(),
  phone: z.string(),
  city: z.string(),
  street: z.string(),
  notes: z.string(),
});
export type DeliveryAddress = z.infer<typeof addressSchema>;
export const quoteSchema = z.object({
  lines: z
    .array(
      z.object({
        offerId: z.string().uuid(),
        quantity: z.number().int().min(1).max(20),
        price: z.number().positive().finite(),
        name: z.string(),
        seller: z.string(),
      }),
    )
    .min(1)
    .max(20),
  subtotal: z.number().positive().finite(),
  address: addressSchema,
});
export type CheckoutQuote = z.infer<typeof quoteSchema>;

export function validateQuote(value: unknown, lines: CartLine[], addressId: string): CheckoutQuote {
  const quote = quoteSchema.parse(value);
  const args = batchArguments(lines);
  if (
    quote.address.id !== addressId ||
    quote.lines.length !== args._offers.length ||
    quote.lines.some(
      (line, i) => line.offerId !== args._offers[i] || line.quantity !== args._quantities[i],
    ) ||
    Math.abs(
      quote.subtotal - quote.lines.reduce((sum, line) => sum + line.price * line.quantity, 0),
    ) > 0.005
  ) {
    throw new Error("Invalid checkout quote");
  }
  return quote;
}

export function confirmationArguments(quote: CheckoutQuote, submissionId: string) {
  return {
    _offers: quote.lines.map((line) => line.offerId),
    _quantities: quote.lines.map((line) => line.quantity),
    _address_id: quote.address.id,
    _prices: quote.lines.map((line) => line.price),
    _expected_address: quote.address,
    _submission_id: submissionId,
  };
}

export function validateReceipt(value: unknown, quote: CheckoutQuote): string[] {
  const result = z
    .object({
      checkout_id: z.string().uuid(),
      request_ids: z.array(z.string().uuid()),
      subtotal: z.number(),
      address: addressSchema,
    })
    .parse(value);
  if (
    result.request_ids.length !== quote.lines.length ||
    new Set(result.request_ids).size !== result.request_ids.length ||
    result.subtotal !== quote.subtotal ||
    JSON.stringify(result.address) !== JSON.stringify(quote.address)
  ) {
    throw new Error("Unconfirmed checkout response");
  }
  return result.request_ids;
}
