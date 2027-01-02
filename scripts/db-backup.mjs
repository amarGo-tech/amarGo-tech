// Backs up the live database: dump, restore into a private empty database, compare, keep on two disks.
// The scheduled task "AmarGo DB backup" runs this every hour; docs/backup.md tells how to restore.
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import {
  backups, connection, folder, places, removeLeftovers, restore, root, run, setting, takenAt, withEmptyDatabase, worthKeeping,
} from "./postgres-tools.mjs";

function log(line) {
  console.log(line);
  for (const place of places) {
    // A full or missing disk must not stop the run; the notification below reports it.
    try { appendFileSync(path.join(place, "backup.log"), `${new Date().toISOString()} ${line}\n`); } catch { /* see above */ }
  }
}

// Shown by Windows in the corner of the screen until the next run an hour later.
function notify(text) {
  const script = `
    $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $note = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent('ToastText02')
    $lines = $note.GetElementsByTagName('text')
    $null = $lines.Item(0).AppendChild($note.CreateTextNode('AmarGo'))
    $null = $lines.Item(1).AppendChild($note.CreateTextNode($env:BACKUP_NOTE))
    $toast = [Windows.UI.Notifications.ToastNotification]::new($note)
    $toast.Tag = 'backup'
    $toast.Group = 'AmarGo'
    $toast.ExpirationTime = [DateTimeOffset]::Now.AddHours(1)
    $sender = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($sender).Show($toast)`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { env: { ...process.env, BACKUP_NOTE: text }, stdio: "ignore", windowsHide: true });
}

async function takeBackup() {
  // The live database is named explicitly in .env, so a stale DATABASE_URL is never backed up.
  const live = setting("BACKUP_DATABASE_URL");
  if (!live) throw new Error(".env файлд BACKUP_DATABASE_URL алга");
  // Local time, in a form that still sorts by date.
  const name = `amargo-${new Date().toLocaleString("sv-SE").slice(0, 16).replace(/[: ]/g, "-")}.dump`;
  const partial = path.join(folder(), `${name}.partial`);
  try {
    run("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--file", partial], connection(live));
    const { tables, rows } = await withEmptyDatabase((database) => restore(partial, database));
    if (!rows) throw new Error("Ажиллаж буй сан хоосон байна");
    renameSync(partial, path.join(folder(), name));
    log(`OK ${name}: ${Math.round(statSync(path.join(folder(), name)).size / 1024)} KB, сэргээж шалгасан (${tables} хүснэгт, ${rows} мөр)`);
  } finally {
    rmSync(partial, { force: true });
  }
}

// Every folder ends up with the same files, also when one of the disks was away for a while.
function share() {
  for (const from of places) {
    for (const to of places.filter((place) => place !== from)) {
      mkdirSync(to, { recursive: true });
      const there = new Set(backups(to));
      for (const file of backups(from).filter((entry) => !there.has(entry))) {
        const source = path.join(from, file);
        const copy = path.join(to, `${file}.partial`);
        copyFileSync(source, copy);
        if (!readFileSync(copy).equals(readFileSync(source))) throw new Error(`${file} файл ${to} руу буруу хуулагдлаа`);
        renameSync(copy, path.join(to, file));
      }
    }
  }
  for (const place of places) {
    const keep = new Set(worthKeeping(backups(place)));
    for (const file of backups(place).filter((entry) => !keep.has(entry))) rmSync(path.join(place, file));
    copyFileSync(path.join(root, "docs", "backup.md"), path.join(place, "СЭРГЭЭХ ЗААВАР.txt"));
  }
}

let problem = "";
try {
  removeLeftovers();
  await takeBackup();
  share();
} catch (error) {
  problem = String(error.stderr || error.message).trim().split("\n")[0];
  log(`FAILED ${problem}`);
  process.exitCode = 1;
}
const late = places.filter((place) => {
  const newest = backups(place).at(-1);
  return !newest || Date.now() - takenAt(newest) > 86_400_000;
});
if (late.length) notify(`Нөөц хуулбар 24 цаг гаруй шинэчлэгдсэнгүй: ${late.join(", ")}. ${problem}`);
