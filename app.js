import {
  points as pts,
  score,
  published,
  season,
  leaders,
  categories,
  line,
  recommendations,
} from "./stats.mjs";
let db;
const connect = (createClient) =>
    createClient(
      "https://fxmuwlkkhcqmzsuuiwiu.supabase.co",
      "sb_publishable_XACYQln__PGmxZQUVA064w_ZtHlqziQ",
    ),
  $ = (x) => document.getElementById(x),
  fields = [
    "one_pm",
    "one_pa",
    "two_pm",
    "two_pa",
    "rebounds",
    "assists",
    "steals",
    "blocks",
    "turnovers",
  ],
  teams = ["Black", "White"];
let players = [],
  games = [],
  draft = null,
  selected = null,
  busy = false,
  authorized = false;
try {
  draft = JSON.parse(localStorage.getItem("bd-draft"));
} catch {}
const esc = (x) =>
    String(x).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    ),
  name = (id) => players.find((p) => String(p.id) === String(id))?.name || id,
  check = (r) => {
    if (r.error) throw Error(r.error.message);
    return r.data;
  },
  run = async (f) => {
    try {
      await f();
    } catch (e) {
      $("status").textContent =
        e.message || "Unable to connect to league data.";
    }
  },
  save = () => localStorage.setItem("bd-draft", JSON.stringify(draft));
$("date").value = new Date().toLocaleDateString("sv-SE");
$("start").onclick = () =>
  run(async () => {
    if (!authorized) return;
    $("status").textContent = "";
    if (draft) throw Error("Finish current game first");
    let a = [...document.querySelectorAll("[data-team]:checked")];
    if (
      a.length !== 10 ||
      a.filter((x) => x.dataset.team === "Black").length !== 5 ||
      new Set(a.map((x) => x.value)).size !== 10
    )
      throw Error("Choose five different players per team");
    if (
      !$("date").value ||
      !Number.isInteger(+$("num").value) ||
      +$("num").value < 1
    )
      throw Error("Enter valid date and game number");
    if (
      games.some(
        (g) =>
          g.game_date === $("date").value && g.game_number === +$("num").value,
      )
    )
      throw Error("Game already published");
    draft = {
      id: crypto.randomUUID(),
      date: $("date").value,
      num: +$("num").value,
      rows: a.map((x) => ({
        player_id: x.value,
        team: x.dataset.team,
        ...Object.fromEntries(fields.map((f) => [f, 0])),
      })),
      events: [],
    };
    save();
    live();
  });
