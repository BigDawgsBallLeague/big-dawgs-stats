import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
const sql = (s) => db.exec(s);
const uid = "00000000-0000-0000-0000-000000000001";
await sql(`create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key);insert into auth.users values('${uid}');
create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
create function public.is_league_admin() returns boolean language sql as $$select current_setting('test.admin')='yes'$$;
create table players(id serial primary key,name text,jersey_number int,active bool);
create table games(id uuid primary key,game_date date,game_number int,completed bool);
create table player_stats(game_id uuid references games,player_id int references players,team text,one_pm int,one_pa int,two_pm int,two_pa int,rebounds int,assists int,steals int,blocks int,turnovers int,primary key(game_id,player_id));
insert into players(name,jersey_number,active) select 'Fixture',i,true from generate_series(1,10)i;`);
for (const t of ["players", "games", "player_stats"]) {
  await sql(
    `alter table ${t} enable row level security;create policy permissive_fixture on ${t} for all using(true) with check(true);grant all on ${t} to anon,authenticated`,
  );
}
const migration = readFileSync("migrations/001_league.sql", "utf8");
const doc = readFileSync("migrations/STAGING.md", "utf8");
assert.equal(doc.split("```sql\n")[1].split("```")[0], migration);
const preflight = readFileSync("migrations/preflight.sql", "utf8");
await sql(preflight);
await sql("alter table public.games disable row level security");
await assert.rejects(sql(migration), /enable RLS/);
await sql("rollback;alter table public.games enable row level security");
await sql(migration);
await sql(preflight);
assert.equal((await db.query("select count(*) n from players")).rows[0].n, 10);

const rows = Array.from({ length: 10 }, (_, i) => ({
  player_id: String(i + 1),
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
await sql("set test.admin='no';set role anon");
await assert.rejects(publish(rows), /permission denied/);
await sql("set role authenticated");
await assert.rejects(publish(rows), /Admin required/);
await sql("set test.admin='yes'");
await assert.rejects(publish([...rows.slice(0, 9), rows[0]]), /Duplicate/);
await assert.rejects(
  publish([...rows.slice(0, 9), { ...rows[9], one_pm: 2 }]),
  /Invalid box/,
);
await publish(rows);
await assert.rejects(publish(rows, uid.replace(/1$/, "2")), /already exists/);
rows[0].one_pm = 1;
await sql(
  `select bd_correct('${uid}','${JSON.stringify(rows)}');select bd_player('1','Edited',42,true,null)`,
);
const approve = "select bd_approve('','Season MVP','1','Review')";
await assert.rejects(sql(approve), /Commissioner required/);
await assert.rejects(
  sql("insert into bd_commissioners values('" + uid + "')"),
  /permission denied/,
);
await sql(
  `reset role; insert into bd_commissioners values('${uid}');set role authenticated;${approve};set role anon`,
);
assert.equal((await db.query("select * from bd_awards")).rows.length, 1);
await sql("reset role");
assert.equal(
  (await db.query("select sum(one_pm) as total from player_stats")).rows[0]
    .total,
  1,
);
assert.equal(
  (await db.query("select count(*) as n from games where completed")).rows[0].n,
  1,
);
const { published, leaders, recommendations } = await import(
  process.cwd() + "/stats.mjs"
);
const id2 = uid.replace(/1$/, "2");
const remove = (v) => sql(`select bd_remove_game('${uid}',${v})`);
const read = async () =>
  published(
    (await db.query("select * from games")).rows.map((g) => ({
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
assert.equal(scoring(await read()), 1);
rows[0].one_pm = 0;
rows[5].one_pm = rows[5].one_pa = 5;
await sql(`select bd_correct('${uid}','${JSON.stringify(rows)}')`);
const edited = await read();
assert.equal(edited.find((g) => g.id === uid).white, 15);
assert.equal(scoring(edited), 6);
assert.equal(leaders(edited).find((s) => s.id === 6).W, 1);
await remove(true);
assert.equal(
  (await db.query("select * from bd_removed_games()")).rows.length,
  1,
);
for (const role of ["anon", "authenticated"]) {
  await sql(`set test.admin='no';set role ${role}`);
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
  assert.equal(leaders(visible).find((s) => s.id === 6).W, 0);
  assert.equal(scoring(visible), undefined);
  assert.equal((await db.query("select * from player_stats")).rows.length, 10);
}
await sql("set test.admin='yes';set role authenticated");
await remove(false);
assert.equal(scoring(await read()), 6);
assert.equal((await db.query("select * from player_stats")).rows.length, 20);
await db.close();
console.log("Database checks passed");
