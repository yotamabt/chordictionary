# Chordictionary 2 — Plan

## 1. What the original did

- Clickable piano keyboard → names the chord you formed, plus all alternative names
  (e.g. A C E G → **Am7**, **C6/A**).
- Free-text search for a chord name.
- Chord assembler: pick root + quality; transpose and invert.
- Data: a pre-generated table (`chords.csv`, ~47k rows = ~290 qualities × 12 roots × slash basses).

## 2. Problems with the CSV approach (and why we compute instead)

| Issue in `chords.csv` | Example | Fix |
|---|---|---|
| Wrong enharmonic spelling | `D` → `D, Gb, A`; `A` → `A, Db, E` | Spell every note from its **scale degree** (3rd of D is a kind of F → F♯) |
| Wrong formulas | `(b13,11)` contains a natural 13; `(#5)add11` has a natural 5 | Formulas are derived from a grammar, unit-tested |
| Duplicate / inconsistent names | `m#11` and `m(#11)`; `Maj7(#5,9#,11)` | One canonical formatter, many accepted input aliases |
| Fixed vocabulary | anything not in the table is "unknown" | Generated catalog of ~1,000 qualities + omissions (no 5th, etc.) |
| 7.5 MB download | — | ~0 KB of data; the engine is a few KB of JS |

**Decision:** drop the CSV at runtime. Keep it only as a **regression/coverage check**
(`npm run coverage` verifies that the new engine names every pitch set in the CSV).

## 3. Architecture

Still vanilla HTML/CSS/JS like the original: native ES modules, **no build step, no dependencies**.

```
index.html
css/styles.css
js/theory/   pure, DOM-free, unit-tested
  notes.js      note parsing, pitch classes, degree-based spelling
  chords.js     chord grammar: parse ⇄ structure ⇄ format, formulas, full names, catalog
  identify.js   pitch set → ranked interpretations (inversions, slash, omissions)
  voicing.js    structure → MIDI notes (close / open / drop-2, inversions, voice leading)
  scales.js     scales, chord-scales, diatonic keys & Roman numerals, key detection
  guitar.js     fretboard voicing search (guitar, drop D, ukulele)
js/ui/        piano, staff, fretboard, audio, midi, app (state + rendering)
tests/        node --test
scripts/      dev server, CSV coverage check
```

## 4. Features

### Kept from v1 (improved)
1. **Piano identifier**: 4-octave keyboard; lowest note is treated as bass, so
   inversions and slash chords are named correctly. All interpretations ranked, with tags
   (inversion, slash, "no 5th").
2. **Free-text search** with a lenient parser: `Cmaj7`, `CΔ7`, `C-7`, `Cø`, `C7(b9,#11)`,
   `Bb13/Ab`, `F#m7b5`, `C6/9`, `C7alt`, even `E flat minor seventh`. Autocomplete suggestions.
   Typing notes (`C E G Bb`) identifies them.
3. **Chord builder**: root, quality (grouped), slash bass, transpose, invert.

### New
4. **Correct spelling** everywhere (C♯m = C♯ E G♯, Cdim7 = C E♭ G♭ B𝄫), with an enharmonic flip.
5. **Sound**: Web Audio piano-like synth; block / arpeggio / strum; keys sound when clicked.
6. **Chord detail**: full name ("C dominant seventh, flat nine"), intervals, formula,
   degree labels on the keys, **staff notation** (grand staff SVG).
7. **Voicings**: close, open, drop-2; inversions.
8. **Guitar & ukulele diagrams**: playable fingerings generated algorithmically.
9. **Theory context**: which major/minor keys contain the chord (with Roman numerals),
   which scales fit over it (click a scale to overlay it on the keyboard).
10. **Progression sketchpad**: collect chords, play back at a tempo with smooth voice
    leading, transpose all, reorder, key detection with Roman numerals, saved locally.
11. **Input devices**: computer keyboard as piano (A W S E D F T G …), **Web MIDI** keyboards
    (hold a chord and see it named live).
12. **Shareable URLs**: the current chord / notes / progression live in the URL hash.
13. Light/dark theme, responsive layout, keyboard shortcuts, accessible buttons,
    notation preferences (maj7 / Δ7 / M7, m / −).

## 5. Identification algorithm

1. A catalog is generated from the grammar: triads, 6ths, 7ths, 9/11/13, sus, add,
   altered dominants (b5 #5 b9 #9 #11 b13 combos). Each entry gets a "complexity cost".
   Omission variants (no 5th; 13 without 9/11; 11 without 3rd/9th) are added at extra cost.
2. Index by 12-bit pitch-class mask (relative to root).
3. For a set of notes: try every note as root → look up the mask. Also try "upper
   structure over a foreign bass" (D/C).
4. Score = complexity + penalty for a slash bass + penalty for omissions; sort; dedupe.
5. Root spelling chosen to minimise accidentals (G♯m, not A♭m; D♭, not C♯).

## 6. Testing

- `npm test`: unit tests for spelling, parsing ⇄ formatting round-trip on the whole catalog,
  identification of known cases, voicings, scales, guitar search.
- `npm run coverage`: checks the engine against the original `chords.csv`.
- Manual browser check of the UI.

## 7. Run

```
npm start        # http://localhost:8080 (tiny Node static server, no deps)
npm test
```

## 8. Full-stack phase (v3)

- **Server:** Fastify (`server/`): REST API, `/p/:id` pages with Open Graph tags, static front end, rate limits.
- **Database:** MongoDB (Docker Compose). Collection `progressions`: content (title, tags, tempo, sound, meter,
  events with voicings), derived fields for search (chords, key, numerals), `listed`, `forkedFrom`, `source`,
  timestamps, and `editKeyHash`. Indexes: weighted text index (title > tags > chords > description) and `listed+updatedAt`.
- **Ownership without accounts:** a random edit key per progression (only its hash stored, constant-time compare).
  Edits without the key become forks.
- **MCP:** stateless Streamable HTTP at `/mcp` (official SDK), 11 tools, sharing validation with the REST API.
- **Shared model:** `js/model/progression.js` runs in browser and server, so both enforce identical rules.
- **Tests:** unit tests + integration tests against a real MongoDB (REST, security boundaries, rate limits,
  MCP client round trip) + browser end-to-end checks.
