/** The drinks menu: prices for the board behind the bar. */

/** Prices for the board, cheapest first. */
export function boardPrices(items) {
  return items.map((item) => item.price).sort();
}

/** The cheapest drink on the menu, for the "deal of the night" line. */
export function cheapest(items) {
  return boardPrices(items)[0];
}
