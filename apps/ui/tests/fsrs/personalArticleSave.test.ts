import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, seedAuthSession, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
type Saved = { ids: string[]; revision: string };
type Entry = { id: string; headword: string; part_of_speech: string | null; gender: string | null; raw: { definition: string } };
type Sense = { definition: string; entryId?: string; insertBeforeEntryId?: string };

async function save(db: PoolClient, request: string, senses: Sense[], anchor: string | null = null,
  revision: string | null = null, header: Record<string, string | boolean> = {}): Promise<Saved> {
  const { rows } = await db.query(
    "select public.save_personal_article_v2($1,$2,'nl','proef','zn',$3,$4,$5) as saved",
    [request, revision, JSON.stringify(senses), anchor, header],
  );
  return rows[0].saved;
}

async function read(db: PoolClient, anchor: string): Promise<{ revision: string; entries: Entry[] }> {
  return (await db.query("select public.read_personal_article_editor_v1($1) as snapshot", [anchor])).rows[0].snapshot;
}

async function rejects(db: PoolClient, action: () => Promise<unknown>, message: string) {
  await db.query("savepoint rejected_operation");
  await expect(action()).rejects.toMatchObject({ message });
  await db.query("rollback to savepoint rejected_operation");
  await db.query("release savepoint rejected_operation");
}

async function identify(db: PoolClient, user: string) {
  await db.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.session_id',$1,true)", [user]);
  await db.query("set local role authenticated");
}

