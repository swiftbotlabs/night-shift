/** Receipt tokens are printed on the paper receipt and used to look a tab up later. */
export function newReceiptToken() {
  return "rcpt_" + Math.random().toString(36).slice(2);
}
