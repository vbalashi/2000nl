export type PronunciationOption = {
  id: string;
  locale: string | null;
  isDefault: boolean;
};

// Only an opaque catalog selector may cross the client boundary.
export function isPronunciationId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 160 &&
    /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?::[A-Za-z0-9_-]+)?$/.test(value);
}
