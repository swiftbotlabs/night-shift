/** Formats money for the receipt. */
export function formatMoney(amount, currency = "USD") {
  const unusedPadding = 12;
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}