const actions = [
  ["1PT MADE", ["one_pm", "one_pa"]],
  ["1PT MISS", ["one_pa"]],
  ["2PT MADE", ["two_pm", "two_pa"]],
  ["2PT MISS", ["two_pa"]],
  ["REB", ["rebounds"]],
  ["AST", ["assists"]],
  ["STL", ["steals"]],
  ["BLK", ["blocks"]],
  ["TO", ["turnovers"]],
];
// Only used while the original schema is still serving this site. Never
// fall back on RPC errors. Reuse a draft id without overwriting a final game.
async function publishOriginal(game) {
  const pending = {
    id: game.id,
    game_date: game.date,
    game_number: game.num,
    completed: false,
  };
  const insert = await db.from("games").insert(pending);
  if (insert.error?.code === "23505") {
    const old = check(
      await db.from("games").select("*").eq("id", game.id).maybeSingle(),
    );
    if (
      !old ||
      old.completed ||
      old.game_date !== game.date ||
      old.game_number !== game.num
    )
      throw Error("Game already exists. Check Game History before retrying.");
  } else check(insert);
  const lines = game.rows.map((r) => ({ ...r, game_id: game.id }));
  const saved = await db.from("player_stats").insert(lines);
  if (saved.error?.code === "23505") {
    const existing = check(
      await db.from("player_stats").select("*").eq("game_id", game.id),
    );
    if (
      existing.length !== lines.length ||
      !lines.every((row) =>
        existing.some((other) =>
          Object.keys(row).every((k) => row[k] === other[k]),
        ),
      )
    )
      throw Error(
        "Saved box score differs. Keep your draft and contact the commissioner.",
      );
  } else check(saved);
  check(
    await db
      .from("games")
      .update({ completed: true })
      .eq("id", game.id)
      .eq("completed", false)
      .select("id")
      .single(),
  );
}
function live() {
  $("setup").hidden = !!draft;
  $("admin").classList.toggle("playing", !!draft && authorized);
  if (!draft || !authorized) {
    $("live").innerHTML = "";
    return;
  }
  if (!draft.rows.some((r) => r.player_id === selected))
    selected = draft.rows[0].player_id;
  $("live").innerHTML =
    '<div class="clock" id="clock">12:00</div><div style="text-align:center"><button id="clockstart">Start clock</button></div><div class="teams">' +
    teams
      .map(
        (t) =>
          '<div class="team ' +
          t +
          '"><h2>' +
          t +
          " " +
          score(draft.rows, t) +
          "</h2>" +
          draft.rows
            .filter((r) => r.team === t)
            .map(
              (r) =>
                '<button data-player="' +
                esc(r.player_id) +
                '" class="' +
                (selected === r.player_id ? "sel" : "") +
                '">' +
                "#" +
                esc(player(r.player_id)?.jersey_number) +
                " " +
                esc(name(r.player_id)) +
                " · " +
                pts(r) +
                "</button>",
            )
            .join("") +
          "</div>",
      )
      .join("") +
    "</div><h3>" +
    esc(name(selected)) +
    '</h3><div class="actions">' +
    actions
      .map((a, i) => '<button data-act="' + i + '">' + a[0] + "</button>")
      .join("") +
    '</div><button id="undo">Undo</button><button id="finish">Publish game</button><button id="discard">Discard draft</button><div class="scroll">' +
    box(draft.rows) +
    "</div>";
  $("clockstart").onclick = () => {
    if (!draft.deadline) {
      draft.deadline = Date.now() + 720000;
      save();
      tick();
    }
  };
  tick();
  document.querySelectorAll("[data-player]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = b.dataset.player;
        live();
      }),
  );
  document.querySelectorAll("[data-act]").forEach(
    (b) =>
      (b.onclick = () => {
        if (busy || !authorized || !draft) return;
        let fs = actions[+b.dataset.act][1];
        fs.forEach(
          (f) => draft.rows.find((r) => r.player_id === selected)[f]++,
        );
        draft.events.push({ id: selected, fs });
        save();
        live();
      }),
  );
  $("undo").onclick = () => {
    if (busy || !authorized || !draft) return;
    let e = draft.events.pop();
    if (e) {
      e.fs.forEach((f) => draft.rows.find((r) => r.player_id === e.id)[f]--);
      save();
      live();
    }
  };
  $("discard").onclick = () => {
    if (!busy && authorized && confirm("Discard draft?")) {
      draft = null;
      save();
      live();
    }
  };
  $("finish").onclick = () =>
    run(async () => {
      if (
        busy ||
        !authorized ||
        !confirm(
          "Publish " +
            draft.date +
            " game " +
            draft.num +
            "? Black " +
            score(draft.rows, "Black") +
            " – White " +
            score(draft.rows, "White"),
        )
      )
        return;
      busy = true;
      try {
        if (legacy) await publishOriginal(draft);
        else
          check(
            await db.rpc("bd_publish", {
              gid: draft.id,
              played: draft.date,
              number_in_day: draft.num,
              lines: draft.rows,
            }),
          );
        draft = null;
        save();
        live();
        await load();
        $("status").textContent = "Game published";
      } finally {
        busy = false;
      }
    });
}
function tick() {
  if (!draft || !$("clock")) return;
  let s = draft.deadline
    ? Math.max(0, Math.ceil((draft.deadline - Date.now()) / 1000))
    : 720;
  $("clock").textContent =
    String(Math.floor(s / 60)).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0");
  $("clockstart").disabled = !!draft.deadline;
  $("clockstart").textContent = draft.deadline
    ? s
      ? "Clock running"
      : "Time expired"
    : "Start clock";
}
setInterval(tick, 250);
function table(h, rs) {
  return (
    "<table><tr>" +
    h.map((x) => "<th>" + x + "</th>").join("") +
    "</tr>" +
    rs
      .map(
        (r) =>
          "<tr>" + r.map((x) => "<td>" + esc(x) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</table>"
  );
}
function box(rs) {
  return table(
    [
      "Player",
      "Team",
      "PTS",
      "FG",
      "1PT",
      "2PT",
      "REB",
      "AST",
      "STL",
      "BLK",
      "TO",
    ],
    rs.map((r) => [
      name(r.player_id),
      r.team,
      pts(r),
      r.one_pm + r.two_pm + "/" + (r.one_pa + r.two_pa),
      r.one_pm + "/" + r.one_pa,
      r.two_pm + "/" + r.two_pa,
      r.rebounds,
      r.assists,
      r.steals,
      r.blocks,
      r.turnovers,
    ]),
  );
}
let all = [],
  awards = null,
  commissioner = false,
  month = "",
  trendKey = "PTS",
  average = true,
  sort = "PTS",
  direction = -1,
  loaded = false,
  epoch = 0;
const sections = {
  home: "Home",
  leaderboard: "Leaderboard",
  players: "Players",
  games: "Game History",
  awards: "Awards",
};
const months = [
  "2026-12",
  "2027-01",
  "2027-02",
  "2027-03",
  "2027-04",
  "2027-05",
  "2027-06",
];
const date = (
  d,
  options = { month: "short", day: "numeric", year: "numeric" },
) => new Date(d + "T12:00:00").toLocaleDateString("en-US", options);
const period = (m) =>
  m ? date(m + "-01", { month: "long", year: "numeric" }) : "Full season";
const filter = (value = month, id = "period") =>
  `<select aria-label="Period" id="${id}">${["", ...months].map((m) => `<option value="${m}" ${m === value ? "selected" : ""}>${period(m)}</option>`).join("")}</select>`;
const player = (id) => players.find((p) => String(p.id) === String(id));
const link = (id) => `#players/${encodeURIComponent(id)}`;
function avatar(p) {
  const initials = p.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  return `<span class="avatar">${/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.bd_photo) ? `<img alt="" src="${p.bd_photo}">` : esc(initials)}<i>#${esc(p.jersey_number)}</i></span>`;
}
const person = (id) =>
  player(id)
    ? `<a class="person" href="${link(id)}">${avatar(player(id))}${esc(name(id))}</a>`
    : "Unknown player";
const empty = (msg) => `<div class="empty">${msg}</div>`;
const heading = (title, to, label = "View all") =>
  `<div class="row"><h2>${title}</h2>${to ? `<a href="#${to}">${label} ↗</a>` : ""}</div>`;
const grid = (items) => `<div class="grid">${items.join("")}</div>`;
const scroll = (html) => `<div class="scroll">${html}</div>`;
function result(g, expanded = false) {
  if (!g.rows.length)
    return empty(
      date(g.game_date) +
        " · Game " +
        esc(g.game_number) +
        " · Box score unavailable",
    );
  return `<details class="card" ${expanded ? "open" : ""}><summary>${date(g.game_date)} · Game ${esc(g.game_number)} <small>FINAL</small><div class="result"><b>Black</b> ${g.black} <span>–</span> ${g.white} <b>White</b></div>${g.rows.length ? (g.winner ? g.winner + " wins" : "Tie") : "Box score unavailable"}</summary>${scroll(box(g.rows))}</details>`;
}
function awardCards(rows) {
  if (!awards) return empty("Awards unavailable");
  return rows.length
    ? grid(
        rows.map(
          (a) =>
            `<article class="card"><small>${period(a.period)}</small><h3>${esc(a.title)}</h3>${person(a.player_id)}<p>${esc(a.reason)}</p></article>`,
        ),
      )
    : empty("No winners published for this period.");
}
function home() {
  const current = season(all),
    board = leaders(current);
  const sundays = Array.from({ length: 25 }, (_, i) =>
    new Date(Date.UTC(2026, 11, 27 + 7 * i)).toISOString().slice(0, 10),
  );
  return `<section class="hero"><small>2026–27 SEASON</small><h1>BIG DAWGS<br><em>BALL LEAGUE</em></h1><p>5-on-5 basketball &nbsp; / &nbsp; Sundays, 11 AM – 1 PM</p><a class="primary" href="#leaderboard">Leaderboard &nbsp; →</a> <a class="ghost" href="#games">Game history</a></section>
${heading("Season leaders", "leaderboard", "Full stats")}
${grid(
  ["PTS", "REB", "AST", "STL", "BLK"].map((k, i) => {
    const best = board.filter((s) => s[k] > 0).sort((a, b) => b[k] - a[k]);
    const tied = best.filter((s) => s[k] === best[0][k]);
    return `<article class="card leader"><small>${["Points", "Rebounds", "Assists", "Steals", "Blocks"][i]} / game</small><strong>${best.length ? best[0][k].toFixed(1) : "—"}</strong>${
      best.length
        ? tied.length === 1
          ? person(tied[0].id)
          : `<details><summary>${tied.length} tied leaders</summary>${tied.map((s) => person(s.id)).join("")}</details>`
        : "Awaiting results"
    }</article>`;
  }),
)}
<div class="split"><section>${heading("Latest results", "games")}${
    current
      .slice(0, 3)
      .map((g) => result(g))
      .join("") || empty("No published games this season.")
  }</section>
<section>${heading("League schedule")}<details class="card"><summary>December 27, 2026 – June 13, 2027<p>Every Sunday · 11 AM – 1 PM</p></summary>${sundays.map((d) => `<p>${date(d)} · 11 AM – 1 PM</p>`).join("")}</details></section></div>
${heading("Recent awards", "awards")}${awardCards(awards?.slice(0, 3))}`;
}
const cols = [
  "GP",
  "W",
  "L",
  "WIN%",
  ...categories.slice(0, 8),
  "FG%",
  ...categories.slice(8),
  "2PT%",
  "DD",
  "TD",
];
const fmt = (s, k, perGame = average) =>
  s[k] == null
    ? "—"
    : s[k].toFixed(
        k.endsWith("%") || (perGame && categories.includes(k)) ? 1 : 0,
      );
function leaderboard(pool) {
  const rows = leaders(pool, average).sort((a, b) =>
    a[sort] == null
      ? 1
      : b[sort] == null
        ? -1
        : direction * (a[sort] - b[sort]),
  );
  return (
    `<div class="row">${filter()}<div><button data-avg="1" class="${average ? "sel" : ""}">Per game</button><button data-avg="0" class="${!average ? "sel" : ""}">Totals</button></div></div>` +
    (rows.length
      ? scroll(
          `<table class="board"><thead><tr><th>Player</th>${cols.map((k) => `<th><button data-sort="${k}">${k} ${sort === k ? (direction === 1 ? "↑" : "↓") : ""}</button></th>`).join("")}</tr></thead><tbody>${rows.map((s) => `<tr><td>${person(s.id)}</td>${cols.map((k) => `<td class="${sort === k ? "highlight" : ""}">${fmt(s, k)}</td>`).join("")}</tr>`).join("")}</tbody></table>`,
        ) +
        "<p>Scroll for more stats · DD includes triple-doubles. Ties count toward GP only.</p>"
      : empty("No published stats for this period."))
  );
}
function profile(p, pool) {
  const history = (games) =>
    games.flatMap((g) =>
      g.rows
        .filter((r) => r.player_id === p.id)
        .map((r) => ({ g, r, ...line(r) })),
    );
  const logs = history(pool),
    career = history(all),
    s = leaders(pool).find((x) => x.id === p.id);
  const trend = [...logs].reverse(),
    max = Math.max(1, ...trend.map((r) => r[trendKey]));
  return (
    `<a href="#players">← All players</a><h1 class="person">${avatar(p)}${esc(p.name)}</h1>${filter()}` +
    (s
      ? heading("Per game") +
        scroll(table(cols, [cols.map((k) => fmt(s, k, true))])) +
        heading("Performance trend") +
        `<select aria-label="Trend metric" id="trendKey">${categories
          .slice(0, 6)
          .map(
            (k) => `<option ${trendKey === k ? "selected" : ""}>${k}</option>`,
          )
          .join("")}</select>` +
        scroll(
          `<div class="chart">${trend.map((r) => `<div><b>${r[trendKey]}</b><span style="height:${(120 * r[trendKey]) / max}px"></span>${r.g.game_date.slice(5)}<br>G${r.g.game_number}</div>`).join("")}</div>`,
        ) +
        heading("Game log") +
        scroll(
          table(
            ["Date", "Game", "Team", ...categories],
            logs.map((r) => [
              r.g.game_date,
              r.g.game_number,
              r.r.team,
              ...categories.map((k) => r[k]),
            ]),
          ),
        )
      : empty("No games in this period.")) +
    heading("Career highs") +
    (career.length
      ? grid(
          categories.slice(0, 5).map((k) => {
            const high = career.reduce((a, b) => (a[k] >= b[k] ? a : b));
            return `<article class="card"><small>${k}</small><strong>${high[k]}</strong>${date(high.g.game_date)} · G${high.g.game_number}</article>`;
          }),
        )
      : empty("No published records."))
  );
}
function directory() {
  if (!players.length)
    return empty(loaded ? "No players available." : "Loading roster…");
  const cards = players.map(
    (p) =>
      `<a class="card roster-card" href="${link(p.id)}">${avatar(p)}<strong>#${esc(p.jersey_number)}</strong><h3>${esc(p.name)}</h3></a>`,
  );
  if (players.length === 14)
    cards.push(
      `<article class="card"><small>Player 15</small><h3>TBD</h3>${authorized && !legacy ? '<a href="#admin/tbd" class="primary">Edit</a>' : ""}</article>`,
    );
  return grid(cards);
}
function render() {
  const [route = "home", id] = location.hash.slice(1).split("/"),
    key = route || "home";
  document.querySelector("nav").innerHTML = Object.entries(sections)
    .map(
      ([k, title]) =>
        `<a href="#${k}" class="${key === k ? "current" : ""}">${title}</a>`,
    )
    .join("");
  $("admin").hidden = key !== "admin";
  $("page").hidden = key === "admin";
  if (key === "admin") {
    office();
    return;
  }
  const pool = season(all, month);
  let body = "";
  if (key === "leaderboard") body = leaderboard(pool);
  else if (key === "players") {
    const p = player(id);
    body = p ? profile(p, pool) : directory();
  } else if (key === "games")
    body =
      all
        .map(
          (g, i) =>
            (all[i - 1]?.game_date !== g.game_date
              ? heading(date(g.game_date))
              : "") + result(g),
        )
        .join("") || empty("No published games.");
  else if (key === "awards")
    body =
      filter() +
      awardCards(awards?.filter((a) => !month || a.period === month));
  else {
    $("page").innerHTML = home();
    return;
  }
  $("page").innerHTML =
    `<small>2026–27 SEASON</small><h1>${sections[key]}</h1>` + body;
}
window.onhashchange = () => {
  month = "";
  render();
  window.scrollTo(0, 0);
};
$("page").onchange = (e) => {
  if (e.target.id === "trendKey") {
    trendKey = e.target.value;
    render();
  }
  if (e.target.id === "period") {
    month = e.target.value;
    render();
  }
};
$("page").onclick = (e) => {
  const { avg, sort: k } = e.target.dataset;
  if (avg || k) {
    const x = document.querySelector(".scroll")?.scrollLeft || 0;
    if (avg) average = avg === "1";
    if (k) {
      direction = k === sort ? -direction : -1;
      sort = k;
    }
    render();
    const el = document.querySelector(".scroll");
    if (el) el.scrollLeft = x;
  }
};
let legacy = false;
let signed = false,
  awardMonth = "";
async function pages(factory) {
  const result = [];
  for (let i = 0; ; i += 500) {
    const batch = check(await factory().range(i, i + 499));
    result.push(...batch);
    if (batch.length < 500) return result;
  }
}
async function load() {
  const token = ++epoch;
  const [ps, gs, rs, aw] = await Promise.all([
    pages(() =>
      db.from("players").select("*").order("jersey_number").order("id"),
    ),
    pages(() =>
      db
        .from("games")
        .select("*")
        .eq("completed", true)
        .order("game_date", { ascending: false })
        .order("game_number", { ascending: false })
        .order("id"),
    ),
    pages(() =>
      db.from("player_stats").select("*").order("game_id").order("player_id"),
    ),
    db.from("bd_awards").select("*").order("approved_at", { ascending: false }),
  ]);
  if (token !== epoch) return;
  players = ps;
  games = gs;

  awards = aw.error?.code === "PGRST205" ? [] : aw.data;
  all = published(gs, rs);
  loaded = true;
  $("status").textContent =
    !recoveryUser && signed && !authorized
      ? "This account has no league administrator access."
      : "";
  render();
}
async function auth() {
  const s = check(await db.auth.getSession());
  signed = !!s.session;
  authorized = signed && check(await db.rpc("is_league_admin")) === true;
  const role = authorized ? await db.rpc("bd_commissioner") : null;
  legacy = role?.error?.code === "PGRST202";
  commissioner = role?.data === true;
  render();
  if (!recoveryUser && signed && !authorized)
    $("status").textContent =
      "This account has no league administrator access.";
}
$("login").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    check(
      await db.auth.signInWithPassword({
        email: $("email").value,
        password: $("pw").value,
      }),
    );
    $("pw").value = "";
    await auth();
    if (authorized) await load();
  });
};
$("logout").onclick = () =>
  run(async () => {
    if (busy) return;
    authorized = commissioner = false;
    render();
    check(await db.auth.signOut({ scope: "local" }));
    signed = false;
    render();
    $("status").textContent = "";
  });
