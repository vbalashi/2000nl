/** Leave the first and last 24 CSS pixels for system navigation, even if the
 * browser delivers the whole gesture to a card instead of a touchcancel. */
export function startsAtNavigationEdge(clientX: number) {
  const edge = 24;
  return clientX <= edge || clientX >= window.innerWidth - edge;
}
