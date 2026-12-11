# Chordictionary 2

Name any chord from the keys you press, search chord symbols, build and voice chords,
see fretboard shapes (guitar, ukulele, mandolin, banjo, bouzouki…), and sketch progressions. Vanilla HTML/CSS/JS front end (no build step) on a small Node server (Fastify) with MongoDB and an MCP endpoint.

### Run it (Docker: the recommended way)
Only Docker is needed.
```
npm run up          # = docker compose up -d --build --wait   → http://localhost:8080
npm run logs        # follow the app's logs
npm run down        # stop (data is kept in the mongo-data volume)
npm run test:docker # run the whole test suite in a container against the compose MongoDB
npm run backup      # gzip'd mongodump into backups/
```
Restore a backup: `docker compose exec -T mongo mongorestore --archive --gzip --drop < backups/<file>.archive.gz`

The stack: **app** (Node 22 Alpine, non-root, healthchecked) and **mongo** (MongoDB 7). MongoDB lives on an
internal Docker network that only the app can reach; nothing but the app port is published, and by default
only on 127.0.0.1. Settings go in `.env` (copy `.env.example`).

### Public deployment with HTTPS
The full step-by-step guide (server setup, DNS, backups, security checklist, troubleshooting) is in
**[DEPLOYMENT.md](DEPLOYMENT.md)**. The short version:

Point a domain at the server, then in `.env`:
```
DOMAIN=chords.example.com
PUBLIC_URL=https://chords.example.com
TRUST_PROXY=1
```
and run `docker compose --profile https up -d --build --wait`. The bundled **Caddy** proxy gets and renews
Let's Encrypt certificates automatically, redirects HTTP to HTTPS and adds security headers. `TRUST_PROXY=1`
makes rate limits use the visitor's real IP from Caddy (Caddy discards spoofed `X-Forwarded-For` headers);
leave it off when the app is exposed without the proxy. Keep `BIND=127.0.0.1` so the app is reachable only
through Caddy.

### Developing without the app container
```
npm install
npm run db          # MongoDB only, published on 127.0.0.1:27017 (compose.dev.yml)
npm run dev         # node --watch server/index.js → http://localhost:8080
npm test            # unit + integration tests
npm run coverage    # chord engine vs. the original chords.csv
```

## Features
- **Piano identifier**: 4-octave keyboard (mouse, computer keyboard, or Web MIDI). Every interpretation of the notes
  is ranked (A C E G → Am7, also C6/A), with inversion, slash-chord and "no 5th" tags.
- **Search**: lenient symbols (`CΔ7`, `C-7`, `Cø`, `C7(b9,#11)`, `C7alt`, `Bb13/Ab`), plain English
  ("E flat minor seventh"), note lists (`C E G Bb`) and progressions (`Dm7 G7 Cmaj7`, added to the timeline).
- **Builder**: root, ~60 qualities in tabs, slash bass, inversions, voicings (stacked, close, drop 2, spread).
- **Chord detail**: correct enharmonic spelling, formula, intervals, grand-staff notation, transpose / invert /
  respell, keys with Roman numerals, scales (shown on the keyboard), and fretboard shapes for 11 tunings (guitar
  standard / drop D / open D / DADGAD / 7-string, ukulele, low-G and baritone uke, mandolin, Irish bouzouki, banjo).
- **Colour system**: every chord function has its own colour (root, 3rd, 5th, 6th/7th, extensions, slash bass),
  used on the keys, tone chips, staff noteheads and fret dots.
- **Timeline**: chords as blocks on a beat grid. Drop them by clicking the grid, drag to move, drag edges to stretch,
  Ctrl+C / X / V to copy, cut and paste. Each block keeps the exact voicing it was added with (mini piano roll);
  click one to edit its voicing on the keyboard, then *Update block*. Blocks are coloured by scale degree with
  Roman numerals. **Space** plays / stops; loop, metronome, undo, transpose, optional smooth re-voicing.
- **Meters**: any n/4 or n/8 (2/4 … 13/4, 5/8 … 13/8, odd meters grouped 2+2+3 etc.), changeable from any bar:
  click a bar number on the ruler, then pick a meter. Chords stay in their bars. **Insert / delete whole bars**
  (later bars move and keep their meters).
