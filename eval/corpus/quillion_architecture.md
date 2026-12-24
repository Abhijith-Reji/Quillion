# Quillion Architecture Overview

## Transport Security
Quillion runs exclusively over mandatory local HTTPS using Caddy 2 with `tls internal` on `https://quillion.lan`. On Windows hosts where IIS occupies port 80, Caddy maps host port `8080` to `80` and `8443` to `443`.

## Authentication Strategy
Access tokens are short-lived 15-minute JWTs signed with EdDSA (Ed25519) and stored strictly in memory inside an Angular Signal. Refresh tokens are opaque 256-bit secrets stored only as SHA-256 hashes in PostgreSQL and sent via the HttpOnly `quillion_rt` cookie.

## Multi-Tab Refresh Coordination
Across browser tabs, Quillion serializes token rotation using `navigator.locks.request('quillion-auth-refresh')` and propagates sign-out events instantly using `BroadcastChannel`.

## Data Isolation
Every tenant-scoped PostgreSQL table enforces Row-Level Security (`FORCE ROW LEVEL SECURITY`) with a non-superuser database role named `quillion_app`.
