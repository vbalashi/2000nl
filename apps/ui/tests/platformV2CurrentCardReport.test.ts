import { describe, expect, test, vi } from "vitest";
import { performPlatformV2Lookup } from "@/lib/platform/platformV2LookupService";

const articleCases = (["current", "library"] as const).flatMap(reader =>
  (["missing", "null", "present"] as const).flatMap(revisionState =>
    (["ready", "shared-gap", "shared-prefix", "error", "throws"] as const).map(articleState => ({
      reader, revisionState, articleState, cardTypeId: "word-to-definition", browse: "allowed",
    })),
  ),
);
const exerciseCases = ["idiom:direct", "idiom:reverse", "translation:recall"].flatMap(cardTypeId =>
  ["allowed", "denied", "stale"].map(browse => ({
    reader: "current", revisionState: "present", articleState: "ready", cardTypeId, browse,
  })),
);

describe("report authority in projected cards", () => {
 const browseOnly = {reader: "verification", revisionState: "present", articleState: "ready", cardTypeId: "word-to-definition", browse: "allowed"};
 test.each([...articleCases, ...exerciseCases, browseOnly])(
  "$reader / $cardTypeId / $revisionState / $articleState / browse $browse",
  async ({reader, revisionState, articleState, cardTypeId, browse}) => {
    vi.stubEnv("PLATFORM_V2_ACTIONS_ENABLED", "1");
    const entryId = "75400000-0000-4000-8000-000000000001";
    const currentCard = {
      sessionId: "75400000-0000-4000-8000-000000000002",
      permitId: "75400000-0000-4000-8000-000000000003",
    };
    const identity = {
      entryId,
      headwordGroupId: "group-house",
      meaningOrdinal: 1,
      contentNodeBindings: [
        {
          contentNodeId: "definition",
          sourcePath: "raw.meanings[0].definition",
          kind: "definition",
          parentContentNodeId: null,
          sourceTextFingerprint: "fingerprint",
        },
      ],
    };
    const entry = {
      id: entryId,
      dictionary_id: "dictionary",
      language_code: "nl",
      headword: "huis",
      meaning_id: 1,
      part_of_speech: "zn",
      meanings_count: 99,
      raw: { meanings: [{ definition: "woning" }] },
      dictionary: {
        id: "dictionary",
        language_code: "nl",
        slug: "demo",
        name: "Demo",
        kind: articleState.startsWith("shared") ? "user" : "curated",
        visibility: "system",
        schema_key: "nl-example-v2",
        schema_version: 1,
      },
      platform_v2_identity: {
        ...identity,
        ...(revisionState === "missing"
          ? {}
          : {
              reportContentRevision:
                revisionState === "null" ? null : "a".repeat(64),
            }),
      },
    };
    const rpc = vi.fn(async (name: string) => {
      if (name === "read_current_training_entry_v1" || name === "read_platform_v2_library_group")
        return {
          data: {
            items: [entry],
            currentTarget: {
              ...currentCard,
              entryId,
              cardTypeId,
              ...(cardTypeId.includes(":") ? {targetId: "exercise-target"} : {}),
            },
            page: {},
          },
          error: null,
        };
      if (name === "read_platform_v2_training_group") {
        if (articleState === "throws") throw new Error("article transport failed");
        if (articleState === "error") return {data:null,error:{message:"unavailable"}};
        const shared=articleState.startsWith("shared");
        const kind=shared ? "user" : "curated";
        const first={...entry,dictionary:{...entry.dictionary,kind}};
        const second={...first,id:"sibling-entry",platform_v2_identity:{...identity,entryId:"sibling-entry",meaningOrdinal:articleState === "shared-gap" ? 3 : 2,reportContentRevision:null}};
        return {data:{items:[first,second],page:{selectedTierComplete:true,nextGroupCursor:null}},error:null};
      }
      if (name === "read_platform_v2_presentation_identity")
        return browse === "denied" ? {data:null,error:{message:"platform_v2_entry_not_accessible"}} : {
          data: {
            entries: [{ ...identity, reportContentRevision: (browse === "stale" ? "b" : "a").repeat(64) }],
          },
          error: null,
        };
      return { data: [], error: null };
    });
    const query: any = {
      select: () => query,
      eq: () => query,
      in: () => query,
      then: (resolve: any) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    const supabase = { rpc, from: () => query };
    try {
      const result = await performPlatformV2Lookup(
        {
          kind: "authenticated",
          omitLearningState: reader === "verification",
          auth: {
            user: { id: "owner" },
            principal: {
              authKind: "first_party",
              scopes: new Set(["platform:write"]),
            },
            supabase,
          } as any,
          service: { supabase } as any,
        },
        {
          entryId,
          contentLanguageCode: "nl",
          translationTargetLanguageCode: "ru",
          cardTypeId: "word-to-definition",
          intent: reader === "current" ? "training-review" : "dictionary-lookup",
        },
        undefined,
        reader === "current" ? currentCard : undefined,
      );
      expect(result.status, JSON.stringify(result.payload)).toBe(200);
      const payload = result.payload as any;
      expect(payload.groups).toHaveLength(1);
      expect(payload.groups[0].entries).toHaveLength(1);
      expect(payload.groups[0].entries[0].entryId).toBe(entryId);
      if (reader === "current") {
        expect(payload.groups[0].entries[0].meaningCount).toBe(articleState === "ready" ? 2 : undefined);
        expect(JSON.stringify(payload)).not.toContain("sibling-entry");
        expect(JSON.stringify(payload)).not.toContain('"meanings_count"');
        expect(JSON.stringify(payload)).not.toContain('"meaningCount":99');
        expect(rpc).toHaveBeenCalledWith("read_platform_v2_training_group", {
          p_user_id:"owner",p_entry_id:entryId,p_group_entry_bound:50,
        });
      } else {
        expect(rpc).not.toHaveBeenCalledWith("read_platform_v2_training_group", expect.anything());
      }
      expect(payload.groups[0].entries[0].reportContentRevision).toBe(
        revisionState === "null" || browse !== "allowed" ? null : "a".repeat(64),
      );
      expect(
        rpc.mock.calls.filter(
          ([name]) => name === "read_platform_v2_presentation_identity",
        ),
      ).toHaveLength(reader === "current" || revisionState === "missing" ? 1 : 0);
      const capabilities = payload.groups[0].entries[0].capabilities;
      const reports = capabilities.filter((cap: { actionId: string }) => cap.actionId === "report-content");
      if (revisionState === "null" || browse !== "allowed") {
        expect(reports).toEqual([]);
      } else {
        expect(reports).toContainEqual(expect.objectContaining({
          target: { kind: "content-node", entryId, contentNodeId: "definition", sourceTextFingerprint: "fingerprint" },
        }));
      }
      if (reader === "verification") {
        expect(rpc.mock.calls.map(([name]) => name)).not.toContain("get_meanings_learning_progress_v1");
        expect(rpc.mock.calls.map(([name]) => name)).not.toContain("get_platform_v2_card_states_for_entries");
        expect(payload.groups[0].entries[0].card).toBeNull();
      }
      if (cardTypeId.includes(":")) {
        expect(capabilities.map((cap: { actionId: string }) => cap.actionId)).not.toContain("start-learning");
        expect(capabilities.every((cap: { target: { kind: string } }) => cap.target.kind !== "sense-card")).toBe(true);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

});
