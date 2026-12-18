/** Find open tabs by the guest name written on them. */

const GUEST_NAME = /^([a-zA-Z]+\s?)*$/;

export function isGuestName(text) {
  return GUEST_NAME.test(text);
}

export function findTabs(tabs, name) {
  if (!isGuestName(name)) {
    return [];
  }
  const wanted = name.trim().toLowerCase();
  return tabs.filter((tab) => tab.status === "open" && tab.guest.toLowerCase() === wanted);
}
