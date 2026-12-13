/** @vitest-environment node */
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/platform/v1/clarify-selection/route";

const dictionaryId = "68100000-0000-4000-8000-000000000011";
const excluded = "68100000-0000-4000-8000-000000000012";
const { rpc, eligible } = vi.hoisted(() => ({
  rpc: vi.fn(),
  eligible: vi.fn(),
}));
vi.mock("@/lib/platform/serverSupabase", () => ({
  getPlatformServiceSupabase: () => ({ supabase: { rpc } }),
  jsonNoStore: (data: unknown, status = 200) => Response.json(data, { status }),
  platformCorsPreflight: vi.fn(),
  withPlatformCors: (_: Request, response: Response) => response,
}));
vi.mock("@/lib/platform/assistantAccess", () => ({
  withSelectionAllowance: (_: Request, work: (auth: unknown) => Response) =>
    work({ user: { id: "learner" } }),
}));
vi.mock("@/app/api/library/card-assistant/dictionarySearch", () => ({
  selectableDictionaries: eligible,
}));
vi.mock("@/lib/translation/translationProvider", () => ({
  loadTranslationConfigFromEnv: () => ({
    apiKeys: { openai: "fake" },
    apiUrls: { openai: "https://fixture.invalid/v1" },
    models: { openai: "gpt-6-luna" },
  }),
}));
const request = (dictionaryIds: string[]) =>
  new NextRequest("http://localhost/api/platform/v1/clarify-selection", {
    method: "POST",
    body: JSON.stringify({
      selection: "bijzonders",
      contextText: "Iets bijzonders.",
      languageCode: "nl",
      dictionaryIds,
    }),
  });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it("offers only search_library, enforces the account and returns the verified meaning", async () => {
  eligible.mockResolvedValue([{ id: excluded }, { id: dictionaryId }]);
  rpc.mockReturnValue({
    abortSignal: async () => ({
      data: {
        groups: [
          {
            items: [
              {
                entry: {
                  id: "meaning2",
                  headword: "bijzonder",
                  summaryDefinition: "Speciaal.",
                },
                dictionary: { id: dictionaryId, name: "Demo" },
              },
            ],
            page: { hasMore: false },
          },
        ],
      },
    }),
  });
  const answer = (message: object) => Response.json({ choices: [{ message }] });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      answer({
        tool_calls: [
          {
            id: "s",
            type: "function",
            function: {
              name: "search_library",
              arguments: '{"query":"bijzonder"}',
            },
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      answer({
        content: JSON.stringify({
          choices: [
            {
              headword: "bijzonder",
              surface: "bijzonders",
              explanation: "Na iets komt hier een -s.",
              entryIds: ["meaning2"],
            },
          ],
        }),
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  const response = await POST(request([dictionaryId]));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    dictionaryIds: [dictionaryId],
    choices: [{ entryId: "meaning2", dictionaryId, dictionaryName: "Demo" }],
  });
  expect(rpc).toHaveBeenCalledWith(
    "search_library_category_v1",
    expect.objectContaining({
      p_user_id: "learner",
      p_dictionary_ids: [dictionaryId],
      p_language_code: "nl",
      p_query: "bijzonder",
    }),
  );
  const call = JSON.parse(fetcher.mock.calls[0][1].body);
  expect(
    call.tools.map(
      (tool: { function: { name: string } }) => tool.function.name,
    ),
  ).toEqual(["search_library"]);
  expect(call.reasoning_effort).toBe("none");
  expect(
    JSON.parse(fetcher.mock.calls[1][1].body).messages.at(-1).content,
  ).toContain("meaning2");
});
it("rejects empty and revoked scopes before provider use", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  eligible.mockResolvedValue([{ id: dictionaryId }]);
  expect((await POST(request([]))).status).toBe(400);
  expect((await POST(request([excluded]))).status).toBe(409);
  expect(fetcher).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
