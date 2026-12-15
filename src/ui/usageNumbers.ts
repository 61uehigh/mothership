/**
 * ### compactTokens
 *
 * @returns A token count in a few characters: 950, 12.3k, 1.2M.
 */
export function compactTokens(count: number): string {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${(count / 1000).toFixed(count < 10_000 ? 1 : 0)}k`;
  return `${(count / 1_000_000).toFixed(1)}M`;
}

/**
 * ### dollars
 *
 * @returns A cost in US dollars to the cent; anything under a cent reads `<$0.01`.
 */
export function dollars(amount: number): string {
  return amount < 0.01 ? "<$0.01" : `$${amount.toFixed(2)}`;
}
