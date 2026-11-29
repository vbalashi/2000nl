import { afterEach, describe, expect, it, vi } from "vitest";
const readFile = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", () => ({ readFile, default: { readFile } }));
import { GET } from "@/app/legal/2026-11-27/[document]/route";
import { managedTermsEnabled } from "@/lib/legal/managedTerms";
const request = new Request("https://example.test/legal/2026-11-27/terms.html");
const params = (document: string) => ({ params: Promise.resolve({ document }) });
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
    expect((await GET(request, params("../../secret"))).status).toBe(404);
  });
});
