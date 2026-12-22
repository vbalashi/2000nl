import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { definitionRecallText } from "@/lib/platform/definitionRecall";

afterEach(() => vi.unstubAllEnvs());

test("recall approval is for one exact sense and definition and only whole words are omitted", () => {
  const path = mkdtempSync(join(tmpdir(),"reviewed-cue-"));
  const file = join(path,"review.json");
  const source = "‘Huis’ en huis, thuis, huisje, huis-achtig, huis’s.";
  try {
    expect(definitionRecallText("one","huis",source)).toBeUndefined();
    const digest = createHash("sha256").update(JSON.stringify(["huis",source])).digest("hex");
    writeFileSync(file, JSON.stringify({one:digest}));
    vi.stubEnv("DICTIONARY_RECALL_FILE",file);
    expect(definitionRecallText("one","huis",source)).toBe("‘…’ en …, thuis, huisje, huis-achtig, huis’s.");
    expect(definitionRecallText("other","huis",source)).toBeUndefined();
    expect(definitionRecallText("one","thuis",source)).toBeUndefined();
    expect(definitionRecallText("one","huis",source + " Extra.")).toBeUndefined();
  } finally { rmSync(path,{recursive:true}); }
});