let recoveryUser = null;
$("recover").onclick = () =>
  run(async () => {
    if (!$("email").reportValidity()) return;
    $("recover").disabled = true;
    try {
      check(
        await db.auth.resetPasswordForEmail($("email").value.trim(), {
          redirectTo: location.origin + "/",
        }),
      );
      $("status").textContent =
        "Check your email for a reset link. Open it in Safari.";
    } finally {
      $("recover").disabled = false;
    }
  });
$("resetForm").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const message = $("resetMessage");
    if ($("newPassword").value !== $("confirmPassword").value) {
      message.textContent = "The passwords don’t match.";
      return;
    }
    const save = $("resetForm").querySelector("button");
    save.disabled = true;
    try {
      const { user } = check(await db.auth.getUser());
      if (!user || user.id !== recoveryUser)
        throw Error("Please request a fresh reset link.");
      check(await db.auth.updateUser({ password: $("newPassword").value }));
      $("resetForm").reset();
      recoveryUser = null;
      await auth();
      $("status").textContent = "Password saved. You’re signed in.";
    } catch (err) {
      message.textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });
};
function office() {
  $("recover").hidden = signed || !!recoveryUser;
  $("resetForm").hidden = !recoveryUser;
  if (recoveryUser) {
    $("logout").hidden = false;
    $("office").hidden = $("login").hidden = true;
    return;
  }
  $("logout").hidden = !signed;
  $("login").hidden = signed;
  $("office").hidden = !authorized || !loaded;
  if (!authorized || !loaded) {
    $("live").innerHTML =
      $("management").innerHTML =
      $("roster").innerHTML =
        "";
    return;
  }
  $("roster").innerHTML = teams
    .map(
      (team) =>
        `<div><h3>${team}</h3>${players
          .filter((p) => p.active)
          .map(
            (p) =>
              `<label><input type="checkbox" data-team="${team}" value="${esc(p.id)}"> #${esc(p.jersey_number)} ${esc(p.name)}</label>`,
          )
          .join("")}</div>`,
    )
    .join("");
  live();
  if (legacy) {
    $("management").innerHTML =
      '<div class="card">Scorekeeping is available. Finish the database upgrade to manage players, edit games and approve awards.</div>';
    return;
  }
  $("management").innerHTML =
    `<details class="card"><summary>Manage players</summary>${[null, ...players]
      .map(
        (
          p,
        ) => `<form class="playerForm" data-id="${esc(p?.id ?? "")}"><h3>${p ? esc(p.name) : "Add player"}</h3>
<label>Name <input required name="display" value="${esc(p?.name ?? "")}"></label>
<label>Jersey <input name="jersey" type="number" min="0" max="999" required value="${p?.jersey_number ?? ""}"></label>
<label><input name="active" type="checkbox" ${!p || p.active ? "checked" : ""}> Active</label>
<label>Replace photo <input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
<button>Save player</button></form>`,
      )
      .join("")}</details>
