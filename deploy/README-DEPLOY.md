# Panduan Deploy & Rollback — Kanban Board PWA

Runbook ini adalah panduan manual untuk pemilik. Tidak ada perintah yang dijalankan otomatis oleh repo.
Semua nilai di bawah adalah placeholder; ganti `<...>` dengan nilai produksi di mesin target dan
**jangan pernah** men-commit `.env`, domain pribadi, IP pribadi, username OS, password, atau hash asli ke Git.

Asumsi target: VPS Linux `x86_64` (Ubuntu 24.04), PostgreSQL lokal, aplikasi bind hanya ke `127.0.0.1:8080`,
akses publik lewat Cloudflare Tunnel.

## 1. Siapkan direktori & `.env` produksi

```bash
sudo useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin <APP_USER>
sudo mkdir -p <APP_DIR>
sudo chown <APP_USER>:<APP_USER> <APP_DIR>
sudo chmod 750 <APP_DIR>
```

Buat `<APP_DIR>/.env` (contoh isi, ganti placeholder):

```dotenv
APP_ENV=production
APP_TIMEZONE=Asia/Jakarta
BIND_ADDR=127.0.0.1:8080
PUBLIC_ORIGIN=https://kanban.example.com
COOKIE_SECURE=true
TRUST_CLOUDFLARE_PROXY=true
DATABASE_URL=postgres://<DB_USER>:<DB_PASSWORD>@127.0.0.1:5432/<DB_NAME>?sslmode=disable
AUTH_USERNAME=<AUTH_USERNAME>
AUTH_PASSWORD_HASH=<BCRYPT_HASH>
SESSION_TTL_HOURS=168
```

Amankan file: `sudo chown root:<APP_USER> <APP_DIR>/.env && sudo chmod 640 <APP_DIR>/.env`.

Buat hash bcrypt tanpa menaruh password di argumen CLI (hindari bocor ke shell history/`ps`).
`htpasswd` berasal dari paket `apache2-utils` (tidak terpasang default di Ubuntu 24.04):

```bash
sudo apt-get install -y apache2-utils
read -rsp 'Password: ' APP_PASS; echo
printf '%s\n' "$APP_PASS" | htpasswd -niBC 12 '<AUTH_USERNAME>' | cut -d: -f2
unset APP_PASS
```

`read -rsp` menyembunyikan input, dan `htpasswd -i` membaca password dari stdin (bukan argv). Salin hasil `$2y$...` ke `AUTH_PASSWORD_HASH`. `COOKIE_SECURE=true` dan `TRUST_CLOUDFLARE_PROXY=true`
wajib untuk akses HTTPS lewat Cloudflare Tunnel; `TRUST_CLOUDFLARE_PROXY` hanya membaca `CF-Connecting-IP`
bila koneksi berasal dari loopback (`127.0.0.1` / `::1`).

## 2. Build single-binary (serial)

Jalankan di checkout repo (bukan paralel dengan build lain):

```bash
bash deploy/build-local.sh
```

Script akan build frontend (`NODE_OPTIONS=--max-old-space-size=1024`), menyalin `frontend/dist/` ke
`backend/internal/webui/assets/` (tanpa menghapus `.gitkeep`), build `tmp/kanbanboard`, dan mencetak
`sha256sum tmp/kanbanboard`. Catat checksum untuk verifikasi rilis.

Salin binary ke target dan simpan salinan rilis sebelumnya untuk rollback:

```bash
sudo cp <APP_DIR>/kanbanboard <APP_DIR>/kanbanboard.prev   # bila sudah ada rilis lama
sudo install -o root -g root -m 0755 tmp/kanbanboard <APP_DIR>/kanbanboard
sha256sum <APP_DIR>/kanbanboard
```

## 3. Backup & migrasi database

Lakukan backup sebelum migrasi:

```bash
sudo -u postgres pg_dump -Fc -d <DB_NAME> -f <BACKUP_DIR>/kanban-$(date +%F-%H%M%S).dump
```

Jalankan migrasi idempoten dari binary baru (binary membaca `.env` dari working directory `<APP_DIR>`):

```bash
cd <APP_DIR>
sudo -u <APP_USER> ./kanbanboard -migrate
```

Seed data dummy hanya untuk lingkungan kosong/uji, **jangan** dijalankan di produksi berisi data asli:

```bash
# opsional, hanya bila tabel tasks masih kosong dan memang diinginkan
cd <APP_DIR> && sudo -u <APP_USER> ./kanbanboard -seed
```

