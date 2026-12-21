import { lexicalTranslationFields } from "@/lib/translation/lexicalTranslation";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  contentFingerprint,
  normalizeDictionaryContent,
} from "@/lib/platform/projections/dictionaryContent";
import { ordinaryTranslationPolicyVersion } from "@/lib/translation/translationPolicy";
import { isPlatformLookupV2Response } from "../../../../packages/shared/types/platformV2Runtime";
import { connectedSessionFixture, fixtureConnectToken } from "../fixtures/sessionAuthority";

const rpc = vi.fn();
const from = vi.fn();
const getUser = vi.fn();
const createClient = vi.fn(() => ({
  auth: { getUser },
  rpc,
  from,
}));

vi.mock("@supabase/supabase-js", async () => {
 const { withSessionAuthorityFactory } = await import("../fixtures/sessionAuthority");
 return { createClient: withSessionAuthorityFactory(createClient) };
});

const chain = (result: { data?: unknown; error?: unknown }) => {
  const query: any = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    maybeSingle: vi.fn(async () => result),
    then: (resolve: any, reject: any) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return query;
};

const authenticatedRequest = (body: unknown, token = "user-token") =>
  new NextRequest("http://localhost/api/platform/v2/lookup", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      origin: "chrome-extension://abc",
    },
    body: JSON.stringify(body),
  });

const catalogRequest = (body: unknown) =>
  new NextRequest("http://localhost/api/platform/v2/catalog/lookup", {
    method: "POST",
    headers: {
      authorization: "Bearer catalog-token",
      "content-type": "application/json",
      origin: "chrome-extension://abc",
    },
    body: JSON.stringify(body),
  });

