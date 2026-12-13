/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { clarifySelection } from "@/lib/platform/clarifySelection";

const input = {
  selection: "bijzonders",
  languageCode: "nl",
  contextText: "Iets heel bijzonders.",
};
const hit = {
  entryId: "e1",
  dictionaryId: "d1",
  dictionary: "One",
  word: "bijzonder",
  definition: "Speciaal.",
};
const page = { hits: [hit], cursor: null, hasMore: false, incomplete: false };
const tool = {
  tool_calls: [
    {
      id: "s1",
      function: {
        name: "search_library",
        arguments: JSON.stringify({ query: "bijzonder" }),
      },
    },
  ],
};
const choice = {
  headword: "bijzonder",
  surface: "bijzonders",
  explanation: "Na iets komt hier een -s.",
};
const response = (entryIds: string[]) =>
  vi
    .fn()
    .mockResolvedValueOnce(tool)
    .mockResolvedValueOnce({
      content: JSON.stringify({ choices: [{ ...choice, entryIds }] }),
    });

it("uses the first eligible dictionary only for equivalent senses, including later pages", async () => {
  const search = vi
    .fn()
    .mockResolvedValueOnce({ ...page, hasMore: true, cursor: "next" })
    .mockResolvedValueOnce({
      ...page,
      hits: [{ ...hit, dictionaryId: "d2", entryId: "e2" }],
    });
  const result = await clarifySelection(
    input,
    ["d2", "d1"],
    search,
    response(["e1", "e2"]),
  );
  expect(result).toMatchObject([
    { ...choice, dictionaryId: "d2", entryId: "e2" },
  ]);
  expect(search).toHaveBeenLastCalledWith(
    "bijzonder",
    "headwords",
    true,
    undefined,
    "next",
  );
});
it("offers an unsaved lemma only after a complete search", async () => {
  expect(
    await clarifySelection(
      input,
      ["d1"],
      vi.fn().mockResolvedValue({ ...page, hits: [] }),
      response([]),
    ),
  ).toEqual([{ ...choice, reviewedEntryIds: [] }]);
});
it.each([
  [page, ["invented"]],
  [{ ...page, incomplete: true }, []],
  [{ ...page, hasMore: true }, []],
  [{ ...page, hits: [{ ...hit, dictionaryId: "disabled" }] }, ["e1"]],
  [new Response(null, { status: 503 }), []],
] as const)(
  "fails closed on invalid or incomplete evidence %j",
  async (result, ids) => {
    await expect(
      clarifySelection(
        input,
        ["d1"],
        vi.fn().mockResolvedValue(result),
        response([...ids]),
      ),
    ).rejects.toThrow();
  },
);
it("does not accept an unchecked lemma", async () => {
  await expect(
    clarifySelection(
      input,
      ["d1"],
      vi.fn(),
      vi.fn().mockResolvedValue({
        content: JSON.stringify({ choices: [{ ...choice, entryIds: [] }] }),
      }),
    ),
  ).rejects.toThrow();
});

it("does not let an incomplete exploratory query block a different verified lemma", async () => {
  const unrelated = { tool_calls: [{ id: "s0", function: { name: "search_library",
    arguments: JSON.stringify({ query: "iets", group: "examples" }) } }] };
  const complete = vi.fn().mockResolvedValueOnce(unrelated).mockResolvedValueOnce(tool)
    .mockResolvedValueOnce({ content: JSON.stringify({ choices: [{ ...choice, entryIds: [] }] }) });
  const search = vi.fn().mockResolvedValueOnce({ ...page, incomplete: true, hits: [] })
    .mockResolvedValueOnce({ ...page, hits: [] });
  expect(await clarifySelection(input, ["d1"], search, complete))
    .toEqual([{ ...choice, reviewedEntryIds: [] }]);
});

it("explains an omitted conjunction without changing the verified sense", async () => {
  const complete = vi.fn().mockResolvedValueOnce(tool)
    .mockResolvedValueOnce({ content: JSON.stringify({ choices: [
      { ...choice, surface: "bijzonder mooi", entryIds: ["e1"], explanation: "Bijzonder versterkt mooi." },
    ] }) })
    .mockResolvedValueOnce({ content: JSON.stringify({ reason: "Maar verbindt de zinsdelen." }) });
  const result = await clarifySelection({ ...input, selection: "maar bijzonder", contextText: "Klein maar bijzonder mooi." },
    ["d1"], vi.fn().mockResolvedValue(page), complete);
  expect(result[0]).toMatchObject({ entryId: "e1", surface: "bijzonder mooi",
    explanation: "Maar verbindt de zinsdelen. Bijzonder versterkt mooi." });
});

it("keeps the modifier and its complement together after a coordinating conjunction", async () => {
  const complete = vi.fn().mockResolvedValueOnce(tool).mockResolvedValueOnce({
    content: JSON.stringify({ choices: [{ ...choice, surface: "maar bijzonder mooi",
      boundaryReason: "Maar geeft een tegenstelling aan.", entryIds: ["e1"] }] }),
  });
  const result = await clarifySelection({ ...input, selection: "maar bijzonder", contextText: "Klein, maar bijzonder mooi." },
    ["d1"], vi.fn().mockResolvedValue(page), complete);
  expect(result[0]).toMatchObject({ surface: "bijzonder mooi", headword: "bijzonder", entryId: "e1" });
});