- **Drums**: a step sequencer with 7 lanes, presets (rock, funk, boom bap, bossa, 7/8, 12/8 shuffle, 11/8, 13/8…),
  three synthesized kits, swing and fills. Each meter in the loop has its own groove of 1–8 bars.
- **Sounds**: piano, electric piano, organ, pad, pluck, bells, picked separately for the keyboard and the timeline;
  changes are heard immediately, even mid-loop.
- **Shortcuts**: `?` in the app lists them (A W S E D… play notes, Shift+Space plays the chord, ←/→ transpose,
  ↑/↓ invert, Enter adds to the timeline, Delete removes the selected chord or the bar you clicked).

## Saving & sharing: public, no sign-in
- **Saving** stores the loop in MongoDB and gives it a public page, `/p/<id>`, with link previews (title, key,
  chords) for WhatsApp, Facebook and others. **Public** (on by default) lists it in the searchable library.
- **No accounts.** The first save returns a secret **edit key** that your browser keeps; after that, changes
  **autosave**. Anyone can open and play a loop; opening someone else's loop and editing it saves **your own copy**
  (a fork), so nobody can overwrite anyone else's work.
- The **edit link** (`/p/<id>#k=<key>`, in the Share dialog) lets you keep editing on another device, or hand the
  loop to an AI assistant. The key stays in the URL fragment, so it is never sent to the server in page requests;
  the server stores only its SHA-256 hash.
- **Library** (top bar): public loops (search by title, tags or chords, e.g. `jazz` or `Dm7 G7`) and the loops made in
  this browser. When a loop you have open is changed elsewhere (another device, or an AI via MCP), the latest
  version loads when you come back to the tab.
- **Share**: WhatsApp, Facebook, X, Telegram, Reddit, email, native share sheet, Instagram (image card),
  PNG, **MIDI**, and a `.chordloop.json` file. Without a server connection, links fall back to a compressed
  self-contained `#z=` link and loops stay in the browser.

## MCP server (for AI assistants)
`POST /mcp` speaks the Model Context Protocol over Streamable HTTP (stateless, JSON responses).

