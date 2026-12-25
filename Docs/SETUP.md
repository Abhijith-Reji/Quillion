# Quillion — Setup, HTTPS Trust & Local Operations Guide

**Baseline:** Quillion v2.1 (`https://localhost:8443` / `https://quillion.lan:8443`)  
**Last Updated:** 2026-12-26

This guide collects all environment, Docker storage, port mapping, local HTTPS certificate trust, model download, and admin bootstrap notes so you can reproduce or troubleshoot your setup anytime.

---

## 1. Prerequisites & Disk Space Layout (Windows)
- **Installed tools:** Node.js 22+/24+, npm, Angular CLI 22+, Docker Desktop (Compose v5+), Git.
- **Keep Docker off a tight `C:` drive:** Docker Desktop stores images and volumes inside a WSL2 virtual disk (`docker_data.vhdx`). It grows automatically and **does not shrink back** when you delete images.
  - Move it permanently: **Docker Desktop → Settings → Resources → Advanced → Disk image location** → select a folder on a larger drive (e.g., `D:\DockerData`) → **Apply & Restart**.
  - Reclaim build cache safely anytime:
    ```powershell
    docker builder prune -f
    ```
- **Ollama models directory:** Configured in `infra/docker-compose.yml` via:
  ```yaml
  volumes:
    - ${OLLAMA_MODELS_DIR:-../../ollama-models}:/root/.ollama
  ```
  On this machine, that resolves to **`D:\Development Server\Quillion\ollama-models`** (outside the Git repository).

---

## 2. Environment & Secret Keys
1. Copy the template to root `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Edit `.env` to replace default passwords and ensure origins match your HTTPS port:
   ```env
   APP_ORIGIN=https://quillion.lan:8443
   CORS_ORIGINS=https://quillion.lan:8443,https://localhost:8443,https://quillion.lan,https://localhost,http://localhost:4200,http://localhost:3000
   CADDY_HTTP_PORT=8080
   CADDY_HTTPS_PORT=8443
   OLLAMA_MODELS_DIR=../../ollama-models
   ```
3. Generate Ed25519 JWT signing keys and the 32-byte AES-256-GCM master key (saved in gitignored `secrets/`):
   ```powershell
   npm run gen:keys
   ```
   > Never commit `.env` or anything inside `secrets/`.

---

## 3. Port Mapping (Why `8080` / `8443` Instead of `80` / `443`)
On Windows, **IIS (`W3SVC` — World Wide Web Publishing Service)** often reserves port `80` exclusively, causing Caddy to fail with:
`listen tcp 0.0.0.0:80: bind: An attempt was made to access a socket in a way forbidden by its access permissions.`

- **Default setup (no IIS changes needed):** Caddy maps host `8080 → 80` and `8443 → 443`. Access Quillion at **`https://localhost:8443`** (or **`https://quillion.lan:8443`**).
- **Optional port `80` / `443` setup (Linux or Windows with IIS stopped):**
  Stop IIS (`Stop-Service W3SVC`) and set `CADDY_HTTP_PORT=80`, `CADDY_HTTPS_PORT=443` in `.env`, then restart Compose.

---

## 4. Start the Stack
From the repo root (`D:\Development Server\Quillion\Quillion`):
```powershell
npm run compose:up
```
> Root `package.json` passes `--env-file .env` to Docker Compose so your root `.env` is always loaded.

Check container status:
```powershell
docker compose --env-file .env -f infra/docker-compose.yml ps
```
Expected running services: `quillion-postgres` (`healthy`), `quillion-ollama`, `quillion-api`, `quillion-caddy`. (`quillion-web-build` exits `0` after copying the Angular build—that is normal.)

> For **Dev hot-reload start/stop**, restarting without rebuilding, and full uninstall commands, see [Docs/LIFECYCLE.md](./LIFECYCLE.md).

---

## 5. Trust Local HTTPS Certificate (Remove Browser "Not secure" Warning)
Caddy uses `tls internal` to create a private local Root Certificate Authority (CA). Traffic **is** encrypted, but browsers show **"Not secure"** until you trust Caddy's **public** root certificate once.

### On Windows (Current User)
1. Copy the **public** root cert out of Caddy (never copy the private key):
   ```powershell
   docker cp quillion-caddy:/data/caddy/pki/authorities/local/root.crt "$env:TEMP\quillion-local-root.crt"
   ```
