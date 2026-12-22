import { expect, test } from "vitest";
import { matchesMeaning, playableWordIds, selectedEntryIds } from "@/app/games/matchedEntries";
import { reserveGames } from "@/app/games/pickerPlan";

const library = {
  words: [
    { id: "group1", word: "bank", entryIds: ["sofa"], collectionEntries: { room: ["sofa"] } },
    { id: "group2", word: "bank", entryIds: ["money"], collectionEntries: { finance: ["money"] } },
    { id: "group3", word: "stoel", entryIds: ["chair", "seat"], collectionEntries: { room: ["chair"] } },
  ],
  collections: [{ id: "room", name: "Room" }, { id: "finance", name: "Finance" }],
} as const;

test("a chosen article cannot substitute a different meaning of an identically spelled word", () => {
  const ids = selectedEntryIds(library, {source: "words", words: ["group1"], collections: []});
  expect(matchesMeaning({}, {entryId: "sofa"}, ids)).toBe(true);
  expect(matchesMeaning({}, {entryId: "money"}, ids)).toBe(false);
  expect(matchesMeaning({}, undefined, ids)).toBe(false);
});

test("word coverage counts a partner and a matching meaning, never a homograph or unrelated question", () => {
  const bindings = { pair: { entryId: "sofa", partnerEntryId: "seat" }, other: { entryId: "money" } };
  expect(playableWordIds(library, ["pair", "absent"], bindings)).toEqual(new Set(["group1", "group3"]));
});

test("collection membership uses only its own meanings, including both ends of a pair", () => {
  const ids = selectedEntryIds(library, {source: "collections", words: [], collections: ["room"]});
  expect(ids).toEqual(new Set(["sofa", "chair"]));
  expect(matchesMeaning({partner: "stoel"}, {entryId: "sofa", partnerEntryId: "chair"}, ids)).toBe(true);
  expect(matchesMeaning({partner: "stoel"}, {entryId: "sofa", partnerEntryId: "seat"}, ids)).toBe(false);
  expect(matchesMeaning({partner: "stoel"}, {entryId: "sofa"}, ids)).toBe(false);
});

test("missing and cleared selections never expand to the full dictionary", () => {
  expect(selectedEntryIds(undefined, {source: "words", words: ["group1"], collections: []}).size).toBe(0);
  expect(selectedEntryIds(library, {source: "collections", words: ["group1"], collections: []}).size).toBe(0);
});

test("every selected game gets an independent question even if the first choice is shared", () => {
  const queues = [["verb", "alternative"], ["story"]];
  const key = (id: string) => id === "alternative" ? "past_plural" : "past_singular";
  expect(reserveGames(queues, key)).toEqual({ids: ["alternative", "story"], conflicts: []});
  expect(reserveGames([...queues].reverse(), key)).toEqual({ids: ["story", "alternative"], conflicts: []});
  expect(reserveGames([["verb"], ["story"]], key).conflicts).toEqual([1]);
});

test("pair bindings and pair skills fail closed if either selected endpoint is missing", () => {
  const pair = {entryId: "sofa", partnerEntryId: "chair"};
  for (const skill of ["synonym", "antonym"]) {
    expect(matchesMeaning({skill}, pair, new Set(["sofa"]))).toBe(false);
    expect(matchesMeaning({skill}, pair, new Set(["chair"]))).toBe(false);
    expect(matchesMeaning({skill}, {entryId: "sofa"}, new Set(["sofa"]))).toBe(false);
    expect(matchesMeaning({skill}, pair, new Set(["sofa", "chair"]))).toBe(true);
  }
});

test.each(["antonym", "synonym"])("learning either side keeps a visible %s pair, without expanding other questions", skill => {
  const visible = new Set(["first", "second", "other"]);
  const pair = {entryId: "first", partnerEntryId: "second"};
  for (const id of ["first", "second"]) {
    const learning = new Set([id]);
    expect(matchesMeaning({skill}, pair, visible, learning)).toBe(true);
    expect(matchesMeaning({skill}, pair, learning)).toBe(false);
    expect(matchesMeaning({skill}, pair, learning, learning)).toBe(false);
    expect(matchesMeaning({skill}, {entryId: id}, visible, learning)).toBe(false);
    expect(matchesMeaning({skill: "plural"}, {entryId: id}, visible, learning)).toBe(true);
    expect(matchesMeaning({skill: "plural"}, {entryId: "other"}, visible, learning)).toBe(false);
  }
  expect(matchesMeaning({skill}, pair, visible, new Set(["other"]))).toBe(false);
  expect(matchesMeaning({skill}, pair, visible, new Set())).toBe(false);
  expect(matchesMeaning({skill}, pair, visible, visible)).toBe(true);
});
