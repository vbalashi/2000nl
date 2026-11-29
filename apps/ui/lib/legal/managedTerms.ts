import "server-only";

export function managedTermsEnabled() {
  return Boolean(process.env.DILUM_SERVICE_TERMS_DIR) &&
    (process.env.DEPLOYMENT_ENV === "staging" || process.env.DILUM_SERVICE_TERMS_ENABLED === "true");
}

/** Public policy availability is independent of requiring account acceptance. */
export function publicLegalEnabled() {
  return managedTermsEnabled() || (Boolean(process.env.DILUM_SERVICE_TERMS_DIR) &&
    process.env.DEPLOYMENT_ENV === "production" && process.env.DILUM_LEGAL_PUBLIC_ENABLED === "true");
}
