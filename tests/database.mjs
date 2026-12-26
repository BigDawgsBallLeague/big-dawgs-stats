import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
export async function verify(db) {
  const sql = (s) => db.exec(s);
  const uid = "00000000-0000-0000-0000-000000000001";
  const pid = (i) => "10000000-0000-0000-0000-" + String(i).padStart(12, "0");
  await sql(readFileSync("tests/audited-schema.sql", "utf8"));
  const snapshot = async () =>
    (
      await db.query(`select
 (select jsonb_agg(to_jsonb(p)-'bd_photo' order by id) from players p) players,
 (select jsonb_agg(to_jsonb(g)-'bd_removed_at' order by id) from games g) games,
 (select jsonb_agg(s order by game_id,player_id) from player_stats s) stats,
 (select jsonb_agg(a order by user_id) from league_admins a) admins,
 (select jsonb_agg(u order by id) from auth.users u) users`)
    ).rows[0];
  const original = await snapshot();
  const verifyReport = async () =>
    (await sql(readFileSync("migrations/verify.sql", "utf8")))[1].rows[0];
  const baseline = await verifyReport();
  assert.equal(Number(baseline.truncate_grants), 6);

  const migration = readFileSync("migrations/001_league.sql", "utf8");
  const doc = readFileSync("migrations/STAGING.md", "utf8");
  assert.equal(doc.split("```sql\n")[1].split("```")[0], migration);
  const preflight = readFileSync("migrations/preflight.sql", "utf8");
  const audit = async () => (await sql(preflight))[1].rows;
  assert.equal((await audit()).filter((r) => r.level === "STOP").length, 0);
  const before = await audit();
  // PostgreSQL 18+ also lists NOT NULL constraints in pg_constraint.
  // Check these through columns so the comparison is stable across versions.
  assert.equal(
    before.filter((r) => r.section === "Columns" && r.details.nullable === "NO")
      .length,
    22,
  );
  const comparable = before.filter(
    (r) =>
      r.section !== "Constraints" || !r.details.definition.includes("NOT NULL"),
  );
  for (const [key, n] of Object.entries({
    Columns: 24,
    Constraints: 14,
    Indexes: 7,
    "RLS policies": 6,
    "Default grants": 6,
  })) {
    assert.equal(comparable.filter((r) => r.section === key).length, n, key);
  }
  const counts = async () =>
    (await audit()).find((r) => r.section === "Original schema");
  assert.equal((await counts()).details.actual, 24);
  assert.equal((await counts()).level, "INFO");
  await sql("alter table public.league_admins disable row level security");
  assert.ok(
    (await audit()).some(
      (r) => r.level === "STOP" && r.object_name === "league_admins",
    ),
  );

  await assert.rejects(sql(migration), /enable RLS/);
  await sql(
    "rollback;alter table public.league_admins enable row level security",
  );
  await sql(migration);
  await sql(preflight);
  assert.deepEqual(await snapshot(), original);
  const after = await verifyReport();
  assert.deepEqual(after.original_data, baseline.original_data);
  for (const key of ["truncate_grants", "extra_grants", "mismatches"])
    assert.equal(Number(after[key]), 0);

  await sql("create table test_defaults(id int)");
  for (const role of ["anon", "authenticated"]) {
    await sql("set role " + role);
    for (const table of [
      "test_defaults",
      "players",
      "games",
      "player_stats",
      "league_admins",
      "bd_awards",
      "bd_commissioners",
    ]) {
      await assert.rejects(
        sql("truncate table " + table + " cascade"),
        /permission denied/,
      );
    }
    await assert.rejects(
      sql("select * from league_admins"),
      /permission denied/,
    );
    await assert.rejects(
      sql("select * from bd_commissioners"),
      /permission denied/,
    );
    await sql("reset role");
  }

  assert.equal(
    (await db.query("select count(*)::int n from players")).rows[0].n,
    10,
  );

  const rows = Array.from({ length: 10 }, (_, i) => ({
    player_id: pid(i + 1),
    team: i < 5 ? "Black" : "White",
    one_pm: 0,
    one_pa: 1,
    two_pm: 1,
    two_pa: 1,
    rebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
  }));
  const publish = (lines, id = uid) =>
    sql(`select bd_publish('${id}','2027-01-03',1,'${JSON.stringify(lines)}')`);
  await sql(
    "set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002' ;set role anon",
  );
  await assert.rejects(publish(rows), /permission denied/);
  await sql("set role authenticated");
  await assert.rejects(publish(rows), /Admin required/);
  await sql(
    "set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001' ",
  );
  await assert.rejects(publish([...rows.slice(0, 9), rows[0]]), /Duplicate/);
  await assert.rejects(
    publish([...rows.slice(0, 9), { ...rows[9], one_pm: 2 }]),
    /Invalid box/,
  );
  await publish(rows);
  await assert.rejects(publish(rows, uid.replace(/1$/, "2")), /already exists/);
  rows[0].one_pm = 1;
  await sql(
    `select bd_correct('${uid}','${JSON.stringify(rows)}');select bd_player('${pid(1)}','Edited',42,true,null)`,
  );
  const approve = `select bd_approve('','Season MVP','${pid(1)}','Review')`;
  await assert.rejects(sql(approve), /Commissioner required/);
  await assert.rejects(
    sql("insert into bd_commissioners values('" + uid + "')"),
    /permission denied/,
  );
  await sql("reset role");
  const assign = readFileSync("migrations/commissioner.sql", "utf8");
  await assert.rejects(
    sql(
      assign.replace(
        "REPLACE-WITH-EXISTING-ADMIN-UUID",
        uid.replace(/1$/, "2"),
      ),
    ),
    /not an existing/,
  );
  await sql("rollback");
  await sql(assign.replace("REPLACE-WITH-EXISTING-ADMIN-UUID", uid));
  await sql(`set role authenticated;${approve};set role anon`);
  assert.equal((await db.query("select * from bd_awards")).rows.length, 1);
  await sql("reset role");
  assert.equal(
    (await db.query("select sum(one_pm)::int as total from player_stats"))
      .rows[0].total,
    1,
  );
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from games where completed and game_date>='2026-12-27'",
      )
    ).rows[0].n,
    1,
  );
  const { published, leaders, recommendations } = await import(
    process.cwd() + "/stats.mjs"
  );
  const id2 = uid.replace(/1$/, "2");
  const remove = (v) => sql(`select bd_remove_game('${uid}',${v})`);
  const read = async () =>
    published(
      (
        await db.query("select * from games where game_date>='2026-12-27'")
      ).rows.map((g) => ({
        ...g,
        game_date: g.game_date.toISOString().slice(0, 10),
      })),
      (await db.query("select * from player_stats")).rows,
    );
  await sql(
    `set role authenticated;select bd_publish('${id2}','2027-01-10',1,'${JSON.stringify(rows)}')`,
  );
  const scoring = (gs) =>
    recommendations(gs).find((a) => a.title === "Scoring champion").pick?.id;
  assert.equal(scoring(await read()), pid(1));
  rows[0].one_pm = 0;
  rows[5].one_pm = rows[5].one_pa = 5;
  await sql(`select bd_correct('${uid}','${JSON.stringify(rows)}')`);
  const edited = await read();
  assert.equal(edited.find((g) => g.id === uid).white, 15);
  assert.equal(scoring(edited), pid(6));
  assert.equal(leaders(edited).find((s) => s.id === pid(6)).W, 1);
  await remove(true);
  assert.equal(
    (await db.query("select * from bd_removed_games()")).rows.length,
    1,
  );
  for (const role of ["anon", "authenticated"]) {
    await sql(
      `set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002' ;set role ${role}`,
    );
    await assert.rejects(remove(false), /permission denied|Admin required/);
    await assert.rejects(
      sql(`select bd_correct('${uid}','[]')`),
      /permission denied|Admin required/,
    );
    for (const t of [
      "games",
      "players",
      "player_stats",
      "bd_awards",
      "bd_commissioners",
    ]) {
      await assert.rejects(
        sql("delete from " + t + " where false"),
        /permission denied/,
      );
    }
    const visible = await read();
    assert.equal(visible.length, 1);
    assert.equal(leaders(visible).find((s) => s.id === pid(6)).W, 0);
    assert.equal(scoring(visible), undefined);
    assert.equal(
      (await db.query("select * from player_stats")).rows.length,
      20,
    );
  }
  await sql(
    "set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001' ;set role authenticated",
  );
  await remove(false);
  assert.equal(scoring(await read()), pid(6));
  assert.equal((await db.query("select * from player_stats")).rows.length, 30);
  await sql("set role authenticated");
  await assert.rejects(
    sql("delete from league_admins where false"),
    /permission denied/,
  );
  await sql("set role anon");
  await assert.rejects(
    sql("insert into league_admins values (null)"),
    /permission denied/,
  );
  await sql("reset role");
  assert.equal(
    (await db.query("select count(*)::int n from league_admins")).rows[0].n,
    1,
  );
  assert.equal(
    (
      await db.query(
        "select points from player_stats where player_id='" +
          pid(6) +
          "' and game_id='" +
          uid +
          "'",
      )
    ).rows[0].points,
    7,
  );
  assert.equal(
    (
      await db.query(
        "select duration_minutes from games where id='" + uid + "'",
      )
    ).rows[0].duration_minutes,
    12,
  );

  if (process.env.BD_CAPTURE) {
    const captured = JSON.parse(readFileSync(process.env.BD_CAPTURE, "utf8"));
    assert.deepEqual(
      captured.map(([rpc]) => rpc),
      [
        "bd_publish",
        "bd_player",
        "bd_correct",
        "bd_approve",
        "bd_remove_game",
        "bd_remove_game",
      ],
    );
    await sql("set role authenticated");
    for (const [rpc, args] of captured) {
      const keys = Object.keys(args);
      assert.ok(keys.every((k) => /^[a-z_]+$/.test(k)));
      await db.query(
        `select public.${rpc}(${keys.map((k, i) => k + " => $" + (i + 1)).join(",")})`,
        Object.values(args).map((v) =>
          Array.isArray(v) ? JSON.stringify(v) : v,
        ),
      );
      if (rpc === "bd_publish") {
        const lines = await db.query(
          "select * from player_stats where game_id=$1 order by player_id",
          [args.gid],
        );
        assert.equal(lines.rows.length, 10);
        assert.equal(lines.rows[0].points, 3);
      }
      if (rpc === "bd_remove_game") {
        assert.equal(
          (
            await db.query("select * from player_stats where game_id=$1", [
              args.gid,
            ])
          ).rows.length,
          args.removed ? 0 : 10,
        );
      }
    }
    console.log("Six browser RPC payloads passed");
  }
  console.log("Database checks passed");
}
if (!process.env.BD_TEST_PGBIN) {
  const db = new PGlite();
  try {
    await verify(db);
  } finally {
    await db.close();
  }
}
