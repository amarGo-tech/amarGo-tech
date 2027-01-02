// What the backup and the restore share. Messages are in Mongolian because the owner reads them.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const envFile = path.join(root, ".env");
const saved = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
export const setting = (name) => process.env[name] || saved[name];

// Two folders on two disks hold the same files, outside the repository: the dumps are personal data.
export const places = [setting("BACKUP_DIR") ?? path.join(homedir(), "Desktop", "amargo-backups"), setting("BACKUP_COPY_DIR")].filter(Boolean);

// Each of them also holds PostgreSQL's own programs, so either disk alone is enough to work with.
const programs = path.join("tools", "pgsql", "bin");
export function folder() {
  const found = places.find((place) => existsSync(path.join(place, programs, "pg_dump.exe")));
  if (!found) throw new Error(`PostgreSQL-ийн програм олдсонгүй: ${places.map((place) => path.join(place, programs)).join(", ")}`);
  return found;
}
const program = (name) => path.join(folder(), programs, `${name}.exe`);

export const run = (name, args, connection, options) => execFileSync(program(name), args, {
  env: { ...process.env, ...connection }, encoding: "utf8", stdio: "pipe", windowsHide: true, ...options,
});

// Credentials go through the environment so they never appear on a command line.
export function connection(address) {
  const url = new URL(address);
  // Render's short host name only resolves inside Render.
  if (!url.hostname.includes(".")) url.hostname += ".singapore-postgres.render.com";
  return {
    PGHOST: url.hostname, PGPORT: url.port || "5432", PGSSLMODE: url.searchParams.get("sslmode") ?? "require",
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1), PGCONNECT_TIMEOUT: "30",
  };
}

const isBackup = /^amargo-\d{4}-\d\d-\d\d-\d\d-\d\d\.dump$/;
export const backups = (place) => (existsSync(place) ? readdirSync(place).filter((file) => isBackup.test(file)).sort() : []);

// The name holds the local time of the backup.
export function takenAt(file) {
  const [year, month, day, hour, minute] = file.match(/\d+/g).map(Number);
  return new Date(year, month - 1, day, hour, minute);
}

// Everything of the last three days, then the first backup of each day for a month, then of each month.
export function worthKeeping(files, now = new Date()) {
  const periods = new Set();
  return files.filter((file) => {
    const days = (now - takenAt(file)) / 86_400_000;
    const period = days < 3 ? file : file.slice(0, days < 31 ? "amargo-2027-01-02".length : "amargo-2027-01".length);
    return !periods.has(period) && periods.add(period);
  });
}

// Rows per table in a backup file. Line breaks inside values are escaped there, so a line is a row.
async function rowsInFile(file) {
  const reader = spawn(program("pg_restore"), ["--data-only", "--file=-", file], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const closed = new Promise((resolve) => reader.once("error", (error) => resolve(error.message)).once("close", resolve));
  let message = "";
  reader.stderr.on("data", (chunk) => { message += chunk; });
  const rows = new Map();
  let table;
  let rest = "";
  for await (const chunk of reader.stdout.setEncoding("latin1")) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      if (table === undefined) {
        table = /^COPY (.+?) \(.*\) FROM stdin;/.exec(line)?.[1];
        if (table !== undefined) rows.set(table, 0);
      } else if (line.startsWith("\\.")) table = undefined;
      else rows.set(table, rows.get(table) + 1);
    }
  }
  if (await closed) throw new Error(`Хуулбарын файл гэмтсэн байна: ${message.trim().split("\n")[0]}`);
  if (!rows.size) throw new Error("Хуулбарт нэг ч хүснэгт алга");
  return rows;
}

// Puts a backup into an empty database, all or nothing, and compares every table with the file.
export async function restore(file, target) {
  const numbers = (sql) => run("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1"], target, { input: sql }).split(/\r?\n/).filter(Boolean).map(Number);
  const inFile = await rowsInFile(file);
  const [present] = numbers("SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema');");
  if (present) throw new Error(`Энэ сан хоосон биш, ${present} хүснэгттэй байна. Юуг ч өөрчлөөгүй`);
  run("pg_restore", ["--no-owner", "--no-privileges", "--single-transaction", "--dbname", target.PGDATABASE, file], target);
  const restored = numbers([...inFile.keys()].map((table) => `SELECT count(*) FROM ${table};`).join("\n"));
  const different = [...inFile].filter(([, rows], index) => rows !== restored[index]).map(([table]) => table);
  if (different.length) throw new Error(`Сэргээсэн мөрийн тоо файлаас зөрлөө: ${different.join(", ")}`);
  return { tables: inFile.size, rows: restored.reduce((sum, rows) => sum + rows, 0) };
}

function removeServer(work) {
  try { run("pg_ctl", ["stop", "-m", "immediate", "-D", path.join(work, "data")], {}, { stdio: "ignore" }); } catch { /* it was not running */ }
  rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

// What a run leaves behind when the computer is switched off in the middle of it.
export function removeLeftovers() {
  for (const place of places.filter((entry) => existsSync(entry))) {
    for (const name of readdirSync(place).filter((entry) => /^check-|\.partial$/.test(entry))) {
      if (Date.now() - statSync(path.join(place, name)).mtimeMs > 3_600_000) removeServer(path.join(place, name));
    }
  }
}

// A private server for one check. As at Render, the user owns the database without being an administrator.
export async function withEmptyDatabase(use) {
  const work = mkdtempSync(path.join(folder(), "check-"));
  const data = path.join(work, "data");
  const password = randomBytes(24).toString("hex");
  const port = await new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => { const free = probe.address().port; probe.close(() => resolve(free)); });
  });
  const admin = { PGHOST: "127.0.0.1", PGPORT: String(port), PGSSLMODE: "disable", PGUSER: "postgres", PGPASSWORD: password, PGDATABASE: "postgres" };
  try {
    writeFileSync(path.join(work, "password"), password);
    run("initdb", ["-D", data, "-U", "postgres", "-E", "UTF8", "--locale=C", "--auth=scram-sha-256", `--pwfile=${path.join(work, "password")}`, "--no-sync"]);
    run("pg_ctl", ["start", "-w", "-D", data, "-l", path.join(work, "log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c fsync=off`], {}, { stdio: "ignore" });
    run("psql", ["-Xq", "-v", "ON_ERROR_STOP=1"], admin, { input: `CREATE ROLE shop LOGIN PASSWORD '${password}';\nCREATE DATABASE shop OWNER shop;\n` });
    return await use({ ...admin, PGUSER: "shop", PGDATABASE: "shop" });
  } finally {
    removeServer(work);
  }
}
