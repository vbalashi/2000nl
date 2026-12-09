import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {ensureUserWithSettings, insertWord} from "./dbTestUtils";
type FixtureFamily = "idiom" | "translation";

async function createExerciseFixture(
  client: PoolClient,
  userId: string,
  family: FixtureFamily,
  options: { isNt2?: boolean } = {},
) {
  const direction = family === "idiom" ? "direct" : "recall";
  await ensureUserWithSettings(client, userId);
  const entryId = await insertWord(
    client,
    `exercise-hardening-${randomUUID()}`,
    { is_nt2_2000: options.isNt2 ?? true },
  );
  const contentNodeId = randomUUID();
  const sourceTextFingerprint = `${family}-fingerprint-${contentNodeId}`;
  await client.query(
    `insert into private.platform_v2_content_nodes (
       id, entry_id, parent_content_node_id, kind, binding_state, first_source_revision,
       last_source_revision, source_text_fingerprint, diagnostic_locator
     ) values ($1, $2, null, $3, 'active', 'test-revision', 'test-revision', $4, $5)`,
    [contentNodeId, entryId, family === "idiom" ? "idiom" : "example", sourceTextFingerprint, `test.${family}.${contentNodeId}`],
  );
  if (family === "idiom") {
    const explanationNodeId = randomUUID();
    await client.query(
      `insert into private.platform_v2_content_nodes (
        id, entry_id, parent_content_node_id, kind, binding_state, first_source_revision,
        last_source_revision, source_text_fingerprint, diagnostic_locator
      ) values ($1, $2, $3, 'idiom-explanation', 'active', 'test-revision', 'test-revision', $4, $5)`,
      [explanationNodeId, entryId, contentNodeId, `explanation-fingerprint-${explanationNodeId}`, `test.explanation.${explanationNodeId}`],
    );
  }
  await client.query(
    `insert into public.user_card_status (
       user_id, entry_id, card_type_id, fsrs_enabled, in_learning, next_review_at
     ) values ($1, $2, 'word-to-definition', true, true, now())`,
    [userId, entryId],
  );
  await client.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await client.query("set local role service_role");
  const { rows } = await client.query(
    `select public.ensure_platform_v2_training_exercise_target_as_principal_v1(
       $1, $2, $3, $4, $5, $6
     ) target_id`,
    [entryId, contentNodeId, family, direction, `source-revision-${contentNodeId}`, sourceTextFingerprint],
  );
  await client.query("reset role");
  return {
    entryId, contentNodeId, sourceTextFingerprint, targetId: rows[0].target_id as string,
    targetKey: `training-exercise-v1:${family}:${direction}:${entryId}:${contentNodeId}`,
  };
}

export async function createIdiomFixture(client: PoolClient, userId: string, options: { isNt2?: boolean } = {}) {
  const fixture = await createExerciseFixture(client, userId, "idiom", options);
  return { ...fixture, idiomNodeId: fixture.contentNodeId };
}

/** Seeds a previously created sentence run so tests exercise the supported resume path. */
export async function createSavedSentenceRun(client: PoolClient, userId: string) {
  const fixtures = [
    await createExerciseFixture(client, userId, "translation"),
    await createExerciseFixture(client, userId, "translation"),
  ];
  const { rows } = await client.query(
    `insert into public.training_sessions (
       user_id, session_size, card_type_ids, card_filter, planned_new, planned_total,
       requested_total, exercise_family
     ) values ($1,'2',array['translation:recall'],'both',2,2,2,'translation') returning id`,
    [userId],
  );
  const sessionId: string = rows[0].id;
  await client.query(
    `insert into public.training_session_exercise_members (session_id, ordinal, target_id, queue_source)
       values ($1,1,$2,'new'),($1,2,$3,'new')`,
    [sessionId, fixtures[0].targetId, fixtures[1].targetId],
  );
  return { sessionId, fixtures };
}
