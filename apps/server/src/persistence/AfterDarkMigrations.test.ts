import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { hasPendingAfterDarkMigrations } from "./AfterDarkMigrations.ts";
import { migrationManifest, runMigrations } from "./Migrations.ts";
import compatibility from "./Migrations/044_AfterDarkUpstreamCompatibility.ts";
import lastVisited from "./Migrations/045_ProjectionThreadLastVisitedAt.ts";
import { legacyJobSchedule } from "./Migrations/AfterDarkImportScheduledJobs.ts";

const now = "2026-09-01T00:00:00.000Z";

it.effect("upgrades the old After Dark ledger without losing queues, read state, or pins", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 40 });
    yield* compatibility;
    yield* lastVisited;
    yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES
      (41, 'ProjectionQueuedMessages'), (42, 'EnsureProjectionThreadsPinned'),
      (43, 'ProjectionQueuedMessagePosition'), (44, 'AfterDarkUpstreamCompatibility'),
      (45, 'ProjectionThreadLastVisitedAt')`;
    yield* sql`INSERT INTO projection_threads
      (thread_id, project_id, title, model_selection_json, created_at, updated_at, pinned_at, last_visited_at)
      VALUES ('thread-1', 'project-1', 'Keep this chat', '{"instanceId":"codex","model":"gpt-5.4"}', ${now}, ${now}, ${now}, ${now})`;
    yield* sql`INSERT INTO projection_queued_messages
      (message_id, thread_id, text, attachments_json, queued_at, queue_position)
      VALUES ('queued-1', 'thread-1', 'Keep this prompt', '[]', ${now}, 3)`;
    yield* runMigrations();
    assert.deepEqual(yield* runMigrations(), []);
    const threads =
      yield* sql`SELECT title, pinned_at, last_visited_at, active_order_key, auto_settle_disabled_at FROM projection_threads`;
    assert.deepEqual(threads, [
      {
        title: "Keep this chat",
        pinned_at: now,
        last_visited_at: now,
        active_order_key: null,
        auto_settle_disabled_at: null,
      },
    ]);
    const queued =
      yield* sql`SELECT text, queue_position, context_json, hold_until_user_action FROM projection_queued_messages`;
    assert.deepEqual(queued, [
      {
        text: "Keep this prompt",
        queue_position: 3,
        context_json: null,
        hold_until_user_action: 0,
      },
    ]);
    const projectColumns = yield* sql<{ name: string }>`PRAGMA table_info(projection_projects)`;
    assert.ok(projectColumns.some((column) => column.name === "auto_pull"));
    const forkLedger =
      yield* sql`SELECT migration_id FROM after_dark_migrations ORDER BY migration_id`;
    assert.deepEqual(
      forkLedger,
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((migration_id) => ({ migration_id })),
    );
    const latest = yield* sql`SELECT MAX(migration_id) AS id FROM effect_sql_migrations`;
    assert.deepEqual(latest, [{ id: migrationManifest.at(-1)?.[0] }]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("repairs the deployed After Dark migration 54 without changing saved threads", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 53 });
    yield* sql`DELETE FROM after_dark_migrations WHERE migration_id >= 6`;
    yield* sql`INSERT INTO effect_sql_migrations (migration_id, name)
      VALUES (54, 'AfterDarkMainCompatibility')`;
    yield* sql`INSERT INTO projection_threads
      (thread_id, project_id, title, model_selection_json, created_at, updated_at, pinned_at, last_visited_at)
      VALUES ('thread-1', 'project-1', 'Keep this chat', '{"instanceId":"codex","model":"gpt-5.4"}', ${now}, ${now}, ${now}, ${now})`;

    yield* runMigrations();
    assert.deepEqual(
      yield* sql`SELECT title, pinned_at, last_visited_at, auto_settle_disabled_at FROM projection_threads`,
      [
        {
          title: "Keep this chat",
          pinned_at: now,
          last_visited_at: now,
          auto_settle_disabled_at: null,
        },
      ],
    );
    yield* sql`UPDATE projection_threads SET auto_settle_disabled_at = ${now} WHERE thread_id = 'thread-1'`;
    assert.deepEqual(yield* runMigrations(), []);
    assert.deepEqual(yield* sql`SELECT auto_settle_disabled_at FROM projection_threads`, [
      { auto_settle_disabled_at: now },
    ]);
    assert.deepEqual(yield* sql`SELECT name FROM effect_sql_migrations WHERE migration_id = 54`, [
      { name: "AfterDarkMainCompatibility" },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("adds fork state to an existing OG database without replaying upstream changes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    // Remove only fork additions to reproduce OG's current schema and ledger.
    yield* sql`DROP TABLE after_dark_migrations`;
    yield* sql`DROP TABLE projection_queued_messages`;
    yield* sql`ALTER TABLE projection_threads DROP COLUMN last_visited_at`;
    yield* runMigrations();
    assert.deepEqual(yield* runMigrations(), []);
    const columns = yield* sql<{ name: string }>`PRAGMA table_info(projection_queued_messages)`;
    assert.ok(columns.some((column) => column.name === "context_json"));
    assert.ok(columns.some((column) => column.name === "hold_until_user_action"));
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("migrates the deployed After Dark ledger through orchestration V2", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // The live After Dark ledger: fork names at 41-45 and 54, fork ledger rows 1-7.
    yield* runMigrations({ toMigrationInclusive: 54 });
    yield* sql`DELETE FROM after_dark_migrations WHERE migration_id >= 8`;
    yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id BETWEEN 41 AND 45 OR migration_id = 54`;
    yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES
      (41, 'ProjectionQueuedMessages'), (42, 'EnsureProjectionThreadsPinned'),
      (43, 'ProjectionQueuedMessagePosition'), (44, 'AfterDarkUpstreamCompatibility'),
      (45, 'ProjectionThreadLastVisitedAt'), (54, 'AfterDarkMainCompatibility')`;
    yield* sql`INSERT INTO projection_threads
      (thread_id, project_id, title, model_selection_json, created_at, updated_at, pinned_at, last_visited_at)
      VALUES ('thread-1', 'project-1', 'Keep this chat', '{"instanceId":"codex","model":"gpt-5.4"}', ${now}, ${now}, ${now}, ${now})`;
    yield* sql`INSERT INTO projection_queued_messages
      (message_id, thread_id, text, attachments_json, queued_at, queue_position)
      VALUES ('queued-1', 'thread-1', 'Keep this prompt', '[]', ${now}, 0)`;

    const executed = yield* runMigrations();
    assert.deepEqual(
      executed.map(([id]) => id),
      migrationManifest.filter(([id]) => id >= 55).map(([id]) => id),
    );
    assert.deepEqual(yield* runMigrations(), []);

    const tables = new Set(
      (yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table'`).map(
        (row) => row.name,
      ),
    );
    for (const table of [
      "orchestration_v2_projection_threads",
      "scheduled_tasks",
      "scheduled_jobs",
      "scheduled_job_runs",
      "after_dark_legacy_queue_imports",
      "projection_queued_messages",
    ]) {
      assert.ok(tables.has(table), table);
    }
    assert.deepEqual(yield* sql`SELECT last_visited_at, pinned_at FROM projection_threads`, [
      { last_visited_at: now, pinned_at: now },
    ]);
    const threadColumns = yield* sql<{ name: string }>`PRAGMA table_info(projection_threads)`;
    assert.ok(threadColumns.some((column) => column.name === "auto_settle_disabled_at"));
    assert.deepEqual(
      yield* sql`SELECT migration_id FROM after_dark_migrations ORDER BY migration_id`,
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((migration_id) => ({ migration_id })),
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

// Sqlite setup migrates a database at the build's head only when this ledger is behind.
it.effect("reports a pending After Dark ledger entry on an otherwise current database", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    assert.isFalse(yield* hasPendingAfterDarkMigrations());
    yield* sql`DELETE FROM after_dark_migrations WHERE migration_id = 9`;
    assert.isTrue(yield* hasPendingAfterDarkMigrations());
    yield* runMigrations();
    assert.isFalse(yield* hasPendingAfterDarkMigrations());
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("imports After Dark scheduled jobs into scheduled tasks once", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    const job = (id: string, schedule: string, enabled: boolean) =>
      JSON.stringify({
        id,
        name: `Job ${id}`,
        prompt: "Review the open pull requests.",
        projectId: "project-1",
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        runtimeMode: "full-access",
        schedule,
        timezone: "Europe/London",
        enabled,
        nextRunAt: "2026-09-02T08:00:00.000Z",
        createdAt: now,
        updatedAt: now,
      });
    yield* sql`INSERT INTO scheduled_jobs (id, data) VALUES
      ('cron', ${job("cron", "0  9 * * 1-5", true)}),
      ('interval', ${job("interval", "every 2h", false)}),
      ('broken', '{"id":"broken"}')`;
    yield* sql`INSERT INTO scheduled_job_runs (id, job_id, created_at, data) VALUES
      ('run-1', 'cron', '2026-09-01T08:00:00.000Z', '{"state":"started","message":null}'),
      ('run-2', 'cron', '2026-09-01T09:00:00.000Z', '{"state":"failed","message":"Project missing."}'),
      ('run-3', 'cron', '2026-09-01T10:00:00.000Z', '{"state":"pending","message":null}')`;
    yield* sql`DELETE FROM after_dark_data_migrations`;
    assert.isTrue(yield* hasPendingAfterDarkMigrations());
    yield* runMigrations();
    assert.isFalse(yield* hasPendingAfterDarkMigrations());
    // A deleted import stays deleted on later startups.
    yield* sql`DELETE FROM scheduled_tasks WHERE task_id = 'scheduled-task:after-dark-job-interval'`;
    yield* runMigrations();

    const tasks = yield* sql`
      SELECT task_id, title, enabled, schedule_json, thread_id, thread_mode, workspace_strategy_json,
        runtime_mode, interaction_mode, created_by, creation_source, next_run_at, last_run_at,
        last_run_status, last_run_error, run_count
      FROM scheduled_tasks ORDER BY task_id`;
    assert.deepEqual(tasks, [
      {
        task_id: "scheduled-task:after-dark-job-cron",
        title: "Job cron",
        enabled: 1,
        schedule_json: JSON.stringify({
          type: "cron",
          expression: "0 9 * * 1-5",
          timeZone: "Europe/London",
        }),
        thread_id: null,
        thread_mode: "new_thread",
        workspace_strategy_json: '{"type":"root"}',
        runtime_mode: "full-access",
        interaction_mode: "default",
        created_by: "user",
        creation_source: "web",
        next_run_at: "2026-09-02T08:00:00.000Z",
        last_run_at: "2026-09-01T09:00:00.000Z",
        last_run_status: "failed",
        last_run_error: "Project missing.",
        run_count: 2,
      },
    ]);
    assert.equal(
      (yield* sql<{ count: number }>`SELECT COUNT(*) AS count FROM scheduled_jobs`)[0]?.count,
      3,
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it("maps legacy job schedules to interval and cron tasks", () => {
  assert.deepEqual(legacyJobSchedule("every 2h", "UTC"), { type: "interval", everyMs: 7_200_000 });
  assert.deepEqual(legacyJobSchedule("Every 30m", "UTC"), { type: "interval", everyMs: 1_800_000 });
  assert.deepEqual(legacyJobSchedule("0 9 * * *", "Asia/Kolkata"), {
    type: "cron",
    expression: "0 9 * * *",
    timeZone: "Asia/Kolkata",
  });
});
