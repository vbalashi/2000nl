import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ensureUserWithSettings, getDbUrl, runMigrations, seedAuthSession, withTransaction } from "./dbTestUtils";

const url = getDbUrl();
type Import = {
  itemKey?: string;
  importId: string;
  name: string;
  source: string;
  platform?: string;
  materialTitle?: string;
  url?: string;
};
async function identify(db: PoolClient, user: string) {
  await db.query(
    "select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.session_id',$1,true)",
    [user],
  );
  await db.query("set local role authenticated");
}
async function createOwner(db: PoolClient, user: string) {
  await ensureUserWithSettings(db, user);
  await seedAuthSession(db, user);
}
async function save(db: PoolClient, op: string, word: string, source: Import) {
  return (
    await db.query("select public.save_imported_personal_article_v1($1,null,'nl',$2,'zn',$3,null,'{}',$4) saved", [
      op,
      word,
      JSON.stringify([{ definition: word + " sense" }]),
      { itemKey: word, ...source },
    ])
  ).rows[0].saved as {
    ids: string[];
    revision: string;
    importCollection: { id: string; name: string; labelIds: string[]; labelNames: string[] };
  };
}

describe.skipIf(!url)("atomic personal import and filterable source labels", () => {
  const pool = new Pool({ connectionString: url });
  beforeAll(() => runMigrations(pool), 120_000);
  afterAll(() => pool.end());

  test("reuses the exact private destination, filters its members, and rolls rejected imports back", () =>
    withTransaction(pool, async (db) => {
      const learner = randomUUID(),
        other = randomUUID(),
        op = randomUUID();
      await createOwner(db, learner);
      await createOwner(db, other);
      await identify(db, learner);
      const origin = {
        importId: randomUUID(),
        name: "Aflevering",
        source: "subtitles",
        platform: "youtube",
        materialTitle: "Aflevering 1",
      };
      const existing = (
        await db.query("select public.create_user_word_list($1,'Aflevering',null,'nl','nl')->>'id' id", [learner])
      ).rows[0].id;
      const first = await save(db, op, "trein", origin);
      const originalDetails = (
        await db.query("select public.read_collection_details_v1($1) d", [first.importCollection.id])
      ).rows[0].d;
      expect(originalDetails.source).toEqual({
        materialKind: "video",
        originKind: "youtube",
        materialTitle: "Aflevering 1",
      });
      await db.query("select public.update_collection_details_v1($1,$2,$3)", [
        first.importCollection.id,
        originalDetails.revision,
        { source: { materialTitle: "My edit" } },
      ]);
      const next = await save(db, randomUUID(), "fiets", origin);
      expect(
        (await db.query("select public.read_collection_details_v1($1) d", [first.importCollection.id])).rows[0].d.source
          .materialTitle,
      ).toBe("My edit");
      expect(first.importCollection.labelNames).toEqual(["video", "subtitles", "youtube"]);
      const alias = randomUUID();
      expect(await save(db, alias, "trein", origin)).toEqual(first);
      expect(
        (await db.query("select public.read_personal_article_save_receipt_v1($1) saved", [alias])).rows[0].saved,
      ).toEqual(first);
      expect(next.importCollection).toEqual(first.importCollection);
      expect(first.importCollection.id).not.toBe(existing);
      expect(first.importCollection.name).toBe("Aflevering (2)");
      expect(await save(db, op, "trein", origin)).toEqual(first);
      expect(
        (await db.query("select public.read_personal_article_save_receipt_v1($1) saved", [op])).rows[0].saved,
      ).toEqual(first);
      async function rejects(work: () => Promise<unknown>, error: string) {
        await db.query("savepoint denied");
        await expect(work()).rejects.toThrow(error);
        await db.query("rollback to savepoint denied");
      }
      await rejects(
        () => save(db, randomUUID(), "aangepast", { ...origin, itemKey: "trein" }),
        "personal_import_item_changed",
      );
      await rejects(
        () => save(db, op, "trein", { ...origin, importId: randomUUID() }),
        "personal_article_request_mismatch",
      );
      await rejects(() => save(db, randomUUID(), "verborgen", { ...origin, name: "Ander" }), "personal_import_changed");
      await rejects(
        () => save(db, randomUUID(), "verborgen", { ...origin, source: "text" }),
        "invalid_personal_import",
      );
      await db.query("reset role");
      const labels = (
        await db.query("select id,name,description from private.collection_labels where user_id=$1 order by name", [
          learner,
        ])
      ).rows;
      expect(labels.map((r) => r.name)).toEqual(["subtitles", "video", "youtube"]);
      for (const label of labels) {
        expect(label.description).toBe("2000NL · " + label.name);
        expect(first.importCollection.labelIds).toContain(label.id);
        expect(
          (
            await db.query(
              "select word_id from private.label_subtree_owned_collections_v1($1,$2) c join public.user_word_list_items i on c.collection_id=i.list_id order by word_id",
              [learner, label.id],
            )
          ).rows.map((r) => r.word_id),
        ).toEqual([...first.ids, ...next.ids].sort());
      }
      await db.query("delete from public.user_word_list_items where list_id=$1 and word_id=$2", [
        first.importCollection.id,
        first.ids[0],
      ]);
      const provenance = (
        await db.query(
          "select entry_id,label_ids,label_names from private.personal_import_items where owner_id=$1 and import_id=$2 and item_key='trein'",
          [learner, origin.importId],
        )
      ).rows[0];
      expect(provenance).toEqual({
        entry_id: first.ids[0],
        label_ids: first.importCollection.labelIds,
        label_names: first.importCollection.labelNames,
      });
      // Even an open invitation with no subscribers must not receive new private material.
      await db.query(
        "insert into private.label_sharing_roots(owner_user_id,label_id,is_open,invitation_code) values($1,$2,true,gen_random_uuid()::text)",
        [learner, labels[0].id],
      );
      await identify(db, learner);
      await rejects(() => save(db, randomUUID(), "verborgen", origin), "import_collection_shared");
      const newBatch = await save(db, randomUUID(), "ander", { ...origin, importId: randomUUID() });
      expect(newBatch.importCollection.labelIds).not.toContain(labels[0].id);
      await identify(db, other);
      const independent = await save(db, op, "trein", origin);
      expect(independent.importCollection.id).not.toBe(first.importCollection.id);
      expect(independent.importCollection.labelIds.some((id) => first.importCollection.labelIds.includes(id))).toBe(
        false,
      );
      await db.query("reset role");
      expect(
        (
          await db.query(
            "select 1 from public.word_entries e join public.dictionaries d on d.id=e.dictionary_id where d.owner_user_id=$1 and e.headword='verborgen'",
            [learner],
          )
        ).rowCount,
      ).toBe(0);
      expect((await db.query("select 1 from public.user_word_list_items where list_id=$1", [existing])).rowCount).toBe(
        0,
      );
    }));

  test("plain text has only its genuine source label and web metadata rejects private link fields", () =>
    withTransaction(pool, async (db) => {
      const learner = randomUUID();
      await createOwner(db, learner);
      await identify(db, learner);
      const origin = { importId: randomUUID(), name: "Oefenen", source: "text" };
      const first = await save(db, randomUUID(), "tuin", origin);
      expect(first.importCollection.labelNames).toEqual(["text"]);
      const details = (await db.query("select public.read_collection_details_v1($1) d", [first.importCollection.id]))
        .rows[0].d;
      expect(details.source).toEqual({ materialKind: "text" });
      for (const url of [
        "https://example.org/stuk?signature=secret",
        "https://example.org/stuk#token",
        "https://name:secret@example.org/",
      ]) {
        await db.query("savepoint invalid_origin");
        await expect(
          save(db, randomUUID(), "weg", { ...origin, importId: randomUUID(), source: "web", url }),
        ).rejects.toThrow("invalid_personal_import");
        await db.query("rollback to savepoint invalid_origin");
      }
    }));

  test("concurrent first saves of different words from one batch create one destination", async () => {
    const learner = randomUUID(),
      origin = { importId: randomUUID(), name: "Dubbel", source: "web", url: "https://example.org/stuk" };
    const a = await pool.connect(),
      b = await pool.connect();
    try {
      await createOwner(a, learner);
      await a.query("begin");
      await identify(a, learner);
      const first = await save(a, randomUUID(), "zon", origin);
      await b.query("begin");
      await identify(b, learner);
      expect(
        (await a.query("select public.read_collection_details_v1($1) d", [first.importCollection.id])).rows[0].d.source,
      ).toEqual({ materialKind: "article", originKind: "web", url: origin.url });
      const second = save(b, randomUUID(), "maan", origin);
      await a.query("commit");
      expect((await second).importCollection).toEqual(first.importCollection);
      await b.query("commit");
      expect(
        (
          await a.query("select count(*)::int n from public.user_word_list_items where list_id=$1", [
            first.importCollection.id,
          ])
        ).rows[0].n,
      ).toBe(2);
    } finally {
      await a.query("rollback");
      await b.query("rollback");
      try {
        await a.query(
          "delete from public.word_entries where dictionary_id in (select id from public.dictionaries where owner_user_id=$1)",
          [learner],
        );
        await a.query("delete from auth.users where id=$1", [learner]);
      } finally {
        a.release();
        b.release();
      }
    }
  });
});
