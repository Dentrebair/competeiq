/**
 * What somebody typed as an amount of money, or null when it is not one. Reads "1,299" as
 * thousands and "12,50" as a decimal, because both are how people write prices.
 */
export function parseAmount(text: string): number | null {
  const bare = text.replace(/[\s\p{Sc}]/gu, "");
  if (!bare) return null;
  const plain = /^\d+,\d{1,2}$/.test(bare) ? bare.replace(",", ".") : bare.replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^\d*\.?\d+$/.test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) && value <= 10_000_000 ? value : null;
}

/** An amount as it goes back into a box. */
export const amountText = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));
