# Quillion — Stop, Restart & Uninstall Guide (Dev & Production)

**Last Updated:** 2026-12-26  
This guide explains how to **stop**, **restart (without rebuilding after the first build)**, and **fully uninstall/remove** Quillion in both **Development** and **Production / LAN** environments.

---

## 1. Running Again After the First Build (No Rebuild Needed)

Once you have built the images once (`npm run compose:up`), you do **not** need `--build` to start Quillion again.

### Production / LAN Mode (All Services in Docker)
- **Start existing containers (fast):**
  ```powershell
  docker compose --env-file .env -f infra/docker-compose.yml up -d
  ```
- **Stop containers (keeps all DB data, uploads, certs, and models):**
  ```powershell
  npm run compose:down
  ```
- **Restart a single service (e.g., after changing `.env` or rotating JWT keys):**
  ```powershell
  docker compose --env-file .env -f infra/docker-compose.yml restart api
  ```
- **Rebuild ONLY when code changes (e.g., after `git pull`):**
  ```powershell
  docker compose --env-file .env -f infra/docker-compose.yml up -d --build api web-build
  ```
- Open **`https://localhost:8443`** *(or `https://quillion.lan:8443` if hosts/DNS is configured)*.

### Development Mode (Hot Reload API + Angular)
Run only **PostgreSQL** and **Ollama** in Docker, and run Fastify + Angular directly on your host with hot reload:

1. Start database & Ollama (no rebuild):
   ```powershell
   docker compose --env-file .env -f infra/docker-compose.yml up -d postgres ollama
   ```
2. Ensure `.env` points to `localhost` for host dev:
   ```env
   DATABASE_URL=postgres://quillion_app:YOUR_APP_PW@localhost:5432/quillion
   DATABASE_MIGRATE_URL=postgres://quillion_owner:YOUR_OWNER_PW@localhost:5432/quillion
   OLLAMA_BASE_URL=http://localhost:11434
   COOKIE_SECURE=false
   ```
   *(If Postgres port `5432` or Ollama port `11434` are not exposed on localhost in Compose, add temporary `ports:` overrides for dev only—do not expose `5432` on a public LAN.)*
3. Start API (Terminal 1):
   ```powershell
   npm run dev:api
   ```
4. Start Angular dev server with `/api` proxy (Terminal 2):
   ```powershell
   cd apps/web
   npx ng serve --proxy-config proxy.conf.json
   ```
5. Open **`http://localhost:4200`**. Stop with `Ctrl+C` in each terminal and `docker compose --env-file .env -f infra/docker-compose.yml stop postgres ollama`.

> **Tip:** To avoid switching `.env` values back and forth, just keep using the Production/LAN Docker stack (`up -d`) for day-to-day testing—cached rebuilds after code edits take ~30 seconds.

---

## 2. Uninstall / Remove Quillion

Choose the level you need:

### Level A — Stop Only (Fastest, Keeps Everything)
```powershell
npm run compose:down
```
Containers and bridge network are removed. **Database data, uploaded files, Caddy CA cert, and Ollama models are preserved.**

### Level B — Remove Containers + Built Images (Keeps Data & Models)
```powershell
npm run compose:down
docker rmi quillion-api quillion-web-build ollama/ollama:latest pgvector/pgvector:pg16 caddy:2-alpine
```
*(Omit `ollama/ollama:latest` if you want to avoid re-downloading the ~8.6 GB image later.)*

### Level C — Full Wipe (Deletes ALL Data, Users, Uploads & Certs)
> **Warning:** This permanently deletes your database, uploaded documents, and Caddy root CA. Back up first with `powershell -ExecutionPolicy Bypass -File .\infra\scripts\backup.ps1` if you want to keep anything.

```powershell
# 1. Remove containers AND named Docker volumes (pgdata, uploads_data, caddy_data, caddy_config, web_dist)
docker compose --env-file .env -f infra/docker-compose.yml down -v

# 2. Remove Docker images (optional)
docker rmi quillion-api quillion-web-build ollama/ollama:latest pgvector/pgvector:pg16 caddy:2-alpine

# 3. Remove downloaded Ollama models on D: (optional, frees ~2.2 GB)
Remove-Item -Recurse -Force "D:\Development Server\Quillion\ollama-models"

# 4. Remove local secrets & env file (optional)
Remove-Item -Recurse -Force ".\secrets"
Remove-Item -Force ".\.env"

# 5. Remove Caddy's trusted local Root CA from Windows (optional)
certutil -user -delstore Root "Caddy Local Authority - 2026 ECC Root"
```
To remove the source code completely, delete `D:\Development Server\Quillion\Quillion` afterward.

### Windows Desktop / Server Installer Uninstall
Uninstall via **Settings → Apps → Installed apps → Quillion → Uninstall**:
- Automatically clears desktop client AppData (`config.json`, trusted Root CA pin, cookies/session) via `deleteAppDataOnUninstall: true`.
- Back up the database, uploads and `%LOCALAPPDATA%\Quillion\server-data` together before removal. Protect this backup because it contains database credentials and encryption keys.
- **No** (default) removes only the desktop installation. Docker volumes and persistent settings remain. To recover, reinstall as the same Windows user with Docker Desktop running, enable server setup and accept **Reuse saved server settings**. Use the existing administrator login.
- **Yes** runs `bootstrap-server.ps1 -Uninstall` and permanently removes the Quillion Docker containers, volumes, networks and persistent `server-data` folder, including `.env`, keys and local models. If Docker cleanup fails, retain the settings and check `%LOCALAPPDATA%\Quillion\server-setup.log`. The prompt is skipped for upgrades and silent uninstalls.

---

## 3. Troubleshooting: Browser Still Shows "Not Secure" After Trusting Caddy CA
Verify Windows already trusts Caddy's root certificate:
```powershell
curl.exe --ssl-no-revoke https://localhost:8443/api/health
```
If that prints `{"ok":true,"ollama_online":true}` (no SSL error), Windows **already trusts your certificate**. The browser just hasn't reloaded the cert store or cleared a previous warning bypass:
1. **Chrome / Edge / Brave:** Navigate to `chrome://restart` (or `edge://restart` / `brave://restart`) — closing a single window often leaves background processes running!
2. **If you previously clicked "Proceed (unsafe)":** Click the red **Not secure** badge → check the certificate viewer or click **Turn on warnings** / **Re-enable warnings**, then hard-refresh (`Ctrl+Shift+R`) after restarting the browser.
3. **If still untrusted on Chromium (rare Windows user-store quirk):** Check that `Caddy Local Authority - 2026 ECC Root` appears in `certmgr.msc` → **Trusted Root Certification Authorities → Certificates**. If it still only works after a Local Machine import, run in an **elevated** PowerShell:
   ```powershell
   certutil -addstore Root "$env:TEMP\quillion-local-root.crt"
   ```
4. **Firefox:** Firefox uses its own certificate store instead of Windows'. Go to **Settings → Privacy & Security → View Certificates → Authorities → Import**, and select `quillion-local-root.crt`.
5. **Other LAN devices:** Export the public cert (`docker cp quillion-caddy:/data/caddy/pki/authorities/local/root.crt "$env:TEMP\quillion-local-root.crt"`) and trust it once in that device's OS settings.
