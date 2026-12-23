/** The decimals of `prices.parquet`. A whole number above 2^53 is text, so that it is not rounded. */
export const PRICES = [
  { id: 1, price: 12.35, total: 90071992547409.94, units: "9007199254740993", share: 0.12345678901234568 },
  { id: 2, price: -0.07, total: -1.1, units: -7, share: -2.5 },
  { id: 3, price: null, total: null, units: null, share: null },
];
