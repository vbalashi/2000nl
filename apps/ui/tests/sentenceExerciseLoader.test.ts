const currentRead=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/platform/trainingCurrentCardClient",()=>({readCurrentTrainingCard:currentRead}));
import { beforeEach, expect, test, vi } from "vitest";
import { loadSentenceExerciseContent, prepareSentenceExerciseTranslation } from "@/lib/training/sentenceExerciseLoader";
import {
  fetchPlatformV2LibraryGroup,
  requestPlatformV2LibraryTranslation,
} from "@/lib/platform/platformV2LibraryClient";
import { goedGroup } from "./platformV2IdiomHierarchyFixture";

vi.mock("@/lib/platform/platformV2LibraryClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/platform/platformV2LibraryClient")>();
  return {
    ...original,
    fetchPlatformV2LibraryGroup: vi.fn(),
    requestPlatformV2LibraryTranslation: vi.fn(),
  };
});

const entryId = "entry-goed";
const contentNodeId = "idiom-example-goed";

beforeEach(() => {
  vi.clearAllMocks();
});

test("sentence lookahead reuses an exact ready translation without generation", async () => {
  const group = structuredClone(goedGroup);
  const entry = group.entries.find(
    (item) => item.kind === "sense-card" && item.entryId === entryId,
  );
  if (!entry || entry.kind !== "sense-card") throw new Error("fixture sense missing");
  const sentence = entry.contentNodes.find(
    (node) => node.contentNodeId === contentNodeId,
  )!;
  sentence.translations = [{
    translationId: "translation-ready",
    targetLanguageCode: "ru",
    status: "ready",
    text: "Готовый перевод.",
    sourceTextFingerprint: sentence.sourceTextFingerprint,
    translationPolicyVersion: "v1",
  }];
  vi.mocked(fetchPlatformV2LibraryGroup).mockResolvedValue(group);

  await expect(prepareSentenceExerciseTranslation({
    entryId, contentNodeId, contentLanguageCode: "nl",
    translationTargetLanguageCode: "ru",
  })).resolves.toEqual({ state: "ready" });
  expect(requestPlatformV2LibraryTranslation).not.toHaveBeenCalled();
});

test("sentence lookahead requests a missing translation for only that member entry", async () => {
  const group = structuredClone(goedGroup);
  const entry = group.entries.find(
    (item) => item.kind === "sense-card" && item.entryId === entryId,
  );
  if (!entry || entry.kind !== "sense-card") throw new Error("fixture sense missing");
  const sentence = entry.contentNodes.find(
    (node) => node.contentNodeId === contentNodeId,
  )!;
  sentence.translations = [];
  entry.capabilities = [
    ...(entry.capabilities ?? []),
    {
      actionId: "request-translation" as const,
      elementId: "translate-entry-goed",
      messageKey: "senseCard.translation.request",
      target: { kind: "entry" as const, entryId, contentRevision: entry.contentRevision },
      targetLanguageCode: "ru",
    },
  ];
  vi.mocked(fetchPlatformV2LibraryGroup).mockResolvedValue(group);
  vi.mocked(requestPlatformV2LibraryTranslation).mockResolvedValue("ready");

  await expect(prepareSentenceExerciseTranslation({
    entryId, contentNodeId, contentLanguageCode: "nl",
    translationTargetLanguageCode: "ru",
  })).resolves.toEqual({ state: "ready" });
  expect(requestPlatformV2LibraryTranslation).toHaveBeenCalledTimes(1);
  expect(requestPlatformV2LibraryTranslation).toHaveBeenCalledWith({
    entryId,
    targetLanguageCode: "ru",
    background: true,
  });
});


