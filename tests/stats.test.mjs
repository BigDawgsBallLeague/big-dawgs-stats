import test from "node:test";
import assert from "node:assert/strict";
import { published, season, leaders, recommendations } from "../stats.mjs";
const dates = [
  "2026-12-26",
  "2026-12-27",
  "2027-01-03",
  "2027-03-21",
  "2027-06-13",
  "2027-06-14",
  "2027-01-10",
];
const games = dates.map((game_date, id) => ({
  game_date,
  id,
  completed: id !== 6,
}));
const rows = games.flatMap(({ id }) =>
  ["Black", "White"].map((team, i) => ({
    game_id: id,
    team,
    player_id: i,
    one_pm: i ? 0 : 2,
    one_pa: i ? 0 : 4,
    two_pm: i ? 0 : 4,
    two_pa: i ? 0 : 5,
    rebounds: i ? 0 : 10,
    assists: !i && id > 2 ? 10 : 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
  })),
);
const all = published(games, rows);
test("only completed games, inclusive season and month boundaries", () => {
  assert.equal(all.length, 6);
  assert.equal(season(all).length, 4);
  assert.equal(season(all, "2027-01").length, 1);
});
test("scoring, wins, shooting, doubles and per-game denominators", () => {
  const [s, t] = leaders(season(all), false);
  assert.deepEqual(
    [s.GP, s.W, s.L, s["WIN%"], s.PTS, s.FGM, s.FGA, s["2PT%"], s.DD, s.TD],
    [4, 4, 0, 100, 40, 24, 36, 80, 4, 2],
  );
  assert.equal(s["FG%"], 2400 / 36);
  assert.equal(t["FG%"], null);
  assert.equal(t.L, 4);
  assert.equal(leaders(season(all))[0].AST, 5);
});
test("recommendations suppress insufficient data and ties and measure improvement", () => {
  assert.ok(recommendations(all, "2027-01").every((a) => !a.pick));
  assert.equal(
    recommendations(all).find((a) => a.title === "Most Improved Player").pick.n,
    10,
  );
  const tied = published(
    games,
    rows.map((r) => ({ ...r, one_pm: 1, two_pm: 0 })),
  );
  assert.equal(
    recommendations(tied).find((a) => a.title === "Scoring champion").pick,
    null,
  );
  assert.equal(leaders(tied)[0].W, 0);
});