## 4. Pasang layanan systemd

```bash
sudo cp deploy/kanbanboard.service.example /etc/systemd/system/kanbanboard.service
sudoedit /etc/systemd/system/kanbanboard.service   # ganti <APP_USER> dan <APP_DIR>
sudo systemctl daemon-reload
sudo systemctl enable --now kanbanboard
sudo systemctl status kanbanboard --no-pager
```

Layanan sudah memakai `NoNewPrivileges=yes`, `PrivateTmp=yes`, `ProtectSystem=strict`, dan `Restart=on-failure`.
Cek log tanpa membocorkan rahasia: `sudo journalctl -u kanbanboard -n 50 --no-pager`.

## 5. Arahkan Cloudflare Tunnel

Di konfigurasi tunnel (di luar repo), arahkan hostname publik ke origin lokal:

```yaml
ingress:
  - hostname: kanban.example.com
    service: http://127.0.0.1:8080
  - service: http_status:404
```

Jangan membuka port `8080` (atau port aplikasi lain) di firewall publik; cukup Cloudflare Tunnel yang menghubungi loopback.
Pastikan `PUBLIC_ORIGIN=https://kanban.example.com` sama persis dengan hostname publik agar proteksi CSRF/Origin lolos.

## 6. Verifikasi pasca-deploy

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -sI http://127.0.0.1:8080/ | grep -iE 'HTTP/|cache-control|x-content-type-options|x-frame-options|referrer-policy|content-security-policy'
curl -sI http://127.0.0.1:8080/sw.js | grep -i cache-control
curl -s http://127.0.0.1:8080/api/tidak-ada   # harus JSON 404, bukan index.html
curl -fsS https://kanban.example.com/healthz
```

Uji manual di browser: buka `https://kanban.example.com/login`, login, buat/ubah/hapus tugas, logout,
lalu cek cookie sesi ber-`Secure` dan DevTools Network memastikan `/api/*` tidak di-cache Service Worker.

## 7. Rollback binary & database

Migrasi bersifat maju (forward-only), jadi rollback yang aman adalah mengembalikan binary **dan** database
ke titik backup sebelum rilis.

1. Hentikan layanan:
   ```bash
   sudo systemctl stop kanbanboard
   ```
2. Rollback binary:
   ```bash
   sudo cp <APP_DIR>/kanbanboard.prev <APP_DIR>/kanbanboard
   sha256sum <APP_DIR>/kanbanboard   # cocokkan dengan checksum rilis sebelumnya
   ```
3. Rollback database hanya bila migrasi rilis baru mengubah skema atau data perlu dipulihkan.
   **Jangan** menghentikan layanan `postgresql` bersama di VPS; hanya service `kanbanboard` yang sudah berhenti di langkah 1.
   ```bash
   sudo -u postgres dropdb --if-exists <DB_NAME>
   sudo -u postgres createdb -O <DB_USER> <DB_NAME>
   sudo -u postgres pg_restore --no-owner --role=<DB_USER> -d <DB_NAME> <BACKUP_DIR>/<dump-sebelum-rilis>.dump
   ```
   `--no-owner --role=<DB_USER>` membuat objek dimiliki role PostgreSQL `<DB_USER>` tanpa bergantung pada role pembuat dump.
   Verifikasi kepemilikan objek, misalnya `sudo -u postgres psql -d <DB_NAME> -c "SELECT tablename, tableowner FROM pg_tables WHERE schemaname='public'"` — semua tabel aplikasi harus milik `<DB_USER>`.
   (Sesuaikan nama database/user dengan `.env`; jangan pernah menimpa database lain di mesin yang sama.)
4. Jalankan layanan versi lama dan verifikasi fungsional:
   ```bash
   sudo systemctl start kanbanboard
   curl -fsS http://127.0.0.1:8080/healthz
   sudo journalctl -u kanbanboard -n 30 --no-pager
   ```
   Lalu buka `https://kanban.example.com/login` di browser, login dengan kredensial produksi, dan pastikan daftar tugas benar-benar tampil (baca/list `/api/tasks` sukses) serta data hasil restore sesuai backup. `/healthz` saja tidak cukup untuk membuktikan DB dan sesi sehat.
5. Bila rollback hanya binary (tanpa perubahan skema), langkah 3 boleh dilewati; tetap verifikasi login dan daftar tugas di langkah 4.