| Tool | What it does |
|---|---|
| `identify_chord` | Name the chord formed by notes (`["E3","G3","C4"]` → C/E), all interpretations |
| `chord_info` | Spelling, formula, intervals, voicing, keys with Roman numerals, scales |
| `voice_chord` | Concrete notes for a chord in a voicing/inversion |
| `fretboard_shapes` | Fingerings for guitar, ukulele, mandolin, banjo… |
| `analyze_progression` | Key and Roman numerals for a chord list |
| `transpose_chords` | Transpose symbols with sensible spelling |
| `search_progressions` / `get_progression` | Browse and read the public library |
| `create_progression` | Save a new loop from `[{symbol, beats?, notes?}]` (auto voice-led) → id, **edit_key**, links |
| `open_edit_link` | Use an edit link someone gave you (`…/p/<id>#k=<key>`): checks access and loads the loop. Shared access, nothing is revoked |
| `update_progression` / `delete_progression` | Change or delete a loop, given its `edit_link` (or id + edit key), whether a person or an AI made it. Update also takes `meter`, `meter_changes` and `delete_bars` |
| `take_ownership` | Exclusive access: issues a new edit key so every older edit link (including the creator's browser) stops working. For assistants: only on explicit request |

Connect a client, e.g. **Claude Code**:
```
claude mcp add --transport http chordictionary http://localhost:8080/mcp
```
Remote clients (such as custom connectors in Claude apps) need the server reachable over HTTPS: use the
`https` profile (see "Public deployment with HTTPS" above) and connect to `https://<your domain>/mcp`.
**Handing a loop to an assistant:** paste the edit link from the Share dialog into the chat. The assistant gets
shared edit access (your browser keeps editing, and its changes appear when you return to the tab). Ask it to
"take ownership" only if you want to revoke everyone else's access, yours included unless it gives you the new link.
If an edit link leaks, **Reset edit link** in the Share dialog revokes all older links while your browser keeps access.

## In-chat views (MCP Apps) for Claude and ChatGPT
Tool results come with an interactive view that chat apps supporting **MCP Apps** render inline (in a sandboxed
iframe): chord cards (keyboard, spelling, fretboard shapes, keys, scales, Play), chord identification, playable
progressions, a **loop player** (timeline, meters, drums, Play/Stop, open/keep editing/MIDI, full screen) and search
results you can click into. Hosts without UI support get the normal text result.

How it works: every tool (except delete) points to one `ui://chordictionary/view-<hash>.html` resource
(`text/html;profile=mcp-app`) via `_meta.ui.resourceUri` (plus ChatGPT's `openai/outputTemplate` alias). The view
is `js/view/` bundled at server start with esbuild into a single self-contained HTML page (~66 KB, no network
access needed). It talks to the host with the MCP Apps bridge (`ui/initialize`, tool input/result notifications,
`tools/call`, `ui/open-link`, `ui/message`, size and display-mode requests) and falls back to `window.openai`.

### Testing with ngrok
Claude connects from Anthropic's cloud, so the server needs a public HTTPS URL; ngrok provides one.
1. Start the app: `npm run up` (it listens on 127.0.0.1:8080).
2. In another terminal: `ngrok http 8080` and copy the `https://….ngrok-free.app` address.
3. Tell the app its public address (used in links and in the view) and restart it:
   `PUBLIC_URL=https://….ngrok-free.app TRUST_PROXY=1 npm run up`
   (`TRUST_PROXY=1` rate-limits by real visitor IP; safe here because the app is only reachable through ngrok.)
4. **Claude** (claude.ai / Desktop): Customize → Connectors → **+ Add custom connector** → URL
   `https://….ngrok-free.app/mcp`, no sign-in. Turn it on for a chat from the tools menu.
5. **ChatGPT**: chatgpt.com/plugins → **+** → **Add custom MCP server** → URL `https://….ngrok-free.app/mcp`,
   no authentication → Create. (Availability depends on your account/workspace; some plans need developer mode.)
6. Try: *"Show me F#m7b5 with ukulele shapes"*, *"What chord is E G C?"*, *"Make a 4-bar lo-fi loop in D minor
   with a 7/8 last bar and drums"*, *"Search the chord library for jazz"*.

Notes: free ngrok URLs change every time ngrok restarts, so repeat steps 3–5 with the new URL. Opening a
`/p/…` link through ngrok in a browser shows ngrok's one-time warning page first; MCP calls are not affected.
If a view doesn't appear, the text result still works; please note which app and which tool.

## REST API
`GET /api/progressions?q=&offset=` (library) · `POST /api/progressions` → `{progression, editKey}` ·
`GET /api/progressions/:id` · `PUT`/`DELETE /api/progressions/:id` with header `X-Edit-Key` ·
`GET /api/progressions/:id/midi` · `GET /api/progressions/:id/access` (does my `X-Edit-Key` still work?) ·
`POST /api/progressions/:id/rotate-key` (new edit key; older ones stop working). Everything is validated by the same model the browser uses
(`js/model/progression.js`): chord symbols must parse, notes 0–127, no overlaps, ≤ 2,000 chords, ≤ 256 bars.

**Abuse protection:** per-IP rate limits (300 reads, 30 writes and 120 MCP calls per minute), 512 KB body limit,
only `/css`, `/js` and the page are served as static files. For a public deployment, put it behind HTTPS
and consider a moderation process for the public library (titles and tags are user-written text).

Migrating v2 share links: `npm run migrate-shares:docker` (or `npm run migrate-shares` outside Docker) imports
`data/shares/*.json` with their ids (read-only).

## How it works
Chords are computed, not looked up. `js/theory/chords.js` defines a grammar (structure ⇄ symbol)
and generates a catalog of ~300 qualities plus omission variants, indexed by pitch-class set.
`identify.js` tries each note as root (and "upper structure over a foreign bass") and ranks results by
complexity, slash and omission costs. Notes are spelled from scale degrees, so the 3rd of D is F♯, not G♭.
See `PLAN.md` for the design.
