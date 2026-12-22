export const sessionLengths = [5, 10, 15, 20, 25] as const;
export type SessionLength = typeof sessionLengths[number];
export const defaultSessionLength: SessionLength = 15;

export function parseSessionLength(value: unknown): SessionLength {
  return sessionLengths.find(length => length === value) ?? defaultSessionLength;
}
