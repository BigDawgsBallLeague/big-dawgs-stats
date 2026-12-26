# Big Dawgs Ball League

Static Vercel site. Serve the repository root with `python3 -m http.server 8137 --bind 127.0.0.1`. No build step. The index uses hash navigation including `#admin`. The browser loads Supabase JS from jsDelivr and uses the original project URL and publishable key. Never substitute a service role key. Fonts are bundled with their licenses.

## Before merging or publishing

1. Review a backup and test on a separate Supabase staging copy first. The live schema was unavailable during implementation. In a staging checkout point the client in app.js at staging using **only** its publishable key. The default configuration targets the existing project, including on Vercel previews. Do not use a preview to test writes against live data.
2. Check the actual schema against migrations/001_league.sql. It assumes public.games has a UUID id, date game_date, integer game_number and boolean completed. public.players needs a generated id, name, integer jersey_number and boolean active. public.player_stats needs the existing matching foreign keys, team (Black/White), nine integer counters and one row per game/player. Additional required columns need defaults. Confirm no conflicting bd_* objects. Check public.is_league_admin() returns a boolean based on auth.uid() even inside security-definer functions. Verify its definition and the function owner's privileges before granting access.
3. Audit existing grants and RLS using the dashboard. Public reads must allow the roster, completed games and only statistics of completed games. Anonymous users and non-admin accounts must have no direct write access. Confirm the existing admin membership source is protected. Stop if these conditions fail. The migration preserves all existing policies and does not repair permissive policies. Filtering on the client does not secure raw data.
4. After review, run **migrations/001_league.sql** once manually in the Supabase SQL editor. It adds a nullable photo column, two RLS tables and restricted RPCs in one transaction. Existing rows are retained. This migration requires existing RLS and switches client writes to RPCs. Schedule a scoring pause for cutover. See [Release checklist](RELEASE.md). Photos are cropped to 192px JPEGs and stored in the roster as data URLs. No storage bucket required. Existing public statistics can load without the migration. New admin writes and awards require it.
5. Use the SQL editor to designate an existing authorized admin as commissioner. Replace the placeholder with their actual Supabase Auth user UUID. No browser account can grant this role through the new functions.

```sql
insert into public.bd_commissioners(user_id)
values ('<authorized-admin-uuid>'::uuid) on conflict do nothing;
```

6. In staging, test anonymous, authenticated non-admin, admin and commissioner access, publication and correction on staging-only records. Verify direct REST access and login/logout with the real policies. Confirm Auth's site and allowed redirect URLs match the intended site. Review production changes separately before applying SQL or merging. For rollback follow RELEASE.md. The old frontend cannot publish with the tightened grants.

## League rules and operations

- Season and monthly stats cover completed games dated December 27, 2026 through June 13, 2027 inclusive. History and career highs cover all completed games. A played row counts as one game. Wins divided by games gives win percentage. Ties count as neither wins nor losses. FG includes both shot types. Shooting percentages use aggregate attempts. DD counts at least two double-digit categories including TD games.
- Start five distinct active players per team. The 12-minute clock uses a persistent absolute deadline. Drafts stay on that device and browser under bd-draft. Use one tab and a trusted courtside device. Publishing is atomic and serialized by game number, with checks for reused UUID and date/number. If interrupted, refresh and verify history before retrying or discarding. An existing unfinished database row from the old publishing flow requires manual reconciliation. Corrections replace counters for the same participants. Coordinate edits to avoid overwriting another admin. Delete game reversibly unpublishes a game and keeps its date/number reserved. Use Deleted games → Show deleted games → Restore to reverse. Other open tabs must refresh.
- Only approved decisions are public. Recommendations require two players with at least two appearances each and a unique positive lead. MVP uses PTS + REB + AST + STL + BLK − TO per game. Offense uses PTS + AST and defense STL + BLK. Category champions use per-game averages. Improvement compares MVP averages before and from March 21 with two appearances in each half. Commissioners can select a different participant and provide a public reason. Review decisions after corrections. Reapproval replaces the current winner for that period and award.

## Isolated tests

Run from the repository root with Node 22+ and the static server running. PGlite uses an ephemeral test schema and stub identity. The browser suite needs Python Playwright, Chromium at /usr/bin/chromium and trusted access to jsDelivr. It intercepts Supabase calls and uses fixture data. No live database is needed.

```sh
node --test tests/stats.test.mjs
testdir=$(mktemp -d)
npm install --prefix "$testdir" @electric-sql/pglite@0.6.4
cp tests/database.mjs "$testdir/"
node "$testdir/database.mjs"
python3 tests/browser.py
```
