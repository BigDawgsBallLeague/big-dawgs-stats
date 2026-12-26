// Only a freshly initialized local cluster. No connection URL or external server.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
const socket = mkdtempSync(join(tmpdir(), "bd-test-"));
const dir = join(socket, "data");
const run = (program, ...args) =>
  execFileSync(join(process.env.BD_TEST_PGBIN, program), args, {
    stdio: "inherit",
  });
run(
  "initdb",
  "-D",
  dir,
  "-U",
  "postgres",
  "--locale=C",
  "-E",
  "UTF8",
  "--auth-local=trust",
  "--auth-host=reject",
);
run(
  "pg_ctl",
  "-D",
  dir,
  "-o",
  "-k " + socket + " -c listen_addresses='' -p 55487",
  "-l",
  join(socket, "log"),
  "-w",
  "start",
);
const client = new pg.Client({
  host: socket,
  port: 55487,
  database: "postgres",
  user: "postgres",
});
try {
  await client.connect();
  await (
    await import("./database.mjs")
  ).verify({
    exec: (s) => client.query(s),
    query: (s, params) => client.query(s, params),
  });
} finally {
  await client.end();
  run("pg_ctl", "-D", dir, "-m", "fast", "-w", "stop");
  rmSync(socket, { recursive: true });
}
