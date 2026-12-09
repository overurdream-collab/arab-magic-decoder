import { batchArguments, type CartLine } from "./purchase-cart.ts";

type BatchArgs = ReturnType<typeof batchArguments>;
type BatchResult = { data: string[] | null; error: unknown };

/** RPC returns IDs in server order, not cart order. Never infer offer-to-ID mapping. */
export async function submitPurchaseCart(
  lines: CartLine[],
  rpc: (args: BatchArgs) => PromiseLike<BatchResult>,
): Promise<string[]> {
  const args = batchArguments(lines);
  const { data, error } = await rpc(args);
  if (error) throw error;
  if (
    !Array.isArray(data) ||
    data.length !== args._offers.length ||
    data.some((id) => typeof id !== "string" || !id) ||
    new Set(data).size !== data.length
  ) {
    throw new Error("Unconfirmed batch response; check existing requests before retrying");
  }
  return [...data];
}
