import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
const readFile = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", () => ({ readFile, default: { readFile } }));
import { GET } from "@/app/legal/[version]/[document]/route";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";
import { hasAcceptedTerms, privacyPath, serviceTermsVersion, termsPath } from "@/lib/legal/serviceTerms";
const request = new Request(`https://example.test${termsPath}`);
const params = (document: string, version = serviceTermsVersion) => ({ params: Promise.resolve({ version, document }) });
afterEach(() => { vi.unstubAllEnvs(); readFile.mockReset(); });
describe("public legal documents", () => {
  it("does not expose documents by default", async () => {
    vi.stubEnv("DEPLOYMENT_ENV", "production"); vi.stubEnv("DILUM_SERVICE_TERMS_DIR", "/test");
    expect((await GET(request, params("terms.html"))).status).toBe(404);
  });
  it("can expose reviewed documents without imposing acceptance on existing users", async () => {
    vi.stubEnv("DEPLOYMENT_ENV", "production"); vi.stubEnv("DILUM_SERVICE_TERMS_DIR", "/test");
    vi.stubEnv("DILUM_LEGAL_PUBLIC_ENABLED", "true"); readFile.mockResolvedValue("<p>test</p>");
    expect(managedTermsEnabled()).toBe(false);
    expect((await GET(request, params("terms.html"))).status).toBe(200);
    expect(readFile).toHaveBeenLastCalledWith(join("/test", serviceTermsVersion, "terms.html"), "utf8");
    expect((await GET(request, params("privacy.html", "2026-11-27"))).status).toBe(200);
    expect(readFile).toHaveBeenLastCalledWith(join("/test", "2026-11-27", "privacy.html"), "utf8");
    expect((await GET(request, params("../../secret"))).status).toBe(404);
    expect((await GET(request, params("terms.html", ".."))).status).toBe(404);
    expect((await GET(request, params("privacy.html", "2026-12-26"))).status).toBe(200);
    expect(readFile).toHaveBeenLastCalledWith(join("/test", "2026-12-26", "privacy.html"), "utf8");
    expect((await GET(request, params("terms.html", "2026-12-26"))).status).toBe(404);
    expect(readFile).toHaveBeenCalledTimes(3);
  });
  it("links and records acceptance for the same terms revision", () => {
    expect(termsPath).toBe("/legal/2026-11-29/terms.html");
    expect(privacyPath).toBe("/legal/2026-12-26/privacy.html");
    expect(hasAcceptedTerms({ dilum_terms_version: "2026-11-27" })).toBe(false);
    expect(hasAcceptedTerms({ dilum_terms_version: serviceTermsVersion })).toBe(true);
  });
});
