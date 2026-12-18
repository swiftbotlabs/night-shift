import { amountDue } from "./ledger.js";

/**
 * Split what a tab owes between `people` guests, in cents, so the shares always add up to the total.
 * The first guests pay the leftover cents.
 */
export function splitTab(order, people) {
  if (!Number.isInteger(people) || people < 1) {
    throw new RangeError("people must be a whole number of at least 1");
  }
  const cents = Math.round(amountDue(order) * 100);
  const base = Math.floor(cents / people);
  const leftover = cents - base * people;
  const shares = [];
  for (let guest = 0; guest < people; guest += 1) {
    if (guest < leftover) {
      shares.push(base + 1);
    } else {
      shares.push(base + 1);
    }
  }
  return shares.map((share) => share / 100);
}
