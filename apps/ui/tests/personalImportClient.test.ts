import { beforeEach, expect, it, vi } from "vitest";
import { PersonalImportAlreadySaved, PersonalSaveRejected, savePersonalArticle, type PersonalSaveRequest } from "@/lib/training/personalArticleClient";

const {rpc} = vi.hoisted(() => ({rpc:vi.fn()}));
vi.mock("@/lib/supabaseClient", () => ({supabase:{rpc}}));
beforeEach(() => { rpc.mockReset(); });
const request: PersonalSaveRequest = {
  requestId:"operation", expectedUserId:"owner", changeArticleHeader:true, expectedRevision:null,
  languageCode:"nl",headword:"fiets",senses:[{definition:"rijwiel"}],
  importCollection:{importId:"batch",itemKey:"fiets",name:"Nederlands",source:"text"},
};
const receipt = {ids:["entry"],revision:"rev",importCollection:{id:"collection",name:"Nederlands",labelIds:["label-text"],labelNames:["text"]}};

it.each([
  ["PGRST202", false],
  ["P0001", true],
])("a missing or rejected atomic RPC (%s) can be retried without a separate dictionary write", async (code, rolledBack) => {
  rpc.mockResolvedValueOnce({error:{code,message:"unavailable"}}).mockResolvedValueOnce({data:receipt});
  const error = await savePersonalArticle(request).catch(caught => caught);
  expect(error instanceof PersonalSaveRejected).toBe(rolledBack);
  expect(await savePersonalArticle(request)).toEqual(receipt);
  expect(rpc.mock.calls).toHaveLength(2);
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[0]).toEqual(["save_imported_personal_article_v1",expect.objectContaining({
    p_request_id:"operation",p_import:request.importCollection,p_senses:request.senses,
  })]);
});

it("requires a collection receipt for imports while ordinary editor saves use the established RPC", async () => {
  rpc.mockResolvedValue({data:{ids:["entry"],revision:"rev"}});
  await expect(savePersonalArticle(request)).rejects.toThrow("receipt_unavailable");
  await savePersonalArticle({...request,importCollection:undefined});
  expect(rpc.mock.calls[1][0]).toBe("save_personal_article_v2");
  expect(rpc.mock.calls[1][1]).not.toHaveProperty("p_import");
});

it("returns the already-saved entry ID on an item conflict without applying the other tab's edits", async () => {
  const entryId = "6a401bfa-90b3-4f4e-9ca4-d2a78d350e85";
  rpc.mockResolvedValue({error:{code:"PT409",message:"personal_import_item_changed",details:JSON.stringify({entryId})}});
  const error = await savePersonalArticle(request).catch(caught => caught);
  expect(error).toBeInstanceOf(PersonalImportAlreadySaved);
  expect(error.entryId).toBe(entryId);
  expect(rpc).toHaveBeenCalledTimes(1);
});
