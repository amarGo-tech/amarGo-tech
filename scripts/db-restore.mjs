// Puts a backup into a new, empty database; a database that holds anything is left alone.
// Usage: node scripts/db-restore.mjs          the newest backup
//        node scripts/db-restore.mjs <file>   that backup
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { backups, connection, folder, restore } from "./postgres-tools.mjs";

try {
  const newest = backups(folder()).at(-1);
  const file = process.argv[2] ?? (newest && path.join(folder(), newest));
  if (!file) throw new Error(`${folder()} хавтаст хуулбар алга`);
  console.log(`Сэргээх хуулбар: ${file}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const address = (await terminal.question("Шинэ, хоосон сангийн External Database URL: ")).trim();
  terminal.close();
  if (!URL.canParse(address)) throw new Error("Энэ нь External Database URL биш байна. postgresql:// гэж эхэлсэн хаяг хэрэгтэй");
  const { tables, rows } = await restore(file, connection(address));
  console.log(`\nБүрэн сэргээлээ: ${tables} хүснэгт, ${rows} мөр. Мөрийн тоо бүх хүснэгтэд хуулбартай таарсан.

Одоо шинэ санг холбоно:
1. Render дээр customer, store, admin, employee дөрвөн үйлчилгээний DATABASE_URL = шинэ сангийн Internal Database URL
2. Энэ компьютерын .env файлд BACKUP_DATABASE_URL = шинэ сангийн External Database URL`);
} catch (error) {
  console.error(`\nСэргээж чадсангүй: ${String(error.stderr || error.message).trim()}`);
  process.exitCode = 1;
}