test.each(["missing", "ready"] as const)("reserved sentence with %s exact translation does not request generation for the entry", async (status) => {
  const group = structuredClone(goedGroup);
  const entry = group.entries.find(item => item.kind === "sense-card" && item.entryId === entryId);
  if (!entry || entry.kind !== "sense-card") throw new Error("fixture sense missing");
  const sentence = entry.contentNodes.find(node => node.contentNodeId === contentNodeId)!;
  sentence.translations = status === "missing" ? [] : [{
    translationId: "translation-ready",
    targetLanguageCode: "ru",
    status: "ready",
    text: "Готовый перевод.",
    sourceTextFingerprint: sentence.sourceTextFingerprint,
    translationPolicyVersion: "v1",
  }];
  entry.capabilities = [{
    actionId: "request-translation", elementId: "translate", messageKey: "senseCard.translation.request",
    target: { kind: "entry", entryId, contentRevision: entry.contentRevision }, targetLanguageCode: "ru",
  }];
  vi.mocked(fetchPlatformV2LibraryGroup).mockResolvedValue(group);
  const input = {
    candidate: { entryId, contentNodeId, sourceTextFingerprint: sentence.sourceTextFingerprint },
    contentLanguageCode: "nl", translationTargetLanguageCode: "ru",
  };

  await expect(loadSentenceExerciseContent({ ...input, readOnly: true })).resolves.toMatchObject(
    status === "ready" ? { state: "ready", content: { sentence } } : { state: "translation-pending" },
  );
  expect(requestPlatformV2LibraryTranslation).not.toHaveBeenCalled();
  vi.mocked(requestPlatformV2LibraryTranslation).mockResolvedValue("pending");
  await expect(loadSentenceExerciseContent(input)).resolves.toEqual({ state: "translation-pending" });
  expect(requestPlatformV2LibraryTranslation).toHaveBeenCalledOnce();
});

test.each(["failed", "pending"] as const)("sentence preparation preserves %s instead of pretending a failure is pending", async (result) => {
  const group = structuredClone(goedGroup);
  const entry = group.entries.find(item => item.kind === "sense-card" && item.entryId === entryId)!;
  if (entry.kind !== "sense-card") throw new Error("fixture sense missing");
  const sentence = entry.contentNodes.find(node => node.contentNodeId === contentNodeId)!;
  sentence.translations = [];
  entry.capabilities = [{ actionId: "request-translation", elementId: "translate", messageKey: "senseCard.translation.request", target: {kind: "entry", entryId, contentRevision: entry.contentRevision}, targetLanguageCode: "ru" }];
  vi.mocked(fetchPlatformV2LibraryGroup).mockResolvedValue(group);
  vi.mocked(requestPlatformV2LibraryTranslation).mockResolvedValue(result);
  const input = {entryId, contentNodeId, contentLanguageCode: "nl", translationTargetLanguageCode: "ru"};
  const expected = {state: result === "failed" ? "translation-unavailable" : "translation-pending"};
  await expect(prepareSentenceExerciseTranslation(input)).resolves.toEqual(expected);
  await expect(loadSentenceExerciseContent({...input, candidate: {entryId, contentNodeId, sourceTextFingerprint: sentence.sourceTextFingerprint}})).resolves.toEqual(expected);
});

test("current sentence content reads only its explicit permit; future preparation stays on ordinary access",async()=>{
 const group=structuredClone(goedGroup);
 const entry=group.entries.find(item=>item.kind==="sense-card"&&item.entryId===entryId)!;
 if(entry.kind!=="sense-card")throw new Error("sense required");
 const node=entry.contentNodes.find(item=>item.contentNodeId===contentNodeId)!;
 node.translations=[{translationId:"translated",targetLanguageCode:"ru",status:"ready",text:"Готовый перевод.",sourceTextFingerprint:node.sourceTextFingerprint,translationPolicyVersion:"v1"}];
 entry.capabilities=[];
 currentRead.mockReset().mockResolvedValue({groups:[group]});
 const currentCard={sessionId:"run",permitId:"75300000-0000-4000-8000-000000000001"};
 const result=await loadSentenceExerciseContent({userId:"owner",currentCard,candidate:{entryId,contentNodeId,sourceTextFingerprint:node.sourceTextFingerprint},contentLanguageCode:"nl",translationTargetLanguageCode:"ru"});
 expect(result.state).toBe("ready");expect(fetchPlatformV2LibraryGroup).not.toHaveBeenCalled();expect(currentRead).toHaveBeenCalledOnce();
 currentRead.mockClear();vi.mocked(fetchPlatformV2LibraryGroup).mockResolvedValue(group);
 await prepareSentenceExerciseTranslation({entryId,contentNodeId,contentLanguageCode:"nl",translationTargetLanguageCode:"ru"});
 expect(fetchPlatformV2LibraryGroup).toHaveBeenCalledOnce();expect(currentRead).not.toHaveBeenCalled();
});
