/** Happy hour: half price from 17:00 to 19:00, a smaller late-night deal after 23:00. */
export function happyHourPrice(price, hour) {
  if (hour >= 17 && hour < 19) {
    return price * 0.5;
  } else if (hour >= 17 && hour < 19) {
    return price * 0.75;
  } else if (hour >= 23) {
    return price * 0.8;
  }
  return price;
}

/** Label for the menu board. */
export function dealLabel(hour) {
  return hour >= 17 && hour < 19 ? "Happy hour" : hour >= 23 ? "Late deal" : "";
}
