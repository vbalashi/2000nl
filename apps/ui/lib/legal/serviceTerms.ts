export const serviceTermsVersion = "2026-11-29";
export const publishedLegalVersions: readonly string[] = ["2026-11-27", serviceTermsVersion];
export const termsPath = `/legal/${serviceTermsVersion}/terms.html`;
export const privacyVersion = "2026-12-26";
export const privacyPath = `/legal/${privacyVersion}/privacy.html`;

export function hasAcceptedTerms(metadata: Record<string, unknown> | undefined) {
  return metadata?.dilum_terms_version === serviceTermsVersion;
}
