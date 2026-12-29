// Backs up the production database to one file per run.
// Usage: node scripts/db-backup.mjs   (Docker must be running)
// Restore into an empty database: pg_restore --no-owner -d <url> <file>
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Outside the repository: the dumps hold customers' personal data.
const folder = process.env.BACKUP_DIR ?? path.join(homedir(), "Desktop", "amargo-backups");
const keep = 30;
const image = "postgres:17-alpine";
const log = (line) => {
  console.log(line);
  appendFileSync(path.join(folder, "backup.log"), `${new Date().toISOString()} ${line}\n`);
};

// The live database is named explicitly in .env, so a stale DATABASE_URL is never backed up.
function productionUrl() {
  const line = readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/).find((entry) => /^\s*BACKUP_DATABASE_URL\s*=/.test(entry));
  const value = process.env.BACKUP_DATABASE_URL ?? line?.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  if (!value) throw new Error("BACKUP_DATABASE_URL is missing from .env");
  const url = new URL(value);
  // Render's short host name only resolves inside Render.
  if (!url.hostname.includes(".")) url.hostname += ".singapore-postgres.render.com";
  return url;
}

mkdirSync(folder, { recursive: true });
// Local time, in a form that still sorts by date.
const stamp = new Date().toLocaleString("sv-SE").slice(0, 16).replace(/[: ]/g, "-");
const name = `amargo-${stamp}.dump`;
const partial = `${name}.partial`;
try {
  const url = productionUrl();
  // Credentials go through the environment so they never appear on a command line.
  const env = {
    ...process.env,
    PGHOST: url.hostname, PGPORT: url.port || "5432", PGSSLMODE: "require",
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
  };
  const passed = ["PGHOST", "PGPORT", "PGSSLMODE", "PGUSER", "PGPASSWORD", "PGDATABASE"].flatMap((key) => ["-e", key]);
  const docker = (args) => execFileSync("docker", ["run", "--rm", ...passed, "-v", `${folder}:/backup`, image, ...args], { env, encoding: "utf8" });
  docker(["pg_dump", "--format=custom", "--no-owner", "--file", `/backup/${partial}`]);
  const tables = docker(["pg_restore", "--list", `/backup/${partial}`]).split("\n").filter((entry) => entry.includes(" TABLE DATA ")).length;
  if (!tables) throw new Error("The dump contains no table data");
  renameSync(path.join(folder, partial), path.join(folder, name));
  log(`OK ${name} ${Math.round(statSync(path.join(folder, name)).size / 1024)} KB, ${tables} tables`);
  for (const old of readdirSync(folder).filter((file) => /^amargo-.*\.dump$/.test(file)).sort().slice(0, -keep)) {
    rmSync(path.join(folder, old));
  }
} catch (error) {
  rmSync(path.join(folder, partial), { force: true });
  log(`FAILED ${String(error.message).split("\n")[0]}`);
  process.exitCode = 1;
}