2. Install it into Windows Trusted Root Certification Authorities:
   ```powershell
   certutil -user -addstore Root "$env:TEMP\quillion-local-root.crt"
   ```
   Click **Yes** on the confirmation prompt.
3. **Fully close and reopen** your browser (all windows), then reload **`https://localhost:8443`**.
4. *(Optional)* Delete the temp file:
   ```powershell
   Remove-Item "$env:TEMP\quillion-local-root.crt" -Force
   ```

> If you ever delete the `quillion_caddy_data` Docker volume, Caddy generates a new local CA and you must repeat Steps 1–3 once.

### On Other LAN Devices (Phones / Laptops)
1. Copy `quillion-local-root.crt` to the device once and install/trust it as a Root CA in OS settings (on iOS also enable full trust under *Certificate Trust Settings*).
2. Point DNS / hosts to your host machine's LAN IP for `quillion.lan` and open `https://quillion.lan:8443`.

### Optional `quillion.lan` Hosts Entry (Windows Host)
Open Notepad **as Administrator** and add to `C:\Windows\System32\drivers\etc\hosts`:
```text
127.0.0.1 quillion.lan
```
Then visit **`https://quillion.lan:8443`**.

---

## 6. Download Ollama Models (Manual — Stored on `D:`)
Models are intentionally **not** auto-pulled. Pull CPU-friendly defaults directly into the running container (stored in `D:\Development Server\Quillion\ollama-models`):
```powershell
docker exec -it quillion-ollama ollama pull nomic-embed-text
docker exec -it quillion-ollama ollama pull qwen2.5:3b
```
- `nomic-embed-text` (~274 MB) — **required**; matches `VECTOR(768)` in PostgreSQL.
- `qwen2.5:3b` (~1.9 GB) — CPU-friendly default chat model (`llama3.2:3b` is another good 3B alternative; `qwen2.5:7b` works well on stronger GPU/LAN servers).

Verify installed models:
```powershell
docker exec -it quillion-ollama ollama list
```

---

## 7. Seed the Initial Admin User (Single Admin)
Public `/register` always creates standard `role = 'user'` accounts (enforcing `max_users = 10` by default). Migration `004_single_admin.sql` adds `uq_users_single_admin` so PostgreSQL allows **strictly one** `admin` account per instance (`seed-admin.ts` also blocks creating a second admin with a different email, while allowing password resets for the existing admin email). Seed your admin account via CLI:
```powershell
docker exec -it `
  -e ADMIN_EMAIL=admin@quillion.lan `
  -e ADMIN_PASSWORD=YourStrongPasswordHere `
  -e ADMIN_DISPLAY_NAME="Workspace Admin" `
  quillion-api node dist/scripts/seed-admin.js
```
Inside Quillion → **AI Settings** (Admin-Only section), you can:
- Test the Ollama endpoint connection & latency
- Adjust `max_users` account registration limit
- Store or clear an optional **AES-256-GCM encrypted API key**
- View the **User Storage Usage** table across all accounts

---

## 8. Useful Day-to-Day Commands
| Task | Command |
|---|---|
| Start / rebuild stack | `npm run compose:up` |
| Start existing containers (no rebuild) | `docker compose --env-file .env -f infra/docker-compose.yml up -d` |
| Stop stack (keeps data) | `npm run compose:down` |
| API logs | `docker logs -f --tail 50 quillion-api` |
| Health check (HTTPS) | `curl.exe -k https://localhost:8443/api/health` |
| Check Postgres tables | `docker exec quillion-postgres psql -U quillion_owner -d quillion -c "\dt"` |
| Check disk free (`C:` / `D:`) | `Get-PSDrive C, D` |
| Rebuild API / Web locally (typecheck) | `npm run build:api` / `npm run build:web` |

---

