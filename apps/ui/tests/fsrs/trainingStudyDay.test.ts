import { Pool } from "pg";
import { randomUUID } from "crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  ensureUserWithSettings,
  getDbUrl,
  insertWord,
  runMigrations,
  withTransaction,
} from "./dbTestUtils";

const databaseUrl = getDbUrl();
const describeDb = databaseUrl ? describe : describe.skip;

describeDb("local training study day", () => {
  const pool = new Pool({ connectionString: databaseUrl });

  beforeAll(async () => {
    await runMigrations(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  test("returns the full stats contract for scoped, default and inaccessible material", async () => {
    const fixture = new URL("../../../../db/test-fixtures/scoped_training_stats.sql", import.meta.url);
    const client = await pool.connect();
    try {
      await client.query(readFileSync(fixture, "utf8"));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  test("rolls over at 04:00 in the learner timezone", async () => {
    await withTransaction(pool, async (client) => {
      const { rows } = await client.query(`
        SELECT
          private.training_study_day_date_v1(
            '2026-01-15T02:59:59Z'::timestamptz,
            'Europe/Amsterdam'
          )::text AS amsterdam_before,
          private.training_study_day_date_v1(
            '2026-01-15T03:00:00Z'::timestamptz,
            'Europe/Amsterdam'
          )::text AS amsterdam_after,
          private.training_study_day_date_v1(
            '2026-01-15T08:59:59Z'::timestamptz,
            'America/New_York'
          )::text AS new_york_before,
          private.training_study_day_date_v1(
            '2026-01-15T09:00:00Z'::timestamptz,
            'America/New_York'
          )::text AS new_york_after
      `);

      expect(rows[0]).toEqual({
        amsterdam_before: "2026-01-14",
        amsterdam_after: "2026-01-15",
        new_york_before: "2026-01-14",
        new_york_after: "2026-01-15",
      });
    });
  });

  test("keeps summer-time filtering and invalid-zone fallback deterministic", async () => {
    await withTransaction(pool, async (client) => {
      const { rows } = await client.query(`
        SELECT
          private.training_filter_local_date(
            '2026-07-15T01:59:59Z'::timestamptz,
            'Europe/Amsterdam'
          )::text AS summer_before,
          private.training_filter_local_date(
            '2026-07-15T02:00:00Z'::timestamptz,
            'Europe/Amsterdam'
          )::text AS summer_after,
          private.training_study_day_date_v1(
            '2026-01-15T03:59:59Z'::timestamptz,
            'Not/AZone'
          )::text AS invalid_zone_fallback
      `);

      expect(rows[0]).toEqual({
        summer_before: "2026-07-14",
        summer_after: "2026-07-15",
        invalid_zone_fallback: "2026-01-14",
      });
    });
  });

  test("uses the stored learner timezone for omitted date-window timezones", async () => {
    const userId = randomUUID();
    await withTransaction(pool, async (client) => {
      await ensureUserWithSettings(client, userId);
      await client.query(
        `update user_settings
         set training_schedule_timezone = 'Pacific/Kiritimati'
         where user_id = $1`,
        [userId],
      );

      const { rows } = await client.query(
        `select
           private.training_filter_target_date_at(
             '{"dateWindow":"today"}'::jsonb,
             '2026-01-15T13:59:59Z'::timestamptz
           )::text as before_rollover,
           private.training_filter_target_date_at(
             '{"dateWindow":"today"}'::jsonb,
             '2026-01-15T14:00:00Z'::timestamptz
           )::text as after_rollover,
           private.training_filter_target_date(
             '{"dateWindow":"today"}'::jsonb
           )::text as implicit_current,
           private.training_study_day_date_v1(
             clock_timestamp(), 'Pacific/Kiritimati'
           )::text as expected_current`,
      );

      expect(rows[0]).toEqual({
        before_rollover: "2026-01-15",
        after_rollover: "2026-01-16",
        implicit_current: rows[0].expected_current,
        expected_current: rows[0].expected_current,
      });
    }, userId);
  });

  test("keeps the local study-day window DST-safe", async () => {
    await withTransaction(pool, async (client) => {
      const { rows } = await client.query(`
        SELECT
          spring.study_date::text AS spring_date,
          EXTRACT(EPOCH FROM (spring.end_at - spring.start_at)) / 3600 AS spring_hours,
          autumn.study_date::text AS autumn_date,
          EXTRACT(EPOCH FROM (autumn.end_at - autumn.start_at)) / 3600 AS autumn_hours
        FROM private.training_study_day_bounds_v1(
          '2026-03-29T01:30:00Z'::timestamptz,
          'Europe/Amsterdam'
        ) spring
        CROSS JOIN private.training_study_day_bounds_v1(
          '2026-10-25T02:30:00Z'::timestamptz,
          'Europe/Amsterdam'
        ) autumn
      `);

      expect(rows[0]).toMatchObject({
        spring_date: "2026-03-28",
        autumn_date: "2026-10-24",
      });
      expect(Number(rows[0].spring_hours)).toBe(23);
      expect(Number(rows[0].autumn_hours)).toBe(25);
    });
  });

  test("attributes public stats to the selected local study day", async () => {
    const userId = randomUUID();
    await withTransaction(pool, async (client) => {
      await ensureUserWithSettings(client, userId);
      await client.query(
        `update user_settings
         set training_schedule_timezone = 'Europe/Amsterdam'
         where user_id = $1`,
        [userId],
      );
      const beforeEntryId = await insertWord(
        client,
        `study-day-before-${randomUUID()}`,
      );
      const currentEntryId = await insertWord(
        client,
        `study-day-current-${randomUUID()}`,
      );

      await client.query(
        `with bounds as (
           select *
           from private.training_study_day_bounds_v1(
             clock_timestamp(), 'Europe/Amsterdam'
           )
         )
         insert into user_card_action_events (
           user_id, entry_id, card_type_id, action,
           action_payload_hash, created_at
         )
         select $1::uuid, $2::uuid, 'word-to-definition', 'start-learning',
           'study-day-before', bounds.start_at - interval '1 second'
         from bounds
         union all
         select $1::uuid, $3::uuid, 'word-to-definition', 'start-learning',
           'study-day-current',
           least(bounds.start_at + interval '1 hour',
                 clock_timestamp() - interval '1 second')
         from bounds`,
        [userId, beforeEntryId, currentEntryId],
      );
      await client.query(
        `with bounds as (
           select *
           from private.training_study_day_bounds_v1(
             clock_timestamp(), 'Europe/Amsterdam'
           )
         )
         insert into user_review_log (
           user_id, word_id, mode, grade, review_type,
           reviewed_at, interval_after
         )
         select $1::uuid, $2::uuid, 'word-to-definition', 1, 'review',
           least(bounds.start_at + interval '1 hour',
                 clock_timestamp() - interval '1 second'), 0.0
         from bounds`,
        [userId, currentEntryId],
      );

      const { rows } = await client.query(
        `select public.get_detailed_training_stats(
           $1, ARRAY['word-to-definition']::text[], NULL::uuid,
           'curated', 'UTC'
         ) as stats`,
        [userId],
      );

      expect(rows[0].stats).toMatchObject({
        newWordsToday: 1,
        newCardsToday: 1,
        learningStartedToday: 1,
        reviewWordsDone: 1,
        reviewCardsDone: 1,
      });
    }, userId);
  });

  test("keeps graduation meaning-scoped while new cards stay directional", async () => {
    const userId = randomUUID();
    await withTransaction(pool, async (client) => {
      await ensureUserWithSettings(client, userId);
      const entryId = await insertWord(client, `study-day-graduated-${randomUUID()}`);
      await client.query(
        `insert into user_review_log (
           user_id, word_id, mode, grade, review_type,
           reviewed_at, interval_after
         ) values
           ($1, $2, 'word-to-definition', 3, 'new', now(), 1.5),
           ($1, $2, 'definition-to-word', 3, 'new', now(), 1.5)`,
        [userId, entryId],
      );

      const { rows } = await client.query(
        `select public.get_detailed_training_stats(
           $1, ARRAY['word-to-definition', 'definition-to-word']::text[],
           NULL::uuid, 'curated', 'UTC'
         ) as stats`,
        [userId],
      );

      expect(rows[0].stats).toMatchObject({
        newWordsToday: 1,
        newCardsToday: 2,
        graduatedNewWordsToday: 1,
      });
    }, userId);
  });

  test("does not turn the legacy selector flag into a daily quota", async () => {
    const userId = randomUUID();
    await withTransaction(pool, async (client) => {
      await ensureUserWithSettings(client, userId, { daily_new_limit: 1 });
      const entryIds = await Promise.all(
        Array.from({ length: 3 }, (_, index) =>
          insertWord(client, `study-day-budget-${index}-${randomUUID()}`),
        ),
      );
      const { rows: listRows } = await client.query(
        `insert into user_word_lists (
           user_id, language_code, primary_language_code, name
         ) values ($1, 'nl', 'nl', $2)
         returning id`,
        [userId, `Study day budget ${randomUUID()}`],
      );
      await client.query(
        `insert into user_word_list_items (list_id, word_id)
         select $1, unnest($2::uuid[])`,
        [listRows[0].id, entryIds],
      );

      const { rows } = await client.query(
        `select count(*)::int as count,
                min(new_today)::int as new_today,
                max(daily_new_limit)::int as daily_new_limit
         from private.training_scheduler_candidates_v2(
           $1, ARRAY['word-to-definition']::text[], $2::uuid,
           'user', 'new', 'auto', ARRAY[]::uuid[], ARRAY[]::text[], '{}'::jsonb,
           false, true
         )
         where queue_source = 'new'`,
        [userId, listRows[0].id],
      );

      expect(rows[0]).toEqual({
        count: 3,
        new_today: 0,
        daily_new_limit: 1,
      });
    }, userId);
  });
});