describe("/api/platform/v2/lookup", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    process.env.PLATFORM_CATALOG_ACCESS_TOKEN = "catalog-token";
    process.env.TRANSLATION_PROVIDER = "openai";
    process.env.PLATFORM_API_ALLOWED_ORIGINS = "chrome-extension://abc";
    process.env.PLATFORM_V2_LOOKUP_ENABLED = "1";
    process.env.PLATFORM_V2_ACTIONS_ENABLED = "1";
    delete process.env.PLATFORM_PRINCIPAL_TEST_LOOKUP;
    createClient.mockClear();
    getUser.mockReset();
    rpc.mockReset();
    from.mockReset();
    from.mockImplementation(() => chain({ data: null, error: null }));
  });

  test("keeps Platform V2 lookup unavailable until the corpus readiness gate is enabled", async () => {
    delete process.env.PLATFORM_V2_LOOKUP_ENABLED;
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const response = await POST(
      authenticatedRequest({
        query: "huis",
        cardTypeId: "word-to-definition",
      }),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "platform_v2_lookup_not_enabled",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("projects scoped lexical details and exact links only for the matching sense", async () => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const dictionary = { id: "dict-1", kind: "curated", language_code: "nl", name: "Example" };
    const sourceId = "8dba3494-3621-4536-9558-53e64a566f71";
    const siblingId = "8dba3494-3621-4536-9558-53e64a566f72";
    const targetId = "8dba3494-3621-4536-9558-53e64a566f73";
    const targetGroupId = "8dba3494-3621-4536-9558-53e64a566f75";
    const identity = (entryId: string, meaningOrdinal: number) => ({
      entryId,
      meaningOrdinal,
      headwordGroupId: "group-1",
      reportContentRevision: null,
      contentNodeBindings: [{
        contentNodeId: `definition-${meaningOrdinal}`,
        sourcePath: "raw.meanings[0].definition",
        kind: "definition",
        sourceTextFingerprint: "fingerprint",
      }],
    });
    const sample = {
      dictionary,
      dictionary_id: dictionary.id,
      headword: "linden",
      language_code: "nl",
      management_kind: "source",
    };
    const items = [{
      ...sample,
      id: sourceId,
      headword: "Linden",
      search_match_group: "lemma-or-inflection",
      search_matched_text: "lindende",
      platform_v2_identity: identity(sourceId, 1),
      raw: {
        meanings: [{ definition: "Een oudere benaming." }],
        _source: { identity_evidence: { core_sha256: "private-metadata" } },
        lexical_v1: {
          reference_only: true,
          search_forms: ["lookup-alias-is-internal"],
          variants: [
            {
              condition: "unit",
              label: "Ouder gebruik",
              forms: { inflected_form: ["lindende", "lindend"], accent_variant: ["lìndende"], _internal: ["private-metadata"] },
              excluded_exercises: ["perfectum"],
              evidence: ["private-metadata"],
            },
            {
              condition: "limited",
              label: "In vaste verbindingen",
              forms: { inflected_form: ["lindend"] },
              excluded_exercises: [],
              note: "Beperkt gebruik.",
            },
          ],
          relations: [
            { kind: "reference", text: "lindehout", target_key: "source-key-exact" },
            { kind: "synonym", text: "lindehout", target_key: "source-key-unavailable" },
          ],
          components: ["linde", "hout"],
        },
      },
    }, {
      ...sample,
      id: siblingId,
      platform_v2_identity: identity(siblingId, 2),
      raw: { meanings: [{ definition: "Een andere betekenis." }] },
    }];
    getUser.mockResolvedValueOnce({ data: { user: { id: "user-1" } }, error: null });
    rpc.mockImplementation(async (name: string) => {
      if (name === "lookup_platform_v2_entries") return {
        data: { items, page: { selectedTierComplete: true, nextGroupCursor: null } },
        error: null,
      };
      if (name === "resolve_platform_v2_lexical_targets") return {
        data: { targets: [
          { sourceEntryId: sourceId, targetSourceEntryKey: "source-key-exact", entryId: targetId, headwordGroupId: targetGroupId },
          { sourceEntryId: siblingId, targetSourceEntryKey: "source-key-unavailable", entryId: targetId, headwordGroupId: targetGroupId },
        ] },
        error: null,
      };
      return { data: [], error: null };
    });

    const response = await POST(authenticatedRequest({
      query: "lindende",
      contentLanguageCode: "nl",
      cardTypeId: "word-to-definition",
      intent: "external-click",
    }));

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(isPlatformLookupV2Response(payload)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("resolve_platform_v2_lexical_targets", {
      p_user_id: "user-1",
      p_catalog: false,
      p_targets: [
        { sourceEntryId: sourceId, targetSourceEntryKey: "source-key-exact" },
        { sourceEntryId: sourceId, targetSourceEntryKey: "source-key-unavailable" },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("get_platform_v2_card_states_for_entries", {
      p_user_id: "user-1",
      p_entry_ids: [siblingId],
      p_card_type_ids: ["word-to-definition"],
    });
    const [source, sibling] = payload.groups[0].entries;
    expect(source).toMatchObject({
      entryId: sourceId,
      referenceOnly: true,
      card: null,
      matchEvidence: { kind: "lemma-or-inflection", text: "lindende" },
    });
    expect(source.capabilities.map((capability: { actionId: string }) => capability.actionId))
      .toEqual(["open-word-details"]);
    expect(source.wordDetails.lexical).toEqual({
      referenceOnly: true,
      unitHeadword: "Linden",
      variants: [
        { condition: "unit", label: "Ouder gebruik", forms: { inflected_form: ["lindende", "lindend"], accent_variant: ["lìndende"] }, excludedExercises: ["perfectum"] },
        { condition: "limited", label: "In vaste verbindingen", forms: { inflected_form: ["lindend"] }, excludedExercises: [], note: "Beperkt gebruik." },
      ],
      relations: [
        { kind: "reference", text: "lindehout", targetEntryId: targetId, targetHeadwordGroupId: targetGroupId },
        { kind: "synonym", text: "lindehout" },
      ],
      components: ["linde", "hout"],
    });
    expect(sibling).not.toHaveProperty("matchEvidence");
    expect(sibling).not.toHaveProperty("referenceOnly");
    expect(sibling.card).not.toBeNull();
    expect(JSON.stringify(payload)).not.toMatch(/source-key|lookup-alias-is-internal|private-metadata/);
  });

  test.each([
    { scope: "platform:write", status: 403 },
    { scope: "platform:read", status: 404 },
    { scope: "platform:read", status: 404, intent: "training-review" },
    { scope: "platform:read", status: 200 },
  ])("authorizes a connected exact lexical target with $scope, intent $intent and response $status", async ({ scope, status, intent }) => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const entryId = "e77a4176-ff39-428d-b024-af795c9137b1";
    from.mockImplementation((table: string) => {
      if (table === "connected_client_sessions") return chain({
        data: {
          ...connectedSessionFixture(),
          id: "session-1",
          client_id: "client-1",
          user_id: "user-1",
          scopes: [scope],
          revoked_at: null,
          access_token_expires_at: "2099-01-01T00:00:00.000Z",
        },
        error: null,
      });
      if (table === "connected_clients") return chain({
        data: { allowed_scopes: ["platform:read", "platform:write"], status: "active" },
        error: null,
      });
      if (table === "connected_client_grants") return chain({
        data: { authority_revision: "fixture-grant", scopes: [scope], revoked_at: null },
        error: null,
      });
      return chain({ data: [], error: null });
    });
    getUser.mockResolvedValueOnce({ data: { user: { id: "user-1" } }, error: null });
    rpc.mockImplementation(async (name: string) => {
      if (name === "read_platform_v2_training_group" || name === "read_platform_v2_library_group") {
        if (status !== 200 || name === "read_platform_v2_training_group") return {
          data: { error: "entry_not_accessible" },
          error: null,
        };
        return {
          data: {
            items: [{
              id: entryId,
              dictionary: { id: "dict-1", kind: "curated", language_code: "nl", name: "Example" },
              headword: "linden",
              language_code: "nl",
              raw: { lexical_v1: { reference_only: true, variants: [], relations: [] } },
              platform_v2_identity: {
                entryId, headwordGroupId: "group-1", meaningOrdinal: 1,
                reportContentRevision: null, contentNodeBindings: [],
              },
            }],
          },
          error: null,
        };
      }
      return { data: [], error: null };
    });

    const response = await POST(authenticatedRequest({
      entryId,
      cardTypeId: "word-to-definition",
      ...(intent ? { intent } : {}),
    }, fixtureConnectToken));

    expect(response.status).toBe(status);
    if (status === 403) {
      expect(rpc).not.toHaveBeenCalled();
      await expect(response.json()).resolves.toMatchObject({
        error: "insufficient_scope", requiredScope: "platform:read",
      });
      return;
    }
    expect(rpc).toHaveBeenCalledWith(
      intent === "training-review" ? "read_platform_v2_training_group" : "read_platform_v2_library_group",
      { p_user_id: "user-1", p_entry_id: entryId, p_group_entry_bound: 50 },
    );
    if (status === 404) {
      await expect(response.json()).resolves.toEqual({ error: "entry_not_accessible" });
      return;
    }
    const payload = await response.json();
    expect(payload.request.intent).toBe("dictionary-lookup");
    expect(payload.groups[0].entries[0]).toMatchObject({
      entryId,
      referenceOnly: true,
      card: null,
    });
    expect(rpc).not.toHaveBeenCalledWith("get_platform_v2_card_states_for_entries", expect.anything());
  });

  test("returns one semantic SenseCard group without raw or positional identity", async () => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const entry = {
      id: "entry-1",
      dictionary_id: "dict-1",
      language_code: "nl",
      headword: "huis",
      meaning_id: 1,
      part_of_speech: "zn",
      gender: "het",
      is_nt2_2000: true,
      note_material: [{noteId:"note-1",ownerUserId:"teacher",text:"Instructional note",revision:"2",isOwn:false}],
      raw: {
        lexical_v1: {
          reference_only: false,
          variants: [{condition:"unit",label:"",excluded_exercises:[],forms:{plural:["huizen"]}}],
          relations: [{kind:"synonym",text:"woonhuis"}],
        },
        providerOnly: "must-not-leak",
        pronunciation: "huis",
        pronunciation_with_stress: "ˈhuis",
        meanings: [
          {
            definition: "een woning voor mensen",
            examples: ["dit is mijn huis"],
            synonyms: ["woning"],
            usage_labels: ["informeel"],
            note: "Vaak gebruikt voor een woonhuis.",
          },
        ],
      },
      dictionary: {
        id: "dict-1",
        language_code: "nl",
        slug: "nl-example",
        name: "Example Dictionary",
        kind: "curated",
        visibility: "system",
        owner_user_id: null,
        is_editable: false,
        schema_key: "nl-example-v2",
        schema_version: 1,
      },
      platform_v2_identity: {
        entryId: "entry-1",
        headwordGroupId: "group-1",
        meaningOrdinal: 1,
        reportContentRevision: "report-content-revision-1",
        contentNodeBindings: [
          {
            contentNodeId: "node-definition-1",
            sourcePath: "raw.meanings[0].definition",
            kind: "definition",
            parentContentNodeId: null,
            sourceTextFingerprint: "definition-fingerprint-1",
          },
          {
            contentNodeId: "node-example-1",
            sourcePath: "raw.meanings[0].examples[0]",
            kind: "example",
            parentContentNodeId: null,
            sourceTextFingerprint: "example-fingerprint-1",
          },
          {
            contentNodeId: "node-note-1",
            sourcePath: "raw.meanings[0].note",
            kind: "usage-note",
            parentContentNodeId: null,
            sourceTextFingerprint: "note-fingerprint-1",
          },
        ],
      },
    };
    const sourceContentRevision = contentFingerprint(
      normalizeDictionaryContent(entry),
    );
    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });
    from.mockImplementation((table: string) =>
      table === "word_entry_translations"
        ? chain({
            data: [
              {
                id: "translation-entry-1",
                word_entry_id: "entry-1",
                target_lang: "ru",
                provider: "openai",
                status: "ready",
                overlay: {
                  headword: "дом",
                  lexical: Object.fromEntries(lexicalTranslationFields(entry.raw).map(f =>
                    [f.fieldId, f.role === "form" ? "дома" : "жилой дом"])),
                  __meta: {
                    providerUsed: "deepl",
                    usedFallback: true,
                    primaryFailure: {
                      code: "provider_http_error",
                      fingerprint: "0123456789abcdef01234567",
                    },
                    primaryError: "legacy-provider-secret",
                    unknownMetadata: "must-not-cross-v2",
                  },
                  meanings: [
                    {
                      definition: "здание для проживания",
                      examples: ["это мой дом"],
                    },
                  ],
                },
                source_content_revision: sourceContentRevision,
                translation_policy_version:
                  ordinaryTranslationPolicyVersion("openai"),
                provider_revision: "openai:test",
                error_message: null,
              },
            ],
            error: null,
          })
        : chain({ data: null, error: null }),
    );
    rpc.mockImplementation((name: string, args: any) => {
      if (name === "lookup_platform_v2_entries") {
        expect(args).toEqual({
          p_user_id: "user-1",
          p_catalog: false,
          p_query: "huis",
          p_language_code: "nl",
          p_cursor: null,
          p_group_limit: 10,
          p_group_entry_bound: 50,
        });
        return Promise.resolve({
          data: {
            items: [entry],
            page: {
              selectedTierComplete: true,
              nextGroupCursor: null,
            },
          },
          error: null,
        });
      }
      if (name === "get_platform_v2_card_states_for_entries") {
        expect(args.p_card_type_ids).toEqual(["word-to-definition"]);
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      authenticatedRequest({
        query: " huis ",
        contentLanguageCode: "nl",
        translationTargetLanguageCode: "ru",
        cardTypeId: "word-to-definition",
        intent: "external-click",
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(JSON.stringify(payload)).not.toContain("legacy-provider-secret");
    expect(JSON.stringify(payload)).not.toContain("unknownMetadata");
    expect(JSON.stringify(payload)).not.toContain("primaryFailure");
    expect(payload).toEqual(
      expect.objectContaining({
        contractVersion: "platform-lookup-v2",
        query: "huis",
        request: {
          contentLanguageCode: "nl",
          translationTargetLanguageCode: "ru",
          cardTypeId: "word-to-definition",
          intent: "external-click",
        },
        page: {
          selectedTierComplete: true,
          nextGroupCursor: null,
        },
      }),
    );
    expect(payload.groups).toHaveLength(1);
    expect(payload.groups[0]).toEqual(
      expect.objectContaining({
        headwordGroupId: "group-1",
        senseCount: 1,
        entryCount: 1,
        header: expect.objectContaining({
          displayPronunciation: "ˈhuis",
          pronunciation: "huis",
          audio: {
            audioId: "group-1:headword:nl",
            actionId: "play-audio",
            contentLanguageCode: "nl",
          },
        }),
      }),
    );
    expect(payload.groups[0].entries[0].card).toEqual(
      expect.objectContaining({
        cardTypeId: "word-to-definition",
        scheduler: expect.objectContaining({ phase: "not-started" }),
      }),
    );
    expect(payload.groups[0].entries[0].reportContentRevision).toBe(
      "report-content-revision-1",
    );
    expect(payload.groups[0].entries[0].noteMaterial).toEqual(entry.note_material);
    expect(payload.groups[0].entries[0].translation).toEqual(
      expect.objectContaining({
        translationId: "translation-entry-1",
        status: "ready",
        text: "дом",
        sourceContentFingerprint: sourceContentRevision,
        isFresh: true,
      }),
    );
    expect(payload.groups[0].entries[0].contentNodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contentNodeId: "node-definition-1",
          translations: [
            expect.objectContaining({
              status: "ready",
              text: "здание для проживания",
              sourceTextFingerprint: "definition-fingerprint-1",
            }),
          ],
        }),
      ]),
    );
    expect(payload.groups[0].entries[0].wordDetails.lexical).toMatchObject({
      variants:[{gloss:{targetLanguageCode:"ru",forms:{plural:["дома"]}}}],
      relations:[{text:"woonhuis",gloss:{targetLanguageCode:"ru",text:"жилой дом"}}],
    });
    expect(payload.groups[0].entries[0].wordDetails).toEqual(
      expect.objectContaining({
        entryId: "entry-1",
        lexicalRelations: [
          expect.objectContaining({ kind: "synonym", text: "woning" }),
        ],
        labels: [
          expect.objectContaining({
            messageKey: "wordDetails.usageLabel",
            sourceValue: "informeel",
          }),
        ],
        usageNotes: [
          expect.objectContaining({
            text: "Vaak gebruikt voor een woonhuis.",
            contentNodeId: "node-note-1",
          }),
        ],
      }),
    );
    expect(payload.groups[0].entries[0].capabilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actionId: "start-learning",
          target: expect.objectContaining({
            stateRevision: "untracked",
          }),
        }),
        expect.objectContaining({
          actionId: "mark-known",
          target: expect.objectContaining({
            stateRevision: "untracked",
          }),
        }),
        expect.objectContaining({
          actionId: "report-content",
          target: expect.objectContaining({
            kind: "content-node",
            contentNodeId: "node-definition-1",
          }),
        }),
        expect.objectContaining({
          actionId: "open-word-details",
          target: expect.objectContaining({
            kind: "entry",
            entryId: "entry-1",
          }),
        }),
        expect.objectContaining({
          actionId: "report-content",
          target: expect.objectContaining({
            kind: "translation",
            translationId: "translation-entry-1",
            sourceContentFingerprint: sourceContentRevision,
          }),
        }),
      ]),
    );
    const translationReportTargets = payload.groups[0].entries[0].capabilities
      .filter(
        (capability: any) =>
          capability.actionId === "report-content" &&
          capability.target.kind === "translation",
      )
      .map((capability: any) => capability.target);
    expect(translationReportTargets).toEqual(
      expect.arrayContaining([
        {
          kind: "translation",
          targetKind: "entry",
          entryId: "entry-1",
          contentNodeId: null,
          translationId: "translation-entry-1",
          targetLanguageCode: "ru",
          sourceContentFingerprint: sourceContentRevision,
          translationPolicyVersion: ordinaryTranslationPolicyVersion("openai"),
          providerRevision: "openai:test",
        },
        {
          kind: "translation",
          targetKind: "content-node",
          entryId: "entry-1",
          contentNodeId: "node-definition-1",
          translationId: expect.stringMatching(/^[0-9a-f]{64}$/),
          targetLanguageCode: "ru",
          sourceTextFingerprint: "definition-fingerprint-1",
          translationPolicyVersion: ordinaryTranslationPolicyVersion("openai"),
          providerRevision: "openai:test",
        },
      ]),
    );
    expect(JSON.stringify(payload)).not.toContain("providerOnly");
    expect(JSON.stringify(payload)).not.toContain("sourcePath");
    expect(JSON.stringify(payload)).not.toContain("undo-known");
    expect(rpc).not.toHaveBeenCalledWith(
      "read_platform_v2_presentation_identity",
      expect.anything(),
    );
  });

  test.each(["training-review", "dictionary-lookup"])("resolves an authenticated %s entry exactly and returns its complete readable group", async (intent) => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const targetEntryId = "00000000-0000-4000-8000-000000000101";
    const siblingEntryId = "00000000-0000-4000-8000-000000000102";
    const decoyEntryId = "00000000-0000-4000-8000-000000000201";
    const dictionary = {
      id: "dict-1",
      language_code: "nl",
      slug: "nl-example",
      name: "Example Dictionary",
      kind: "curated",
      visibility: "system",
      owner_user_id: null,
      is_editable: false,
      schema_key: "nl-example-v2",
      schema_version: 1,
    };
    const entry = (
      id: string,
      meaningId: number,
      definition: string,
      sourceDictionary = dictionary,
    ) => ({
      id,
      dictionary_id: sourceDictionary.id,
      language_code: "nl",
      headword: "bank",
      meaning_id: meaningId,
      part_of_speech: "zn",
      raw: { meanings: [{ definition }] },
      dictionary: sourceDictionary,
      platform_v2_identity: {
        entryId: id,
        headwordGroupId:
          sourceDictionary.id === "dict-2" ? "group-decoy" : "group-target",
        meaningOrdinal: meaningId,
        reportContentRevision: null,
        contentNodeBindings: [
          {
            contentNodeId: `node-${id}`,
            sourcePath: "raw.meanings[0].definition",
            kind: "definition",
            parentContentNodeId: null,
            sourceTextFingerprint: `fingerprint-${id}`,
          },
        ],
      },
    });
    const target = entry(targetEntryId, 1, "zitmeubel");
    const sibling = entry(siblingEntryId, 2, "financiële instelling");

    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });
    rpc.mockImplementation((name: string, args: any) => {
      if (name === (intent === "dictionary-lookup" ? "read_platform_v2_library_group" : "read_platform_v2_training_group")) {
        expect(args).toEqual({
          p_user_id: "user-1",
          p_entry_id: targetEntryId,
          p_group_entry_bound: 50,
        });
        return Promise.resolve({
          data: {
            items: [target, sibling],
            page: {
              selectedTierComplete: true,
              nextGroupCursor: null,
            },
          },
          error: null,
        });
      }
      if (name === "get_platform_v2_card_states_for_entries") {
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      authenticatedRequest({
        entryId: targetEntryId,
        contentLanguageCode: "nl",
        cardTypeId: "word-to-definition",
        intent,
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    const progressCalls = rpc.mock.calls.filter(([name]) => name === "get_meanings_learning_progress_v1");
    expect(progressCalls).toHaveLength(intent === "dictionary-lookup" ? 1 : 0);
    if (intent === "dictionary-lookup") expect(progressCalls[0][1]).toEqual({p_entry_ids:[targetEntryId,siblingEntryId]});
    expect(payload.query).toBe("bank");
    expect(payload.groups).toHaveLength(1);
    expect(payload.groups[0]).toEqual(
      expect.objectContaining({
        headwordGroupId: "group-target",
        entryCount: 2,
        senseCount: 2,
      }),
    );
    expect(payload.groups[0].entries.map((item: any) => item.entryId)).toEqual([
      targetEntryId,
      siblingEntryId,
    ]);
    expect(JSON.stringify(payload)).not.toContain(decoyEntryId);
    expect(JSON.stringify(payload)).not.toContain("dict-2");
    expect(rpc).not.toHaveBeenCalledWith(
      "lookup_platform_v2_entries",
      expect.anything(),
    );
    expect(rpc).not.toHaveBeenCalledWith(
      "read_platform_v2_presentation_identity",
      expect.anything(),
    );
  });

  test("returns a stable error when the direct exact-group RPC fails", async () => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const targetEntryId = "00000000-0000-4000-8000-000000000501";
    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "private database detail" },
    });

    const response = await POST(
      authenticatedRequest({
        entryId: targetEntryId,
        cardTypeId: "word-to-definition",
        intent: "training-review",
      }),
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "exact_group_lookup_failed",
    });
  });

  test("overlaps exact-group user state and translation reads once atomic identity is available", async () => {
    vi.useFakeTimers();
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const targetEntryId = "00000000-0000-4000-8000-000000000701";
    const stateStarted = vi.fn();
    const translationsStarted = vi.fn();
    const dictionary = {
      id: "dict-1",
      language_code: "nl",
      slug: "nl-example",
      name: "Example Dictionary",
      kind: "curated",
      visibility: "system",
      owner_user_id: null,
      is_editable: false,
      schema_key: "nl-example-v2",
      schema_version: 1,
    };
    const entry = {
      id: targetEntryId,
      dictionary_id: dictionary.id,
      language_code: "nl",
      headword: "huis",
      meaning_id: 1,
      part_of_speech: "zn",
      raw: { meanings: [{ definition: "een woning voor mensen" }] },
      dictionary,
      platform_v2_identity: {
        entryId: targetEntryId,
        headwordGroupId: "group-target",
        meaningOrdinal: 1,
        reportContentRevision: null,
        contentNodeBindings: [
          {
            contentNodeId: "node-definition",
            sourcePath: "raw.meanings[0].definition",
            kind: "definition",
            parentContentNodeId: null,
            sourceTextFingerprint: "definition-fingerprint",
          },
        ],
      },
    };
    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });
    rpc.mockImplementation((name: string) => {
      if (name === "read_platform_v2_training_group") {
        return Promise.resolve({
          data: {
            items: [entry],
            page: { selectedTierComplete: true, nextGroupCursor: null },
          },
          error: null,
        });
      }
      if (name === "get_platform_v2_card_states_for_entries") {
        stateStarted();
        return new Promise((resolve) =>
          setTimeout(() => resolve({ data: [], error: null }), 200),
        );
      }
      return Promise.resolve({ data: null, error: null });
    });
    from.mockImplementation((table: string) => {
      if (table !== "word_entry_translations") {
        return chain({ data: null, error: null });
      }
      const query: any = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        in: vi.fn(() => query),
        then: (resolve: any, reject: any) => {
          translationsStarted();
          return new Promise((resolveTranslations) =>
            setTimeout(
              () => resolveTranslations({ data: [], error: null }),
              300,
            ),
          ).then(resolve, reject);
        },
      };
      return query;
    });

    const responsePromise = POST(
      authenticatedRequest({
        entryId: targetEntryId,
        contentLanguageCode: "nl",
        translationTargetLanguageCode: "ru",
        cardTypeId: "word-to-definition",
        intent: "training-review",
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(stateStarted).toHaveBeenCalledOnce();
    const overlapped = translationsStarted.mock.calls.length === 1;
    let completedWithinParallelWindow = false;
    void responsePromise.then(() => {
      completedWithinParallelWindow = true;
    });
    await vi.advanceTimersByTimeAsync(300);
    const completedAt300Ms = completedWithinParallelWindow;
    await vi.advanceTimersByTimeAsync(200);
    const response = await responsePromise;

    expect(overlapped).toBe(true);
    expect(completedAt300Ms).toBe(true);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        contractVersion: "platform-lookup-v2",
        query: "huis",
        groups: [
          expect.objectContaining({
            headwordGroupId: "group-target",
            entries: [
              expect.objectContaining({
                kind: "sense-card",
                entryId: targetEntryId,
              }),
            ],
          }),
        ],
      }),
    );
  });

  test.each(["training-review", "dictionary-lookup"])("does not expose an inaccessible exact %s entry", async (intent) => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    const entryId = "00000000-0000-4000-8000-000000000301";
    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });
    rpc.mockImplementation((name: string, args: any) => {
      if (name === (intent === "dictionary-lookup" ? "read_platform_v2_library_group" : "read_platform_v2_training_group")) {
        expect(args).toEqual({
          p_user_id: "user-1",
          p_entry_id: entryId,
          p_group_entry_bound: 50,
        });
        return Promise.resolve({
          data: { error: "entry_not_accessible" },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      authenticatedRequest({
        entryId,
        cardTypeId: "word-to-definition",
        intent,
      }),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "entry_not_accessible",
    });
    expect(rpc).not.toHaveBeenCalledWith(
      "lookup_platform_v2_entries",
      expect.anything(),
    );
  });

  test.each([
    {
      name: "external-click authenticated lookup",
      importRoute: () => import("@/app/api/platform/v2/lookup/route"),
      request: authenticatedRequest,
      authenticate: () =>
        getUser.mockResolvedValueOnce({
          data: { user: { id: "user-1" } },
          error: null,
        }),
      intent: "external-click",
    },
    {
      name: "catalog lookup",
      importRoute: () =>
        import("@/app/api/platform/v2/catalog/lookup/route"),
      request: catalogRequest,
      authenticate: () => undefined,
      intent: "training-review",
    },
    {
      name: "catalog dictionary lookup",
      importRoute: () => import("@/app/api/platform/v2/catalog/lookup/route"),
      request: catalogRequest,
      authenticate: () => undefined,
      intent: "dictionary-lookup",
    },
  ])(
    "rejects entryId on $name",
    async ({ importRoute, request, authenticate, intent }) => {
      const { POST } = await importRoute();
      authenticate();

      const response = await POST(
        request({
          query: "bank",
          entryId: "00000000-0000-4000-8000-000000000401",
          cardTypeId: "word-to-definition",
          intent,
        }),
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        error: "entry_id_not_allowed",
      });
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  test.each([
    { query: "bank", error: "query_not_allowed_with_entry_id" },
    { cursor: "next-page", error: "cursor_not_allowed_with_entry_id" },
  ])("rejects ambiguous exact dictionary lookup: $error", async ({ error, ...extra }) => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    getUser.mockResolvedValueOnce({ data: { user: { id: "user-1" } }, error: null });
    const response = await POST(authenticatedRequest({
      entryId: "00000000-0000-4000-8000-000000000401",
      cardTypeId: "word-to-definition", intent: "dictionary-lookup", ...extra,
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("requires an explicit cardTypeId", async () => {
    const { POST } = await import("@/app/api/platform/v2/lookup/route");
    getUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const response = await POST(
      authenticatedRequest({
        query: "huis",
        contentLanguageCode: "nl",
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "missing_card_type_id",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  test.each([
    {
      name: "authenticated",
      importRoute: () => import("@/app/api/platform/v2/lookup/route"),
      request: authenticatedRequest,
      authenticate: () =>
        getUser.mockResolvedValueOnce({
          data: { user: { id: "user-1" } },
          error: null,
        }),
    },
    {
      name: "catalog",
      importRoute: () =>
        import("@/app/api/platform/v2/catalog/lookup/route"),
      request: catalogRequest,
      authenticate: () => undefined,
    },
  ])(
    "rejects a client-invented cardTypeId on the $name route",
    async ({ importRoute, request, authenticate }) => {
      const { POST } = await importRoute();
      authenticate();

      const response = await POST(
        request({
          query: "huis",
          cardTypeId: "client-invented-card",
        }),
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        error: "unsupported_card_type_id",
      });
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  test("returns catalog cards without user state or mutation capabilities", async () => {
    const { POST } = await import(
      "@/app/api/platform/v2/catalog/lookup/route"
    );
    rpc.mockImplementation((name: string, args: any) => {
      if (name === "lookup_platform_v2_entries") {
        expect(args).toEqual({
          p_user_id: null,
          p_catalog: true,
          p_query: "huis",
          p_language_code: "nl",
          p_cursor: null,
          p_group_limit: 10,
          p_group_entry_bound: 50,
        });
        return Promise.resolve({
          data: {
            items: [
              {
                id: "entry-catalog-1",
                dictionary_id: "dict-1",
                language_code: "nl",
                headword: "huis",
                meaning_id: 1,
                part_of_speech: "zn",
                is_nt2_2000: true,
                raw: {
                  meanings: [{ definition: "een woning voor mensen" }],
                },
                dictionary: {
                  id: "dict-1",
                  language_code: "nl",
                  slug: "nl-example",
                  name: "Example Dictionary",
                  kind: "curated",
                  visibility: "system",
                  owner_user_id: null,
                  is_editable: false,
                  schema_key: "nl-example-v2",
                  schema_version: 1,
                },
              },
            ],
            page: {
              selectedTierComplete: true,
              nextGroupCursor: null,
            },
          },
          error: null,
        });
      }
      if (name === "read_platform_v2_presentation_identity") {
        expect(args).toEqual({
          p_user_id: null,
          p_entry_ids: ["entry-catalog-1"],
          p_catalog: true,
        });
        return Promise.resolve({
          data: {
            entries: [
              {
                entryId: "entry-catalog-1",
                headwordGroupId: "group-catalog-1",
                meaningOrdinal: 1,
                contentNodeBindings: [
                  {
                    contentNodeId: "node-catalog-definition-1",
                    sourcePath: "raw.meanings[0].definition",
                    kind: "definition",
                    parentContentNodeId: null,
                    sourceTextFingerprint: "catalog-definition-fingerprint",
                  },
                ],
              },
            ],
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      catalogRequest({
        query: "huis",
        contentLanguageCode: "nl",
        translationTargetLanguageCode: "ru",
        cardTypeId: "word-to-definition",
        intent: "external-click",
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.groups[0].entries[0]).toEqual(
      expect.objectContaining({
        kind: "sense-card",
        card: null,
        capabilities: [],
      }),
    );
    expect(rpc).not.toHaveBeenCalledWith(
      "get_platform_v2_card_states_for_entries",
      expect.anything(),
    );
  });

  test("projects redirect-only dictionary records as non-learnable cross-references", async () => {
    const { POST } = await import(
      "@/app/api/platform/v2/catalog/lookup/route"
    );
    rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
      if (name === "lookup_platform_v2_entries") {
        if (args.p_query === "selderie") {
          return Promise.resolve({
            data: {
              items: [
                {
                  id: "entry-selderie-1",
                  dictionary_id: "dict-1",
                  language_code: "nl",
                  headword: "selderie",
                  meaning_id: 1,
                  part_of_speech: "zn",
                  raw: { meanings: [{ definition: "target definition" }] },
                },
              ],
              page: { selectedTierComplete: true, nextGroupCursor: null },
            },
            error: null,
          });
        }
        return Promise.resolve({
          data: {
            items: [
              {
                id: "entry-selder-1",
                dictionary_id: "dict-1",
                language_code: "nl",
                headword: "selder",
                meaning_id: 1,
                part_of_speech: "zn",
                raw: {
                  cross_reference: "selderie",
                  meanings: [],
                },
                dictionary: {
                  id: "dict-1",
                  language_code: "nl",
                  slug: "nl-example",
                  name: "Example Dictionary",
                  kind: "curated",
                  visibility: "system",
                  owner_user_id: null,
                  is_editable: false,
                  schema_key: "nl-example-v2",
                  schema_version: 1,
                },
              },
            ],
            page: {
              selectedTierComplete: true,
              nextGroupCursor: null,
            },
          },
          error: null,
        });
      }
      if (name === "read_platform_v2_presentation_identity") {
        if (
          Array.isArray(args.p_entry_ids) &&
          args.p_entry_ids.includes("entry-selderie-1")
        ) {
          return Promise.resolve({
            data: {
              entries: [
                {
                  entryId: "entry-selderie-1",
                  headwordGroupId: "group-selderie-1",
                  meaningOrdinal: 1,
                  contentNodeBindings: [],
                },
              ],
            },
            error: null,
          });
        }
        return Promise.resolve({
          data: {
            entries: [
              {
                entryId: "entry-selder-1",
                headwordGroupId: "group-selder-1",
                meaningOrdinal: 1,
                contentNodeBindings: [],
              },
            ],
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      catalogRequest({
        query: "selder",
        contentLanguageCode: "nl",
        cardTypeId: "word-to-definition",
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.groups[0]).toEqual(
      expect.objectContaining({
        senseCount: 0,
        entryCount: 1,
        indicators: [],
      }),
    );
    expect(payload.groups[0].entries).toEqual([
      {
        kind: "cross-reference",
        crossReferenceId: "entry-selder-1",
        meaningOrdinal: 1,
        label: {
          termId: "cross-reference.see",
          messageKey: "crossReference.see",
        },
        text: "selderie",
        target: {
          query: "selderie",
          headwordGroupId: "group-selderie-1",
          entryId: "entry-selderie-1",
        },
        capabilities: [
          {
            actionId: "follow-cross-reference",
            elementId: "cross-reference.follow",
            messageKey: "crossReference.follow",
          },
        ],
      },
    ]);
    expect(JSON.stringify(payload)).not.toContain("sense-card");
    expect(JSON.stringify(payload)).not.toContain("start-learning");
  });

  test("returns the complete real-world-sized Headword Group beyond the V1 limit", async () => {
    const { POST } = await import(
      "@/app/api/platform/v2/catalog/lookup/route"
    );
    const entries = Array.from({ length: 11 }, (_, index) => ({
      id: `entry-goed-${index + 1}`,
      dictionary_id: "dict-1",
      language_code: "nl",
      headword: "goed",
      meaning_id: index + 1,
      part_of_speech: "bn",
      raw: {
        meanings: [{ definition: `betekenis ${index + 1}` }],
      },
      dictionary: {
        id: "dict-1",
        language_code: "nl",
        slug: "nl-example",
        name: "Example Dictionary",
        kind: "curated",
        visibility: "system",
        owner_user_id: null,
        is_editable: false,
        schema_key: "nl-example-v2",
        schema_version: 1,
      },
    }));
    rpc.mockImplementation((name: string) => {
      if (name === "lookup_platform_v2_entries") {
        return Promise.resolve({
          data: {
            items: entries,
            page: {
              selectedTierComplete: true,
              nextGroupCursor: null,
            },
          },
          error: null,
        });
      }
      if (name === "read_platform_v2_presentation_identity") {
        return Promise.resolve({
          data: {
            entries: entries.map((entry, index) => ({
              entryId: entry.id,
              headwordGroupId: "group-goed",
              meaningOrdinal: index + 1,
              contentNodeBindings: [
                {
                  contentNodeId: `node-goed-${index + 1}`,
                  sourcePath: "raw.meanings[0].definition",
                  kind: "definition",
                  parentContentNodeId: null,
                  sourceTextFingerprint: `fingerprint-goed-${index + 1}`,
                },
              ],
            })),
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      catalogRequest({
        query: "goed",
        contentLanguageCode: "nl",
        cardTypeId: "word-to-definition",
      }),
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.groups).toHaveLength(1);
    expect(payload.groups[0]).toEqual(
      expect.objectContaining({
        headwordGroupId: "group-goed",
        senseCount: 11,
        entryCount: 11,
      }),
    );
    expect(payload.groups[0].entries).toHaveLength(11);
    expect(payload.page).toEqual({
      selectedTierComplete: true,
      nextGroupCursor: null,
    });
  });

  test("forwards an opaque group cursor and preserves continuation metadata", async () => {
    const { POST } = await import(
      "@/app/api/platform/v2/catalog/lookup/route"
    );
    rpc.mockImplementation((name: string, args: any) => {
      if (name === "lookup_platform_v2_entries") {
        expect(args.p_cursor).toBe("opaque-current");
        return Promise.resolve({
          data: {
            items: [],
            page: {
              selectedTierComplete: false,
              nextGroupCursor: "opaque-next",
            },
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      catalogRequest({
        query: "lopen",
        contentLanguageCode: "nl",
        cardTypeId: "word-to-definition",
        cursor: "opaque-current",
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        groups: [],
        page: {
          selectedTierComplete: false,
          nextGroupCursor: "opaque-next",
        },
      }),
    );
  });

  test("fails explicitly when one complete group exceeds the safety bound", async () => {
    const { POST } = await import(
      "@/app/api/platform/v2/catalog/lookup/route"
    );
    rpc.mockImplementation((name: string) => {
      if (name === "lookup_platform_v2_entries") {
        return Promise.resolve({
          data: {
            error: "group-too-large",
            group: {
              headwordGroupId: "group-oversized",
              entryCount: 51,
              safetyBound: 50,
            },
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const response = await POST(
      catalogRequest({
        query: "oversized",
        contentLanguageCode: "nl",
        cardTypeId: "word-to-definition",
      }),
    );

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: "group-too-large",
      group: {
        headwordGroupId: "group-oversized",
        entryCount: 51,
        safetyBound: 50,
      },
    });
    expect(rpc).not.toHaveBeenCalledWith(
      "read_platform_v2_presentation_identity",
      expect.anything(),
    );
  });
});