## 9. Quick Troubleshooting
- **"Not secure" in Chrome/Edge:** Repeat Section 5 and **fully restart** the browser (all open windows).
- **Port 80 bind error on Windows:** Confirm `CADDY_HTTP_PORT=8080` and `CADDY_HTTPS_PORT=8443` in `.env`.
- **`ollama_online: false` on `/api/health`:** Run `docker logs quillion-ollama` and check **AI Settings → Test Connection** (`http://ollama:11434`).
- **Document stuck in `Failed` with embedding error:** Verify `nomic-embed-text` appears in `ollama list`, then click **Retry** on the document row.
- **Scanned/image-only PDF fails:** Ensure local Tesseract OCR is enabled on the API server (`OCR_ENABLED=true`, included in the API Dockerfile), or use a text-layer PDF, DOCX, PPTX, XLSX, CSV, HTML, TXT, or MD file.
- **First chat reply takes a few seconds:** Normal on CPU-only inference while `qwen2.5:3b` loads into RAM. Subsequent replies stay warm for `30m` (`OLLAMA_KEEP_ALIVE=30m`).

---

## 10. Backups, Restore & JWT Key Rotation
### Backup (Windows PowerShell)
```powershell
.\infra\scripts\backup.ps1
```
Writes `quillion-db-<timestamp>.dump` and `quillion-uploads-<timestamp>.tar.gz` into `..\..\quillion-backups\` (outside Git) and prunes backups older than 14 days.

### Backup / Restore (Linux / bash)
```bash
bash infra/scripts/backup.sh
bash infra/scripts/restore.sh <path-to-db.dump> <path-to-uploads.tar.gz>
```

### Zero-Downtime JWT Key Rotation
```powershell
npm run rotate:jwt
```
Backs up the previous public key to `secrets/jwt-ed25519-public-prev.pem`, generates a new Ed25519 keypair (keeping `master.key` untouched), and prints the new `JWT_KID` and `JWT_PREV_PUBLIC_KEY_PATH` to add to `.env` before restarting `quillion-api`.

---

## 11. Windows All-in-One Installer & Client PWA
- **Build the installer:** `npm run dist:desktop` outputs `apps/desktop/release/Quillion-Setup-1.0.0.exe` (unsigned; SmartScreen shows *More info → Run anyway* until code-signed).
- **Server + Admin wizard (`apps/desktop/build/installer.nsh`):** Runs right after the install-location page. Checks Docker Desktop, optionally resets an existing `quillion_pgdata` / `quillion-postgres` stack (Yes/No prompt, default No), collects Admin Name/Email/Password (passed only via in-memory env vars), and runs `resources/server/bootstrap-server.ps1`:
  - Keeps `.env`, `secrets/` and downloaded models under `%LOCALAPPDATA%\Quillion\server-data` outside the installation folder. This is per Windows account even when the desktop shortcut is installed for everyone. Use the same account and Docker context when reinstalling.
  - On upgrade, setup copies legacy server state before the old installer removes its files. Back up first. When asked to **reuse saved server settings**, choose **Yes** to keep the database and admin login. At the separate **fresh install** prompt, **No** returns to setup. **Yes permanently deletes server data and keys.**
  - Generates Ed25519/AES secrets via `node:22-bookworm-slim` owned by UID `1000` (`node`) so `quillion-api` can read them cleanly.
  - Starts Docker Compose, waits for `/api/health`, seeds the single Admin, and pulls Ollama models **only** if explicitly checked (`~2.5 GB`).
  - Logs progress (never passwords) to `%LOCALAPPDATA%\Quillion\server-setup.log` and surfaces exact errors via `%LOCALAPPDATA%\Quillion\last-setup-error.txt`.
- **First run** — Start Docker Desktop with Linux containers and internet access for the first build. After signing in, open **Settings → Instance → Test Connection** or run `docker exec quillion-ollama ollama list`. Verify both `nomic-embed-text` and `qwen2.5:3b`. Downloads are optional and failures are logged as warnings. Follow section 6 for missing models and test again.
- **Desktop client only** — Clear **Set up Quillion Server on this PC** (checked by default), then use **Ctrl+Shift+S** to enter the server URL.
- **Client PCs (PWA)** — Point `quillion.lan` to the server’s LAN IP in the client’s hosts file or router DNS. Trust the server’s verified Caddy root certificate, then open `https://quillion.lan:8443`. In Chrome or Edge, select **Install app** for a standalone window. Direct IP access requires adding the IP to `infra/Caddyfile` and the full HTTPS origin with port to `CORS_ORIGINS`, then applying the configuration.
- **Local User Manual:** Both the web app (`/assets/manual/`) and installed desktop app (`resources/manual/`, also in System Tray) provide the illustrated `Quillion-User-Manual.pdf` and `.docx`.
