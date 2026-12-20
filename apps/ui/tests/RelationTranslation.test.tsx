import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { RelationDefinitions } from "@/components/practice/article/ArticleLayout";
import { RelationTargets, RelationTranslation } from "@/components/practice/article/RelationTranslation";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/platform/platformV2LibraryClient", () => ({ fetchPlatformV2LibraryGroups: read }));
vi.mock("@/components/practice/article/ArticleContent", () => ({
  ArticleTranslation: ({ visible, text }: { visible: boolean; text: string }) => visible ? <p>{text}</p> : null,
}));

function Reader() {
  const definitions = React.useContext(RelationDefinitions);
  return <>{[...definitions.values()].map(text => <p key={text}>{text}</p>)}
    {["one", "two", "other"].map(entryId => <RelationTranslation key={entryId} entryId={entryId} groupId="group"/>)}</>;
}

test("only exact accessible targets supply definitions and current translations", async () => {
  const relations = ["one", "two", "other"].map((targetEntryId, index) => ({
    kind: "synonym", text: index === 2 ? "another" : "same", targetEntryId, targetHeadwordGroupId: "group",
  }));
  function view(visible: boolean) {
    return <RelationTargets contentLanguage="nl" translationLanguage="ru" visible={visible}
      relations={[...relations, { kind:"synonym", text:"untargeted" }]}>
      <Reader/>
    </RelationTargets>;
  }
  function entry(entryId: string) {
    return { kind: "sense-card", entryId, summaryContentNodeId: "summary",
      contentNodes: [{ kind: "definition", contentNodeId: "summary", text: "definition " + entryId }],
      translation: { entryId, status: "ready", isFresh: entryId !== "two", targetLanguageCode: "ru", text: "translation " + entryId } };
  }
  read.mockResolvedValue([
    { headwordGroupId: "group", entries: [entry("two"), entry("one"), entry("unrequested")] },
    { headwordGroupId: "wrong", entries: [entry("other")] },
  ]);
  const { rerender } = render(view(false));
  expect(await screen.findByText("definition two")).toBeTruthy();
  expect(screen.getByText("definition one")).toBeTruthy();
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ entryIds:["one","two"], translationTargetLanguageCode:undefined }));
  expect(screen.queryByText(/translation/)).toBeNull();
  rerender(view(true));
  expect(await screen.findByText("translation one")).toBeTruthy();
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ entryIds:["one","two","other"], translationTargetLanguageCode:"ru" }));
  expect(screen.queryByText("translation two")).toBeNull();
  expect(screen.queryByText(/other|unrequested/)).toBeNull();
  rerender(view(false));
  expect(screen.queryByText(/translation/)).toBeNull();
});
