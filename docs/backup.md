# Өгөгдлийн сангийн нөөц хуулбар

Компьютер асаалттай, интернэттэй үед цаг тутам өөрөө ажиллана (Windows-ийн "AmarGo DB backup" даалгавар):

1. Render дээрх сангаас бүтэн хуулбар авна.
2. Түр зуурын хоосон санд бодитоор сэргээж, хүснэгт бүрийн мөрийн тоог тулгана. Зөрвөл тэр хуулбарыг хадгалахгүй.
3. Хоёр дискэнд ижилхэн хадгална.

Сүүлийн 3 өдрийн бүх хуулбар, сүүлийн нэг сарын өдөр бүрийн эхнийх, түүнээс өмнөх сар бүрийн эхнийх үлдэнэ.
24 цагийн турш шинэ хуулбар аваагүй бол Windows мэдэгдэл харуулна. Түүх нь хуулбарын хавтасны `backup.log` файлд бий.

Гараар авах бол төслийн хавтаст: `node scripts/db-backup.mjs`

## Сан устсан, эвдэрсэн үед

Render-ийн төлбөртэй сан байгаа хэрнээ мэдээлэл нь эвдэрсэн бол эхлээд сангийн Recovery хуудсыг үзээрэй: сүүлийн 3 хоногийн (Pro багцад 7) аль ч цаг руу буцааж болдог. Тэр нь болохгүй бол:

1. Render дээр шинэ PostgreSQL үүсгэнэ. Version: 16, Region: Singapore.
2. Шинэ сангийн External Database URL-ийг хуулж авна.
3. Төслийн хавтаст дараах командыг ажиллуулаад, асуухад нь тэр URL-ийг тавина. Хамгийн сүүлийн хуулбар сэргэнэ:

   ```
   node scripts/db-restore.mjs
   ```

   Өөр өдрийнхийг сэргээх бол файлыг нь ард нь бичнэ: `node scripts/db-restore.mjs D:\amargo-backups\amargo-2027-01-02-21-40.dump`

   Хуулбар авснаас хойш орсон захиалга, бүртгэл дотор нь байхгүй.

4. Render дээр customer, store, admin, employee дөрвөн үйлчилгээ бүрийн Environment хэсэгт `DATABASE_URL`-ийг шинэ сангийн Internal Database URL болгож хадгална.
5. Компьютер дээрх төслийн `.env` файлд `BACKUP_DATABASE_URL`-ийг шинэ сангийн External Database URL болгоно. Дараагийн хуулбарууд шинэ сангаас авагдана.

Хоосон биш санд скрипт юу ч бичихгүй, тиймээс ажиллаж байгаа санг дарж бичих аюулгүй. Сэргээлт дундаа тасарвал сан хоосон хэвээр үлдэх тул дахин ажиллуулж болно.

Хэдэн сарын өмнөх хуулбар сэргээхэд сүүлд нэмсэн багана дутуу байж болно. Тэгвэл PowerShell-д `$env:DATABASE_URL = "шинэ сангийн External Database URL"` гээд `npm run db:push` ажиллуулна. Байгаа мөрүүд хэвээр үлдэнэ.

## Төслийн код байхгүй компьютер дээр

Хуулбарын хавтас өөртөө PostgreSQL 16-ийн програмтай. Тэр хавтаст PowerShell нээгээд:

```
tools\pgsql\bin\pg_restore.exe --no-owner --no-privileges --single-transaction --dbname "ШИНЭ САНГИЙН External Database URL" ФАЙЛЫН_НЭР.dump
```

## Шинэ компьютерт тохируулах

1. Хуулбарын хавтсыг `tools` хавтастай нь хоёр диск рүү хуулна. Дотор нь хэрэглэгчдийн хувийн мэдээлэл байгаа тул GitHub руу хэзээ ч оруулахгүй.
2. Төслийн `.env` файлд `BACKUP_DATABASE_URL` (External Database URL), `BACKUP_DIR`, `BACKUP_COPY_DIR` гурвыг бичнэ.
3. Төслийн хавтаст PowerShell нээж цаг тутмын даалгаврыг бүртгэнэ:

   ```powershell
   $action = New-ScheduledTaskAction -Execute conhost.exe -Argument "--headless `"$((Get-Command node).Source)`" scripts\db-backup.mjs" -WorkingDirectory (Get-Location).Path
   $trigger = New-ScheduledTaskTrigger -Once -At 00:05 -RepetitionInterval (New-TimeSpan -Hours 1)
   $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
   Register-ScheduledTask "AmarGo DB backup" -Action $action -Trigger $trigger -Settings $settings -Force
   ```

Render дээрх сан PostgreSQL 17 руу шилжвэл хуулбар авахаа больж, мэдэгдэл гарна. Тэр үед `tools\pgsql` доторх програмыг шинэ хувилбараар солино: https://www.enterprisedb.com/download-postgresql-binaries
