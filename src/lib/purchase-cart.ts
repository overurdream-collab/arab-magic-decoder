export type CartLine = {
  offerId: string;
  name: string;
  price: number;
  stock: number;
  quantity: number;
};

export function putCartLine(lines: CartLine[], line: CartLine): CartLine[] {
  if (
    !line.offerId ||
    !Number.isFinite(line.price) ||
    line.price < 0 ||
    !Number.isInteger(line.quantity) ||
    line.quantity < 1 ||
    line.quantity > Math.min(20, line.stock) ||
    !Number.isInteger(line.stock)
  ) {
    throw new Error("invalid cart line");
  }
  const next = lines.filter((item) => item.offerId !== line.offerId);
  if (next.length >= 20) throw new Error("cart full");
  return lines.some((item) => item.offerId === line.offerId)
    ? lines.map((item) => (item.offerId === line.offerId ? { ...line } : item))
    : [...next, { ...line }];
}

export function removeCartLine(lines: CartLine[], offerId: string): CartLine[] {
  return lines.filter((line) => line.offerId !== offerId);
}

export function cartTotal(lines: CartLine[]): number {
  return lines.reduce((total, line) => total + line.price * line.quantity, 0);
}

export function batchArguments(lines: CartLine[]) {
  if (!lines.length) throw new Error("empty cart");
  let validated: CartLine[] = [];
  for (const line of lines) {
    if (validated.some((item) => item.offerId === line.offerId)) {
      throw new Error("duplicate offer");
    }
    validated = putCartLine(validated, line);
  }
  return {
    _offers: validated.map((line) => line.offerId),
    _quantities: validated.map((line) => line.quantity),
  };
}
