export const first = "2026-12-27",
  last = "2027-06-13";
export const points = (r) => r.one_pm + 2 * r.two_pm;
export const score = (rows, team) =>
  rows.reduce((s, r) => s + (r.team === team ? points(r) : 0), 0);
export const categories = [
  "PTS",
  "REB",
  "AST",
  "STL",
  "BLK",
  "TO",
  "FGM",
  "FGA",
  "2PM",
  "2PA",
];
export function line(r) {
  return {
    PTS: points(r),
    REB: r.rebounds,
    AST: r.assists,
    STL: r.steals,
    BLK: r.blocks,
    TO: r.turnovers,
    FGM: r.one_pm + r.two_pm,
    FGA: r.one_pa + r.two_pa,
    "2PM": r.two_pm,
    "2PA": r.two_pa,
  };
}
export function published(games, stats) {
  const byGame = new Map();
  for (const r of stats) {
    if (!byGame.has(r.game_id)) byGame.set(r.game_id, []);
    byGame.get(r.game_id).push(r);
  }
  return games
    .filter((g) => g.completed)
    .map((g) => {
      const rows = byGame.get(g.id) || [];
      const black = score(rows, "Black"),
        white = score(rows, "White");
      return {
        ...g,
        rows,
        black,
        white,
        winner: black === white ? null : black > white ? "Black" : "White",
      };
    });
}
export function season(games, month = "") {
  return games.filter(
    (g) =>
      g.game_date >= first &&
      g.game_date <= last &&
      g.game_date.startsWith(month),
  );
}
const pct = (a, b) => (b ? (100 * a) / b : null);
export function leaders(games, avg = true) {
  const map = new Map();
  for (const g of games)
    for (const r of g.rows) {
      const id = r.player_id;
      if (!map.has(id))
        map.set(id, {
          id,
          GP: 0,
          W: 0,
          L: 0,
          DD: 0,
          TD: 0,
          ...Object.fromEntries(categories.map((k) => [k, 0])),
        });
      const s = map.get(id),
        l = line(r);
      s.GP++;
      if (g.winner) s[g.winner === r.team ? "W" : "L"]++;
      for (const k of categories) s[k] += l[k];
      const doubles = categories.slice(0, 5).filter((k) => l[k] >= 10).length;
      if (doubles >= 2) s.DD++;
      if (doubles >= 3) s.TD++;
    }
  return Array.from(map.values(), (s) => {
    s["WIN%"] = pct(s.W, s.GP);
    s["FG%"] = pct(s.FGM, s.FGA);
    s["2PT%"] = pct(s["2PM"], s["2PA"]);
    if (avg) for (const k of categories) s[k] /= s.GP;
    return s;
  });
}
const defense = ["STL", "BLK"],
  mvp = ["PTS", "REB", "AST", ...defense, "-TO"];
export function recommendations(games, month = "") {
  const pool = season(games, month),
    board = leaders(pool);
  const rules = month
    ? {
        "Monthly MVP": mvp,
        "Offensive Player of the Month": ["PTS", "AST"],
        "Defensive Player of the Month": defense,
      }
    : {
        "Season MVP": mvp,
        "Scoring champion": ["PTS"],
        "Rebounding champion": ["REB"],
        "Assist champion": ["AST"],
        "Steals champion": ["STL"],
        "Blocks champion": ["BLK"],
        "Defensive Player of the Year": defense,
        "Most Improved Player": null,
        "Best Win Percentage": ["WIN%"],
      };
  const value = (s, keys) =>
    keys.reduce((a, k) => a + (k === "-TO" ? -s.TO : s[k]), 0);
  const half = (early) =>
    new Map(
      leaders(pool.filter((g) => g.game_date < "2027-03-21" === early))
        .filter((s) => s.GP >= 2)
        .map((s) => [s.id, value(s, mvp)]),
    );
  const a = half(true),
    b = half(false);
  return Object.entries(rules).map(([title, keys]) => {
    const reason = keys
      ? "Minimum 2 games · " +
        keys.join(" + ").replace("+ -", "− ") +
        (keys[0] === "WIN%" ? " (wins / games × 100)" : " per game")
      : "Change in MVP average (PTS + REB + AST + STL + BLK − TO) before vs. from March 21 · 2 games each";
    const ranked = board
      .filter((s) => s.GP >= 2)
      .map((s) => ({
        id: s.id,
        n: +(keys ? value(s, keys) : b.get(s.id) - a.get(s.id)).toFixed(6),
      }))
      .filter((x) => Number.isFinite(x.n))
      .sort((x, y) => y.n - x.n);
    const pick =
      ranked.length >= 2 && ranked[0].n > 0 && ranked[0].n > ranked[1].n
        ? ranked[0]
        : null;
    return { title, reason, pick };
  });
}