<details class="card"><summary>Correct a published game</summary><select id="correct" aria-label="Game"><option value="">Choose game</option>${all.map((g) => `<option value="${g.id}">${date(g.game_date)} · Game ${g.game_number}</option>`).join("")}</select><div id="editor"></div></details>
<details class="card"><summary>Deleted games</summary><button id="listDeleted">Show deleted games</button><div id="deleted"></div></details>
<details class="card"><summary>Review awards</summary>${filter(awardMonth, "awardPeriod")}<p>Requires two eligible players and a unique positive lead. Approval is manual. Review again after corrections.</p><div id="review"></div></details>`;
  review();
  if (location.hash === "#admin/tbd" && players.length === 14) {
    const form = document.querySelector(".playerForm");
    form.closest("details").open = true;
    form.querySelector("h3").textContent = "Player 15 · TBD";
    form.elements.display.placeholder = "Player name";
    requestAnimationFrame(() => form.scrollIntoView({ block: "start" }));
  }
}
$("roster").onchange = (e) => {
  for (const input of document.querySelectorAll("[data-team]"))
    if (input !== e.target && input.value === e.target.value)
      input.disabled = e.target.checked;
};
function review() {
  const eligible = leaders(season(all, awardMonth));
  $("review").innerHTML = recommendations(all, awardMonth)
    .map(({ title, reason, pick }) => {
      const current = awards?.find(
        (a) => a.period === awardMonth && a.title === title,
      );
      return `<form data-title="${title}"><h3>${title}</h3><p>${reason}</p>
