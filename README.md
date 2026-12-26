# Big Dawgs Ball League

Static Vercel site. Serve the repository root with `python3 -m http.server 8137 --bind 127.0.0.1`. No build step. The index uses hash navigation including `#admin`. The browser loads Supabase JS from jsDelivr and uses the original project URL and publishable key. Never substitute a service role key. Fonts are bundled with their licenses.

## Before merging or publishing

Use [RELEASE.md](RELEASE.md) for the audit findings, staging checks, commissioner assignment and release sequence. The original project is the default in app.js, including branch previews. Never test writes on that project. The migration disables direct writes by browser roles, including the original scorekeeper. Use the new RPC-based client after cutover.

## League rules and operations

- Season and monthly stats cover completed games dated December 27, 2026 through June 13, 2027 inclusive. History and career highs cover all completed games. A played row counts as one game. Wins divided by games gives win percentage. Ties count as neither wins nor losses. FG includes both shot types. Shooting percentages use aggregate attempts. DD counts at least two double-digit categories including TD games.
- Start five distinct active players per team. The 12-minute clock uses a persistent absolute deadline. Drafts stay on that device and browser under bd-draft. Use one tab and a trusted courtside device. Publishing is atomic and serialized by game number, with checks for reused UUID and date/number. If interrupted, refresh and verify history before retrying or discarding. An existing unfinished database row from the old publishing flow requires manual reconciliation. Corrections replace counters for the same participants. Coordinate edits to avoid overwriting another admin. Delete game reversibly unpublishes a game and keeps its date/number reserved. Use Deleted games → Show deleted games → Restore to reverse. Other open tabs must refresh.
- Only approved decisions are public. Recommendations require two players with at least two appearances each and a unique positive lead. MVP uses PTS + REB + AST + STL + BLK − TO per game. Offense uses PTS + AST and defense STL + BLK. Category champions use per-game averages. Improvement compares MVP averages before and from March 21 with two appearances in each half. Commissioners can select a different participant and provide a public reason. Review decisions after corrections. Reapproval replaces the current winner for that period and award.

## Isolated tests

Run from the repository root with Node 22+ and the static server running. PGlite uses an ephemeral test schema and stub identity. The browser suite needs Python Playwright, Chromium at /usr/bin/chromium and trusted access to jsDelivr. It intercepts Supabase calls and uses fixture data. No live database is needed.

```sh
node --test tests/stats.test.mjs
testdir=$(mktemp -d)
npm install --prefix "$testdir" @electric-sql/pglite@0.6.4 pg@8.23.1
cp tests/database.mjs tests/native.mjs "$testdir/"
node "$testdir/database.mjs"
BD_CAPTURE="$testdir/requests.json" python3 tests/browser.py
# Optional replay on a fresh private PostgreSQL 17 cluster. Set the local bin path first.
BD_CAPTURE="$testdir/requests.json" BD_TEST_PGBIN=/path/to/postgres/bin node "$testdir/native.mjs"
```
