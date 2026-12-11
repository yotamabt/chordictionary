# Deploying Chordictionary

This guide takes you from an empty server to a public HTTPS site with the MCP endpoint ready for Claude and
ChatGPT. Everything runs in Docker; the only things you need are a Linux server, Docker, and a domain name.

- [What gets deployed](#what-gets-deployed)
- [1. Requirements](#1-requirements)
- [2. Prepare the server](#2-prepare-the-server)
- [3. Configure](#3-configure)
- [4. Start](#4-start)
- [5. Check that it works](#5-check-that-it-works)
- [6. Connect AI assistants (MCP)](#6-connect-ai-assistants-mcp)
- [7. Day-to-day operations](#7-day-to-day-operations)
- [8. Security checklist](#8-security-checklist)
- [Other ways to deploy](#other-ways-to-deploy)
- [Troubleshooting](#troubleshooting)
- [Environment variables](#environment-variables)

## What gets deployed

```
            internet (80/443)
                  │
          ┌───────▼────────┐   automatic Let's Encrypt certificates,
          │  caddy         │   HTTP → HTTPS redirect, security headers
          └───────┬────────┘
                  │ frontend network
          ┌───────▼────────┐   web app, REST API, /p/<id> pages,
          │  app (Node 22) │   MCP endpoint at /mcp (+ in-chat views)
          └───────┬────────┘
                  │ backend network (internal: no internet, not published)
          ┌───────▼────────┐
          │  mongo 7       │   data in the "mongo-data" volume
          └────────────────┘
```

| Service | Image | Reachable from | Data |
|---|---|---|---|
| `caddy` (profile `https`) | `caddy:2` | the internet, ports 80 and 443 | certificates in `caddy-data` |
| `app` | built from `Dockerfile` | Caddy; on the host at `127.0.0.1:8080` | none (stateless) |
| `mongo` | `mongo:7` | only the app (internal network) | `mongo-data` volume |

## 1. Requirements

- **A Linux server** with a public IP address: any VPS works (Hetzner, DigitalOcean, Linode, AWS Lightsail…).
  1 vCPU, 1 GB RAM and 10 GB disk are plenty for a small community; MongoDB is the largest consumer.
- **A domain name** (or subdomain) you control, e.g. `chords.example.com`.
- **Docker Engine 24+ with the Compose plugin** (`docker compose version` should print v2 or later).
- **Open ports 80 and 443** in the server's firewall / cloud security group. Port 80 is needed for the
  certificate challenge and the HTTPS redirect.

Claude can only reach MCP servers over **public HTTPS on port 443**, so a domain with a real certificate is
required for the MCP features in Claude (ChatGPT has the same expectation).

## 2. Prepare the server

1. **Point your domain at the server.** Create a DNS `A` record (and `AAAA` for IPv6, if the server has one)
   for `chords.example.com` → your server's IP. Wait until `dig +short chords.example.com` returns the IP.
2. **Install Docker** by following the official guide for your distribution:
   <https://docs.docker.com/engine/install/>. Then let your user run it without sudo:
   `sudo usermod -aG docker $USER` and log in again.
3. **Firewall** (example with `ufw`):
   ```sh
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   ```
   Do **not** open 8080 or 27017: the app is only reached through Caddy, and MongoDB is never published.
4. **Get the code:**
   ```sh
   git clone https://github.com/yotamabt/chordictionary.git
   cd chordictionary
   ```

## 3. Configure

Create `.env` from the example and fill in your domain:

```sh
cp .env.example .env
```

```ini
# .env
DOMAIN=chords.example.com
PUBLIC_URL=https://chords.example.com
TRUST_PROXY=1
BIND=127.0.0.1
LOG_LEVEL=info
```

- `DOMAIN` is the name Caddy requests a certificate for.
- `PUBLIC_URL` is used in share links, link previews and everything the MCP tools return. It must be the
  exact public address, with `https://` and no trailing slash.
- `TRUST_PROXY=1` makes rate limits use each visitor's real IP from Caddy. Only set it when the app is
  reachable *only* through the proxy (which `BIND=127.0.0.1` guarantees).
- `BIND=127.0.0.1` keeps the app's own port private to the server.

`.env` is ignored by git; it contains no secrets, but keep it on the server.

## 4. Start

```sh
docker compose --profile https up -d --build --wait
```

The first build takes a minute or two. `--wait` returns once MongoDB and the app report healthy and Caddy is
running (Caddy has no health check of its own):

```sh
docker compose --profile https ps
# NAME                     STATUS
# chordictionary-app-1     Up (healthy)
# chordictionary-caddy-1   Up
# chordictionary-mongo-1   Up (healthy)
```

Caddy fetches the certificate on the first HTTPS request; this can take a few seconds.

## 5. Check that it works

```sh
# health of the app, through Caddy and TLS
curl https://chords.example.com/api/health
# → {"ok":true}

# plain HTTP redirects to HTTPS
curl -sI http://chords.example.com | head -1
# → HTTP/1.1 308 Permanent Redirect

# the MCP endpoint lists its tools (13, with in-chat views on all but delete_progression)
curl -s -X POST https://chords.example.com/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | head -c 300
```

Then open `https://chords.example.com` in a browser, build a short loop and press **Save**: the address
changes to `/p/<id>`, and the loop appears in **Library → Public loops**.

## 6. Connect AI assistants (MCP)

The MCP endpoint is `https://chords.example.com/mcp` (Streamable HTTP, no sign-in).

- **Claude** (claude.ai, Desktop): *Customize → Connectors → **+ Add custom connector*** → paste the URL, choose
  no sign-in. On Team/Enterprise plans an Owner adds it under *Organization settings → Connectors*. Custom
  connectors are labelled *Unverified*; the in-chat views (chord cards, loop player) render inline.
- **ChatGPT**: *chatgpt.com/plugins → **+** → **Add custom MCP server*** → paste the URL, no authentication →
  *Create*. Availability depends on your account and workspace (some plans need developer mode).
- **Claude Code**: `claude mcp add --transport http chordictionary https://chords.example.com/mcp`

Try: *"Show me F#m7b5 with ukulele shapes"*, *"Make a 4-bar lo-fi loop in D minor with drums"*, *"Search the
chord library for jazz"*. See the README section *MCP server* for the full tool list.

## 7. Day-to-day operations

**Update to a new version**

```sh
git pull
docker compose --profile https up -d --build --wait
```

The app container is replaced; MongoDB data and certificates stay in their volumes. The in-chat view's
resource URI contains a content hash, so chat apps pick up the new view automatically.

**Logs**

```sh
docker compose logs -f app          # requests and errors (LOG_LEVEL=info)
docker compose logs -f caddy        # certificates, TLS
```

**Backups.** Take a compressed dump of the database; schedule it with cron and copy the files off the server.

```sh
mkdir -p backups
docker compose exec -T mongo mongodump --quiet --archive --gzip --db chordictionary \
  > backups/chordictionary-$(date +%Y%m%d-%H%M%S).archive.gz
```

Nightly at 03:30 (`crontab -e`, adjust the path):

```cron
30 3 * * * cd /home/you/chordictionary && docker compose exec -T mongo mongodump --quiet --archive --gzip --db chordictionary > backups/chordictionary-$(date +\%Y\%m\%d).archive.gz && find backups -name '*.archive.gz' -mtime +14 -delete
```

**Restore** (replaces the current data):

```sh
docker compose exec -T mongo mongorestore --archive --gzip --drop < backups/chordictionary-20261211.archive.gz
```

**Maintenance scripts** (run inside the app image):

```sh
# recompute stored summaries (key, numerals, meter) after an analysis improvement
docker compose run --rm app node scripts/refresh-summaries.js
# import old v2 share links from data/shares/*.json
docker compose run --rm -v ./data/shares:/app/data/shares:ro app node scripts/migrate-shares.js
```

**Stop / start**

```sh
docker compose --profile https stop      # stop, keep everything
docker compose --profile https up -d     # start again
docker compose --profile https down      # remove containers (volumes, i.e. data, are kept)
```

Never run `docker compose down -v` on a production server: `-v` deletes the database volume.

## 8. Security checklist

- [ ] **HTTPS only**: Caddy redirects HTTP and sends HSTS. Don't publish the app port to the internet.
- [ ] **`TRUST_PROXY=1` only behind the proxy.** Without a proxy it would let clients fake their IP in
      `X-Forwarded-For` and dodge the rate limits.
- [ ] **MongoDB stays internal.** It runs without a password because it is only reachable on the internal
      Docker network. If you ever publish its port or use a shared server, enable MongoDB authentication and
      put the credentials in `MONGO_URL`.
- [ ] **Rate limits** (per IP, per minute): 300 reads, 30 writes, 120 MCP calls. Adjust `LIMITS` in
      `server/app.js` if you expect heavy legitimate use.
- [ ] **Edit keys** are random 192-bit secrets, stored only as SHA-256 hashes. Anyone holding an edit link
      can change or delete that loop (and an MCP client with it can take ownership), so treat edit links
      like passwords.
- [ ] **Public content**: the library shows user-written titles and tags. There is no moderation built in yet;
      for an open community, plan how you will review and remove content (e.g. by deleting documents in
      MongoDB). Consider a terms-of-use page.
- [ ] **Keep up to date**: `git pull` plus a rebuild also refreshes the base images; run
      `docker compose pull` now and then for Caddy and MongoDB.
- [ ] **Backups** are scheduled and copied off the server, and you have tested a restore once.

## Other ways to deploy

**Behind an existing reverse proxy (nginx, Traefik…).** Skip the `https` profile and start only
`docker compose up -d --build --wait`. Proxy your domain to `127.0.0.1:8080` and pass the client address:

```nginx
server {
    server_name chords.example.com;
    listen 443 ssl;            # your existing certificate setup
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Keep `TRUST_PROXY=1` and `BIND=127.0.0.1` in `.env`, and set `PUBLIC_URL` to your HTTPS address.

**Your own MongoDB (e.g. MongoDB Atlas).** Run only the app container and point it at your database:
set `MONGO_URL` (e.g. `mongodb+srv://user:pass@cluster.example.mongodb.net`) and `MONGO_DB` in the app's
environment, and drop the `mongo` service and its `depends_on`.

**Static hosting only (GitHub Pages, Netlify).** The front end (`index.html`, `css/`, `js/`) also works as plain
static files: everything runs in the browser, loops are kept in the browser, and sharing falls back to
self-contained links. There is no library, no saving to a database and no MCP endpoint in this mode.

**Trying it from your own computer.** `npm run up` runs the stack on `http://localhost:8080`; to test with
Claude or ChatGPT, expose it with ngrok (README, *Testing with ngrok*).

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Browser shows a certificate error, Caddy logs `challenge failed` | DNS doesn't point at the server yet, or ports 80/443 are closed. Check `dig +short $DOMAIN` and the firewall, then `docker compose restart caddy`. |
| `curl https://…/api/health` hangs | Port 443 blocked by the firewall or cloud security group. |
| App container keeps restarting | `docker compose logs app`. "Could not connect to MongoDB": check `docker compose ps mongo` is healthy. |
| Share links or MCP results point to `localhost` | `PUBLIC_URL` is missing or wrong in `.env`; fix it and run `up -d` again. |
| Claude: "couldn't connect" to the connector | The URL must be public HTTPS on port 443 and end in `/mcp`. Test it with the `tools/list` curl above from another machine. |
| Chat apps show text but no interactive view | The app may not support MCP Apps on that surface (e.g. some mobile clients) or your workspace disabled interactive connectors; the text result still works. |
| Everyone gets `429 Too Many Requests` together | `TRUST_PROXY` is off behind a proxy, so all visitors share the proxy's IP. Set `TRUST_PROXY=1`. |
| Saved loops don't show in the library | Only loops marked **Public** are listed; unlisted ones are reachable by link only. |

## Environment variables

| Variable | Default | Used by | Meaning |
|---|---|---|---|
| `DOMAIN` | `localhost` | caddy | Domain to serve and get a certificate for |
| `PUBLIC_URL` | `http://localhost:8080` | app | Public base URL used in links and MCP results (no trailing slash) |
| `TRUST_PROXY` | `0` | app | `1` to trust `X-Forwarded-For` from a reverse proxy |
| `BIND` | `127.0.0.1` | compose | Host address the app port is published on |
| `APP_PORT` | `8080` | compose | Host port for the app |
| `LOG_LEVEL` | `info` (compose) | app | Fastify log level: `warn`, `info`, `debug`… |
| `MONGO_URL` | `mongodb://mongo:27017` (compose) | app | MongoDB connection string |
| `MONGO_DB` | `chordictionary` | app | Database name |
| `PORT` / `HOST` | `8080` / `0.0.0.0` (image) | app | Where the app listens inside the container |
