/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { discussCaption, validDiscussion } from "@/lib/platform/captionDiscussion";

const clip = {
  videoId: "abcdefghijk", startMs: 2000, language: "nl", locale: "ru" as const,
  before: ["Wij zitten in het park."], caption: "De bank is leeg.", selection: "bank", after: [],
};
const followUp = { history: [], question: "Другие значения?", explanation: "Здесь говорят о скамейке." };
const reply = { content: JSON.stringify({ message: "Это скамейка." }) };

it("validates the public clip and private history bounds", () => {
  expect(validDiscussion({ clip })).toBe(true);
  expect(validDiscussion({ clip, followUp })).toBe(true);
  expect(validDiscussion({ clip: { ...clip, question: "private" } })).toBe(false);
  expect(validDiscussion({ clip: { ...clip, before: Array(11).fill("a") } })).toBe(false);
  expect(validDiscussion({ clip, followUp: { ...followUp, question: "" } })).toBe(false);
  expect(validDiscussion({ clip, followUp: { ...followUp, history: [null] } })).toBe(false);
});

it("allows no account tools or history for reusable explanations and requests the interface language", async () => {
  const complete = vi.fn().mockResolvedValue(reply);
  const search = vi.fn();
  expect(await discussCaption({ clip }, complete, search)).toBe("Это скамейка.");
  expect(complete.mock.calls[0][0][0].content).toContain("Russian");
  expect(JSON.parse(complete.mock.calls[0][0][1].content)).toEqual({ clip });
  expect(complete.mock.calls[0][1]).toBe("off");
  expect(search).not.toHaveBeenCalled();
});

it("corrects a Dutch answer in Russian mode and rejects it if the retry still fails", async () => {
  const dutch = { content: JSON.stringify({ message: "Dit is een bank." }) };
  const complete = vi.fn().mockResolvedValueOnce(dutch).mockResolvedValueOnce(reply);
  expect(await discussCaption({ clip }, complete)).toBe("Это скамейка.");
  await expect(discussCaption({ clip }, vi.fn().mockResolvedValue(dutch))).rejects.toThrow("wrong_language");
});

it("supports one optional dictionary call on follow-ups and fails closed on unknown tools", async () => {
  const tool = { id: "s1", function: { name: "search_library", arguments: JSON.stringify({ query: "bank" }) } };
  const complete = vi.fn().mockResolvedValueOnce({ tool_calls: [tool] }).mockResolvedValueOnce(reply);
  const search = vi.fn().mockResolvedValue([{ word: "bank", definition: "Meubel." }]);
  await discussCaption({ clip, followUp }, complete, search);
  expect(search).toHaveBeenCalledWith("bank");
  expect(complete.mock.calls[1][0].at(-1).content).toContain("Meubel.");
  expect(complete.mock.calls[1][1]).toBe("off");
  const invalid = vi.fn().mockResolvedValue({ tool_calls: [{ ...tool, function: { name: "write" } }] });
  await expect(discussCaption({ clip, followUp }, invalid, search)).rejects.toThrow("invalid_tool");
  expect(search).toHaveBeenCalledTimes(1);
});