<p>${pick ? "Recommended · " + esc(name(pick.id)) + " (" + pick.n.toFixed(2) + ")" : "No clear recommendation"}</p>
${current ? "Published · " + esc(name(current.player_id)) : ""}
${
  commissioner && eligible.length
    ? `<select required aria-label="Winner" name="winner"><option value="">Manual selection</option>${eligible.map((s) => `<option value="${s.id}" ${s.id === pick?.id ? "selected" : ""}>${esc(name(s.id))}</option>`).join("")}</select>
<input required name="reason" placeholder="Public reason for decision" aria-label="Public reason" value="${pick ? reason + " · " + pick.n.toFixed(2) : ""}"><button>Approve and publish</button>`
    : "<p>Commissioner access and published games required.</p>"
}</form>`;
    })
    .join("");
}
$("management").onclick = (e) => {
  const { remove, restore } = e.target.dataset;
  if (
    !authorized ||
    busy ||
    (!remove && !restore && e.target.id !== "listDeleted")
  )
    return;
  run(async () => {
    busy = true;
    try {
      if (!remove && !restore) {
        const rows = check(await db.rpc("bd_removed_games"));
        if (authorized)
          $("deleted").innerHTML =
            rows
              .map(
                (g) =>
                  `<p>${date(g.game_date)} · Game ${esc(g.game_number)} <button data-restore="${esc(g.id)}">Restore</button></p>`,
              )
              .join("") || empty("No deleted games.");
        return;
      }
      const label = remove
        ? $("correct").selectedOptions[0].text
        : e.target.parentElement.innerText;
      if (
        !confirm(
          (remove
            ? "Remove from published results and statistics? "
            : "Restore to published results and statistics? ") + label,
        )
      )
        return;
      check(
        await db.rpc("bd_remove_game", {
          gid: remove || restore,
          removed: !!remove,
        }),
      );
      await load();
      $("status").textContent =
        "Game " +
        (remove ? "deleted" : "restored") +
        ". Review published awards.";
    } finally {
      busy = false;
    }
  });
};
$("management").onchange = (e) => {
  if (e.target.id === "awardPeriod") {
    awardMonth = e.target.value;
    review();
  }
  if (e.target.name === "winner") e.target.form.elements.reason.value = "";
  if (e.target.id !== "correct") return;
  const g = all.find((g) => g.id === e.target.value);
  $("editor").innerHTML = g
    ? `<form data-game="${g.id}">${scroll(`<table><tr><th>Player</th>${fields.map((k) => `<th>${k}</th>`).join("")}</tr>${g.rows.map((r, i) => `<tr><td>${esc(name(r.player_id))}</td>${fields.map((k) => `<td><input type="number" min="0" required name="${i}_${k}" value="${r[k]}"></td>`).join("")}</tr>`).join("")}</table>`)}<button>Save corrections</button> <button type="button" data-remove="${g.id}">Delete game</button></form>`
    : "";
};
async function photo(file) {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height),
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = 192;
  canvas
    .getContext("2d")
    .drawImage(
      img,
      (img.width - side) / 2,
      (img.height - side) / 2,
      side,
      side,
      0,
      0,
      192,
      192,
    );
  img.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}
$("management").onsubmit = (e) => {
  e.preventDefault();
  if (!authorized || busy) return;
  const form = e.target,
    { id, title, game } = form.dataset,
    data = new FormData(form);
  run(async () => {
    busy = true;
    try {
      if (game) {
        const g = all.find((g) => g.id === game);
        const lines = g.rows.map((r, i) => ({
          player_id: r.player_id,
          ...Object.fromEntries(fields.map((k) => [k, +data.get(i + "_" + k)])),
        }));
        if (!confirm("Replace the published statistics for this game?")) return;
        check(await db.rpc("bd_correct", { gid: game, lines }));
      } else if (title) {
        if (
          !commissioner ||
          !confirm(
            "Publish " +
              title +
              " for " +
              name(data.get("winner")) +
              " (" +
              period(awardMonth) +
              ")?",
          )
        )
          return;
        check(
          await db.rpc("bd_approve", {
            award_period: awardMonth,
            award_title: title,
            winner: String(data.get("winner")),
            explanation: data.get("reason"),
          }),
        );
      } else {
        if (
          players.some(
            (p) =>
              String(p.id) !== id &&
              p.jersey_number === Number(data.get("jersey")),
          )
        )
          throw Error("That jersey number is taken. Choose another.");
        const file = data.get("photo");
        check(
          await db.rpc("bd_player", {
            pid: id || null,
            display_name: data.get("display"),
            jersey: +data.get("jersey"),
            enabled: data.has("active"),
            picture: file.size ? await photo(file) : null,
          }),
        );
      }
      await load();
      if (
        location.hash === "#admin/tbd" &&
        !id &&
        form.classList.contains("playerForm")
      )
        location.hash = "players";
      $("status").textContent = "Saved";
    } finally {
      busy = false;
    }
  });
};
render();
$("status").textContent = "Loading league data…";
run(async () => {
  db = connect(
    (
      await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm")
    ).createClient,
  );
  db.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY" && session?.user) {
      recoveryUser = session.user.id;
      $("account").textContent = session.user.email;
      history.replaceState(null, "", location.pathname + "#admin");
      render();
      window.scrollTo(0, 0);
    }
    if (event === "SIGNED_OUT") {
      recoveryUser = null;
      $("resetForm").reset();
      authorized = commissioner = signed = false;
      render();
    }
  });
  await Promise.all([auth(), load()]);
});