describe.skipIf(!url)("personal article editor transactions", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("replays committed saves, binds payload and account, and rejects stale siblings and membership", () =>
    withTransaction(pool, async db => {
      const user = randomUUID(), other = randomUUID();
      for (const id of [user, other]) {
        await ensureUserWithSettings(db, id);
        await seedAuthSession(db, id);
      }
      await identify(db, user);
      const request = randomUUID();
      const senses = [{ definition: "eerste" }, { definition: "tweede" }];
      const receipt = async () => (await db.query("select public.read_personal_article_save_receipt_v1($1) as saved", [request])).rows[0].saved;
      expect(await receipt()).toBeNull();
      const created = await save(db, request, senses);
      expect(await receipt()).toEqual(created);
      const [first, second] = created.ids;
      const initial = await read(db, second);
      expect(initial.revision).toBe(created.revision);
      expect(initial.entries.map(e => e.id)).toEqual([first, second]);
      expect(Object.keys(initial.entries[0]).sort()).toEqual(["gender","headword","id","part_of_speech","raw"]);
      await rejects(db, () => save(db, request, [{ definition: "changed" }]), "personal_article_request_mismatch");
      await rejects(db, () => save(db, randomUUID(), senses, first, null), "invalid_personal_article_request");

      // A legacy client changes another sense while the editor is open.
      await db.query("select public.save_personal_article_v1('nl','proef','zn',$1,$2)", [
        JSON.stringify([{ entryId: second, definition: "legacy edit" }]), second,
      ]);
      const update = [{ entryId: first, definition: "new definition" }];
      await rejects(db, () => save(db, randomUUID(), update, first, initial.revision), "personal_article_changed");
      const fresh = await read(db, first);
      expect(fresh.entries[1].raw.definition).toBe("legacy edit");
      expect(await save(db, request, senses)).toEqual(created);

      const editRequest = randomUUID();
      const saved = await save(db, editRequest, update, first, fresh.revision, { article: "de", changeArticleHeader: true });
      expect(saved.ids).toEqual([first]);
      expect((await read(db, second)).entries.map(e => e.gender)).toEqual(["de","de"]);
      await db.query("select public.move_personal_meaning_v1($1,null)", [second]);
      await rejects(db, () => save(db, randomUUID(), update, first, saved.revision), "personal_article_changed");
      expect(await save(db, editRequest, update, first, fresh.revision, { article: "de", changeArticleHeader: true })).toEqual(saved);
      const beforeInsert = await read(db, first);
      const inserted = await save(db, randomUUID(), [{ definition: "prefix", insertBeforeEntryId: first }], first, beforeInsert.revision);
      expect((await read(db, first)).entries.map(e => e.id)).toEqual([inserted.ids[0], first]);

      await db.query("select public.delete_user_dictionary_entry($1,$2)", [user, first]);
      await rejects(db, () => read(db, first), "personal_article_unavailable");
      await rejects(db, () => save(db, randomUUID(), update, first, inserted.revision), "personal_article_changed");

      await identify(db, other);
      expect(await receipt()).toBeNull();
      await rejects(db, () => read(db, second), "personal_article_unavailable");
      await rejects(db, () => save(db, randomUUID(), senses, null, null, { expectedUserId: user }), "personal_article_unavailable");
      const separate = await save(db, request, senses);
      expect(separate.ids).not.toEqual(created.ids);
      await db.query("select set_config('request.jwt.claim.session_id','',true)");
      await rejects(db, () => save(db, request, senses), "unauthorized");
    }));

  test("definition edits preserve distinct headers in a legacy regrouped article", () =>
    withTransaction(pool, async db => {
      const user = randomUUID();
      await ensureUserWithSettings(db, user);
      await seedAuthSession(db, user);
      await identify(db, user);
      const noun = await save(db, randomUUID(), [{ definition: "noun" }], null, null, { article: "de" });
      const nounId = noun.ids[0];
      const verbId = (await db.query("select (public.save_personal_article_v1('nl','proef','ww',$1))[1] as id",
        [JSON.stringify([{ definition: "verb" }])])).rows[0].id as string;
      await db.query("select public.move_personal_meaning_v1($1,$2)", [verbId, nounId]);
      const initial = await read(db, nounId);
      const senses = [{ entryId: verbId, definition: "changed verb" }, { definition: "new noun" }];
      const saved = await save(db, randomUUID(), senses, nounId, initial.revision, { article: "de", changeArticleHeader: false });
      const current = await read(db, nounId);
      expect(current.entries.map(e => [e.id, e.part_of_speech, e.gender, e.raw.definition])).toEqual([
        [nounId, "zn", "de", "noun"], [verbId, "ww", null, "changed verb"], [saved.ids[1], "zn", "de", "new noun"],
      ]);
      await rejects(db, () => save(db, randomUUID(), senses, nounId, saved.revision,
        { article: "het", changeArticleHeader: true }), "personal_article_mixed_header");
      const renamed = (await db.query(
        "select public.save_personal_article_v2($1,$2,'nl','nieuwe naam','zn',$3,$4,$5) saved",
        [randomUUID(), saved.revision, JSON.stringify([{ entryId: verbId, definition: "changed verb" }]), verbId,
          { article: "de", kind: "word", changeArticleHeader: true }],
      )).rows[0].saved as Saved;
      const afterRename = await read(db, verbId);
      expect(afterRename.revision).toBe(renamed.revision);
      expect(afterRename.entries.map(e => [e.headword, e.part_of_speech, e.gender])).toEqual([
        ["nieuwe naam", "zn", "de"], ["nieuwe naam", "ww", null], ["nieuwe naam", "zn", "de"],
      ]);
    }));

  test("two concurrent deliveries of the same new article commit only one set of meanings", async () => {
    const user = randomUUID(), request = randomUUID(), senses = [{ definition: "concurrent receipt" }];
    const writer = await pool.connect(), retry = await pool.connect();
    try {
      await ensureUserWithSettings(writer, user);
      await seedAuthSession(writer, user);
      await writer.query("begin");
      await identify(writer, user);
      const created = await save(writer, request, senses);
      await retry.query("begin");
      await identify(retry, user);
      const repeated = save(retry, request, senses);
      await writer.query("commit");
      expect(await repeated).toEqual(created);
      await retry.query("commit");
      const { rows } = await writer.query("select count(*)::int as n from public.word_entries e join public.dictionaries d on d.id=e.dictionary_id where d.owner_user_id=$1", [user]);
      expect(rows[0].n).toBe(1);
    } finally {
      await Promise.all([writer.query("rollback"), retry.query("rollback")]);
      try {
        await writer.query("delete from public.word_entries where dictionary_id in (select id from public.dictionaries where owner_user_id=$1)", [user]);
        await writer.query("delete from auth.users where id=$1", [user]);
      } finally {
        writer.release();
        retry.release();
      }
    }
  });
});
