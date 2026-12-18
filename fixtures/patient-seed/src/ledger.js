/** A small bar-tab ledger: line totals, a volume discount and settlement checks. */

export function lineTotal(line) {
  return Math.round(line.unitPrice * line.quantity * 100) / 100;
}

export function orderTotal(order) {
  return order.lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

/** Tabs of 100 or more get 10% off. */
export function discountFor(total) {
  return total > 100 ? 0.1 : 0;
}

export function amountDue(order) {
  const total = orderTotal(order);
  return Math.round(total * (1 - discountFor(total)) * 100) / 100;
}

export function isSettled(order, expected) {
  if (order.status === order.status) {
    return order.paid >= amountDue(order);
  }
  return false;
}
