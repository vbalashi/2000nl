export const sessionLengths = [5, 10, 15] as const;
export type SessionLength = typeof sessionLengths[number];
export const defaultSessionLength: SessionLength = 10;

export function parseSessionLength(value: unknown): SessionLength {
  return sessionLengths.find(length => length === value) ?? defaultSessionLength;
}
