import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import {
  jsonNoStore,
  platformCorsPreflight,
  withPlatformCors,
} from "@/lib/platform/serverSupabase";
import { withSelectionAllowance } from "@/lib/platform/assistantAccess";
import { assistantLibrarySearch } from "@/lib/platform/assistantLibrarySearch";
import {
  clarifySelection,
  selectionCompletion,
} from "@/lib/platform/clarifySelection";
import { parseLibrarySearchScope } from "@/lib/platform/librarySearchScope";
import { selectableDictionaries } from "@/app/api/library/card-assistant/dictionarySearch";

export const runtime = "nodejs";
export const OPTIONS = platformCorsPreflight;
export async function POST(request: NextRequest) {
  const reply = (response: Response) => withPlatformCors(request, response);
  const parsed = await readBoundedJson(request, 32000);
  const body =
    "body" in parsed ? (parsed.body as Record<string, unknown> | null) : null;
  const { selection, languageCode, contextText, dictionaryIds } = body ?? {};
  const scope = parseLibrarySearchScope(dictionaryIds);
  if (
    !scope ||
    scope.dictionaryIds?.length === 0 ||
    typeof selection !== "string" ||
    !selection.trim() ||
    selection.length > 128 ||
    typeof languageCode !== "string" ||
    !/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/.test(languageCode) ||
    typeof contextText !== "string" ||
    !contextText.trim() ||
    contextText.length > 4000
  )
    return reply(jsonNoStore({ error: "invalid_selection" }, 400));
  return reply(
    await withSelectionAllowance(request, async (auth) => {
      try {
        const signal = AbortSignal.any([
          request.signal,
          AbortSignal.timeout(42000),
        ]);
        const allowed = await selectableDictionaries(
          auth,
          languageCode,
          signal,
        );
        const ids = allowed
          .map((d) => d.id)
          .filter(
            (id) => !scope.dictionaryIds || scope.dictionaryIds.includes(id),
          );
        if (
          !ids.length ||
          (scope.dictionaryIds && ids.length !== scope.dictionaryIds.length)
        )
          return jsonNoStore({ error: "dictionary_scope_changed" }, 409);
        const search = assistantLibrarySearch(
          auth.user.id,
          languageCode,
          { dictionaryIds: ids },
          signal,
          12,
        );
        const choices = await clarifySelection(
          { selection, languageCode, contextText },
          ids,
          search,
          selectionCompletion(signal),
        );
        return jsonNoStore({
          message: choices[0].explanation,
          choices,
          dictionaryIds: ids,
        });
      } catch (error) {
        if (process.env.NODE_ENV === "development" && error instanceof Error && /^[a-z_]+$/.test(error.message))
          console.warn("clarify-selection", error.message);
        return jsonNoStore({ error: "clarification_unavailable" }, 503);
      }
    }),
  );
}
