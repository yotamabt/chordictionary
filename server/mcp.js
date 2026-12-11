// MCP server over Streamable HTTP (stateless): chord-theory tools plus create/read/update
// access to the public progression library. Editing requires the progression's edit key.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { VIEW_MIME_TYPE, VIEW_RESOURCE_DOMAINS } from './view.js';
import {
  parseChord, chordSymbol, chordTones, describeChord, degreeName, transposeChord,
} from '../js/theory/chords.js';
import { identify } from '../js/theory/identify.js';
import { realize, VOICINGS } from '../js/theory/voicing.js';
import { keysForChord, scalesForChord, detectKey, keyName } from '../js/theory/scales.js';
import { fretVoicings, TUNINGS } from '../js/theory/guitar.js';
import { noteName, octaveOf, defaultSpelling } from '../js/theory/notes.js';
import {
  eventsFromChordList, describeEvents, stackPitchNames, ValidationError, SOUNDS, LIMITS, parseEditLink,
  validateMeters, metersOf, progressionToTrack,
} from '../js/model/progression.js';
import {
  LANE_IDS, KIT_IDS, PRESETS, PRESET_IDS, normalizeDrums, applyPreset, createDrums, setDrumBars, MAX_DRUM_BARS,
  fillEmptyGrooves,
} from '../js/model/drums.js';
import { parseMeter, meterKey } from '../js/model/meter.js';
import {
  createTrack, setMeterAt, barAt, deleteBar, MAX_BARS,
} from '../js/model/track.js';

/**
 * Tool result: readable JSON text for the model (and hosts without UI), plus the same data as
 * structuredContent for the in-chat view, tagged with which view to show.
 */
const json = (data, view = null) => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  ...(view ? { structuredContent: { view, ...data } } : {}),
});
const keyText = (k) => keyName(k, (n) => n.letter + (n.acc < 0 ? 'b' : n.acc > 0 ? '#' : ''));

function chordOrThrow(symbol) {
  const c = parseChord(symbol);
  if (!c) throw new ValidationError(`"${symbol}" is not a chord symbol I understand (try e.g. Cmaj7, F#m7b5, Bb7(b9,#11), C/E)`);
  return c;
}

function spelledVoicing(chord, notes) {
  return notes.map((n) => `${noteName(n.note, false)}${octaveOf(n.note, n.midi)}`);
}

const chordListSchema = z.array(z.object({
  symbol: z.string().max(40).describe('Chord symbol, e.g. "Dm9", "G7b9", "Cmaj7/E", "F#m7b5"'),
  beats: z.number().positive().max(LIMITS.beatsPerChord).optional()
    .describe('Length in beats (multiples of 0.25). Defaults to one bar.'),
  notes: z.array(z.union([z.number().int().min(0).max(127), z.string().max(6)])).max(LIMITS.notes).optional()
    .describe('Exact voicing, low to high, as MIDI numbers or names with octave ("D3","F#3","C4"). Omit to voice-lead automatically.'),
})).min(1).max(LIMITS.events);

const drumsSchema = z.object({
  enabled: z.boolean().optional().describe('Turn drums on/off (setting drums turns them on unless false)'),
  preset: z.enum(PRESET_IDS).optional().describe(`Start from a groove: ${PRESETS.map((p) => `${p.id} (${p.name})`).join(', ')}`),
  kit: z.enum(KIT_IDS).optional(),
  swing: z.number().min(0).max(100).optional().describe('0 = straight, 100 = full triplet feel on off-beat 16ths'),
  volume: z.number().min(0).max(1).optional(),
  meter: z.string().max(5).optional()
    .describe('Which meter\'s groove to edit, e.g. "7/8" (each meter in the loop has its own groove; default: the first bar\'s meter)'),
  bars: z.number().int().min(1).max(MAX_DRUM_BARS).optional()
    .describe('Groove length in bars (default 1). Lengthening repeats the existing bars, so you can then vary later bars or add a fill.'),
  pattern: z.object(Object.fromEntries(LANE_IDS.map((id) => [id, z.string().max(512).optional()]))).optional()
    .describe('16th-note steps per lane covering the groove\'s bars back to back. Steps per bar: 16 in 4/4, 12 in 3/4, 20 in 5/4, '
      + '14 in 7/8, 12 in 6/8, 22 in 11/8, 26 in 13/8 (n/4 = 4n, n/8 = 2n). "." rest, "x" hit, "X" accent. '
      + 'E.g. a 2-bar 4/4 kick "x...x...x...x...x...x...x.x.x.x." Shorter strings repeat to fill. Lanes: ' + LANE_IDS.join(', ')),
}).describe('Drum grooves (one per meter in the loop, each 1–8 bars) that repeat through the loop');

const distinctMeters = (meters) => {
  const seen = new Map();
  for (const m of meters) if (!seen.has(meterKey(m))) seen.set(meterKey(m), { num: m.num, den: m.den });
  return [...seen.values()];
};

/** Apply an MCP drums spec on top of existing drums (to one meter's groove). */
function drumsFrom(spec, current, meters) {
  const inUse = distinctMeters(meters);
  let d = normalizeDrums(current || createDrums(inUse), inUse);
  const target = spec.meter ? parseMeter(spec.meter) : inUse[0];
  if (!target) throw new ValidationError(`"${spec.meter}" is not a meter like 4/4 or 7/8`);
  const key = meterKey(target);
  if (!d.grooves[key]) d = normalizeDrums(d, [...inUse, target]);
  if (spec.bars) d = setDrumBars(d, target, spec.bars);
  if (spec.preset) d = fillEmptyGrooves(applyPreset(d, spec.preset, target), target, inUse);
  if (spec.pattern) {
    const g = d.grooves[key];
    d = { ...d, grooves: { ...d.grooves, [key]: { bars: g.bars, pattern: { ...g.pattern, ...spec.pattern } } } };
  }
  const { preset, pattern, bars, meter, ...rest } = spec;
  return normalizeDrums({ ...d, ...rest, enabled: spec.enabled ?? true }, inUse);
}

/** The meter map an MCP call asks for, or null if it doesn't mention meters. */
function targetMeters(args, current = null) {
  if (args.meter === undefined && args.meter_changes === undefined && args.beats_per_bar === undefined) return null;
  const currentMeters = current ? metersOf(current) : [{ bar: 0, num: 4, den: 4 }];
  const base = args.meter ?? (args.beats_per_bar !== undefined ? `${args.beats_per_bar}/4` : meterKey(currentMeters[0]));
  const changes = args.meter_changes
    ? args.meter_changes.map((c) => ({ bar: c.bar - 1, meter: c.meter }))
    : currentMeters.slice(1).map((m) => ({ bar: m.bar, meter: meterKey(m) }));
  return validateMeters([{ bar: 0, meter: base }, ...changes]);
}

const ROLE = { diatonic: 'diatonic', chromatic: 'chromatic', enharmonic: 'spelled outside the key (fits only enharmonically)' };
/** How a chord relates to the detected key, in words. */
function roleText(key, fit) {
  if (fit === 'borrowed') return `borrowed from ${keyText({ tonic: key.tonic, mode: key.mode === 'major' ? 'minor' : 'major' })}`;
  return ROLE[fit] || fit;
}

/** Accept either an edit link or id + edit_key. */
function credentials(args) {
  if (args.edit_link) {
    const parsed = parseEditLink(args.edit_link);
    if (!parsed) throw new ValidationError('That does not look like an edit link (expected …/p/<id>#k=<key>)');
    if (args.id && args.id !== parsed.id) throw new ValidationError('The id does not match the edit link');
    return parsed;
  }
  if (!args.id || !args.edit_key) throw new ValidationError('Give either edit_link, or both id and edit_key');
  return { id: args.id, key: args.edit_key };
}

const credentialSchema = {
  edit_link: z.string().max(500).optional().describe('An edit link (…/p/<id>#k=<key>) from the user or from create_progression. Alternative to id + edit_key.'),
  id: z.string().max(20).optional(),
  edit_key: z.string().max(100).optional(),
};

function progressionResult(p, publicUrl, extra = {}) {
  const meters = metersOf(p);
  const track = createTrack({ meters, bars: p.bars });
  return {
    id: p.id,
    title: p.title,
    url: `${publicUrl}/p/${p.id}`,
    midi_url: `${publicUrl}/api/progressions/${p.id}/midi`,
    tempo: p.tempo,
    meter: meterKey(meters[0]),
    meter_changes: meters.slice(1).map((m) => ({ bar: m.bar + 1, meter: meterKey(m) })),
    bars: p.bars,
    sound: p.sound,
    tags: p.tags,
    listed: p.listed,
    key: p.key,
    roman_numerals: p.numerals,
    chords: describeEvents(p.events).map((c, i) => ({ bar: barAt(track, p.events[i].start).bar + 1, ...c })),
    drums: normalizeDrums(p.drums, distinctMeters(meters)), // older documents store a single pattern
    ...extra,
  };
}

export function buildMcpServer({ store, publicUrl, view = null }) {
  const server = new McpServer(
    { name: 'chordictionary', version: '2.0.0' },
    {
      instructions: 'Chord theory tools and a public library of chord progressions. '
        + 'Creating a progression returns an edit_key: keep it to make changes later, and give the user the edit_url '
        + '(it lets them keep editing in the browser). Anyone can read progressions; only edit-key holders can change them. '
        + 'If the user gives you an edit link (…/p/<id>#k=<key>), call open_edit_link, then pass edit_link to '
        + 'update_progression. Never call take_ownership unless the user explicitly asks to revoke other people\'s access.',
    },
  );
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  /* ------------------------------------------------------- in-chat view */
  // MCP Apps (ui:// resource rendered by Claude, ChatGPT and other hosts in a sandboxed iframe).
  // Hosts without UI support just show the text result.
  const ui = (invoking, invoked) => (view ? {
    _meta: {
      ui: { resourceUri: view.uri },
      'openai/outputTemplate': view.uri, // ChatGPT's older alias of the same link
      'openai/toolInvocation/invoking': invoking,
      'openai/toolInvocation/invoked': invoked,
    },
  } : {});
  if (view) {
    server.registerResource('chordictionary-view', view.uri, {
      title: 'Chordictionary view',
      description: 'Interactive chord cards, fretboard shapes and a playable loop player',
      mimeType: VIEW_MIME_TYPE,
    }, async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: VIEW_MIME_TYPE,
        text: view.html,
        _meta: {
          ui: { csp: { resourceDomains: VIEW_RESOURCE_DOMAINS, connectDomains: [] }, prefersBorder: true },
          'openai/widgetPrefersBorder': true,
          'openai/widgetDescription': 'Shows chords (keyboard, spelling, fretboard shapes) and plays chord loops with drums.',
          'openai/widgetCSP': { resource_domains: VIEW_RESOURCE_DOMAINS, connect_domains: [] },
        },
      }],
    }));
  }
  const appUrl = `${publicUrl}/`;

  /* ------------------------------------------------------------ theory */

  server.registerTool('identify_chord', {
    title: 'Identify a chord from notes',
    description: 'Name the chord formed by a set of notes. The lowest note is treated as the bass, so inversions and slash chords are named. Returns every reasonable interpretation, best first.',
    inputSchema: {
      notes: z.array(z.union([z.string().max(6), z.number().int().min(0).max(127)])).min(2).max(12)
        .describe('Notes low to high: names with octave ("E3","G3","C4"), plain names stacked upward ("C","E","G","Bb"), or MIDI numbers'),
    },
    ...ui('Identifying the chord…', 'Chord identified'),
    annotations: readOnly,
  }, async ({ notes }) => {
    const midis = notes.every((n) => typeof n === 'number') ? notes : stackPitchNames(notes.map(String));
    const results = identify(midis).slice(0, 8);
    return json({
      app_url: appUrl,
      notes: midis.map((m) => `${noteName(defaultSpelling(m))}${octaveOf(defaultSpelling(m), m)}`),
      interpretations: results.map((r) => ({ symbol: chordSymbol(r.chord), name: describeChord(r.chord), tags: r.tags })),
      ...(results.length ? {} : { note: 'No standard chord name for these notes.' }),
    }, 'identify');
  });

  server.registerTool('chord_info', {
    title: 'Chord details',
    description: 'Spelling, formula, intervals, a default voicing, the keys the chord belongs to (with Roman numerals) and the scales that fit over it.',
    inputSchema: { symbol: z.string().max(40).describe('Chord symbol, e.g. "Bb13/Ab", "C7alt", "E flat minor seventh"') },
    ...ui('Looking up the chord…', 'Chord ready'),
    annotations: readOnly,
  }, async ({ symbol }) => {
    const c = chordOrThrow(symbol);
    const tones = chordTones(c);
    return json({
      symbol: chordSymbol(c),
      name: describeChord(c),
      notes: tones.map((t) => noteName(t.note)),
      formula: tones.map((t) => t.deg),
      intervals: tones.map((t) => degreeName(t.deg)),
      semitones: tones.map((t) => t.semis),
      voicing: spelledVoicing(c, realize(c)),
      in_keys: keysForChord(c).slice(0, 12).map((k) => ({ key: keyText(k.key), numeral: k.numeral })),
      scales: scalesForChord(c).map((s) => s.scale.name),
      open_url: `${appUrl}#c=${encodeURIComponent(chordSymbol(c))}`,
    }, 'chord');
  });

  server.registerTool('voice_chord', {
    title: 'Voice a chord',
    description: 'Concrete notes (with octaves and MIDI numbers) for a chord in a given voicing and inversion.',
    inputSchema: {
      symbol: z.string().max(40),
      voicing: z.enum(VOICINGS.map(([id]) => id)).optional().describe('standard (stacked), close, drop2 or spread'),
      inversion: z.number().int().min(0).max(6).optional(),
    },
    ...ui('Voicing the chord…', 'Voicing ready'),
    annotations: readOnly,
  }, async ({ symbol, voicing = 'standard', inversion = 0 }) => {
    const c = chordOrThrow(symbol);
    const notes = realize(c, { voicing, inversion });
    return json({
      symbol: chordSymbol(c), voicing, inversion, notes: spelledVoicing(c, notes), midi: notes.map((n) => n.midi),
      open_url: `${appUrl}#c=${encodeURIComponent(chordSymbol(c))}${inversion ? `&i=${inversion}` : ''}${voicing !== 'standard' ? `&v=${voicing}` : ''}`,
    }, 'chord');
  });

  server.registerTool('fretboard_shapes', {
    title: 'Fretboard chord shapes',
    description: 'Playable fingerings for a chord on guitar, ukulele, mandolin, banjo and more. Frets are listed low string to high; -1 means muted.',
    inputSchema: {
      symbol: z.string().max(40),
      instrument: z.enum(Object.keys(TUNINGS)).optional().describe(Object.entries(TUNINGS).map(([id, t]) => `${id} = ${t.name}`).join('; ')),
      max: z.number().int().min(1).max(8).optional(),
    },
    ...ui('Finding shapes…', 'Shapes ready'),
    annotations: readOnly,
  }, async ({ symbol, instrument = 'guitar', max = 4 }) => {
    const c = chordOrThrow(symbol);
    const shapes = fretVoicings(c, instrument, max);
    return json({
      symbol: chordSymbol(c),
      instrument: TUNINGS[instrument].name,
      instrument_id: instrument,
      tab: 'shapes',
      shapes: shapes.map((v) => ({ frets: v.frets, tab: v.frets.map((f) => (f < 0 ? 'x' : f)).join(' '), barre: v.barre?.fret ?? null })),
      open_url: `${appUrl}#c=${encodeURIComponent(chordSymbol(c))}`,
    }, 'chord');
  });

  server.registerTool('analyze_progression', {
    title: 'Analyze a progression',
    description: 'Find the most likely key of a chord sequence and give each chord its Roman numeral and role (diatonic, borrowed from the parallel key, or chromatic). Spelling matters: Ab and G# are different notes.',
    inputSchema: { chords: z.array(z.string().max(40)).min(1).max(64) },
    ...ui('Analyzing…', 'Analysis ready'),
    annotations: readOnly,
  }, async ({ chords }) => {
    const parsed = chords.map(chordOrThrow);
    const a = detectKey(parsed);
    return json({
      key: keyText(a.key),
      diatonic_chords: `${a.diatonic}/${parsed.length}`,
      chords: parsed.map((c, i) => ({ symbol: chordSymbol(c), numeral: a.numerals[i], role: roleText(a.key, a.fits[i]) })),
    }, 'sequence');
  });

  server.registerTool('transpose_chords', {
    title: 'Transpose chords',
    description: 'Transpose chord symbols by a number of semitones, with sensible enharmonic spelling.',
    inputSchema: { chords: z.array(z.string().max(40)).min(1).max(256), semitones: z.number().int().min(-11).max(11) },
    ...ui('Transposing…', 'Transposed'),
    annotations: readOnly,
  }, async ({ chords, semitones }) => json({
    chords: chords.map((s) => chordSymbol(transposeChord(chordOrThrow(s), semitones))),
    caption: `Transposed ${semitones > 0 ? 'up' : 'down'} ${Math.abs(semitones)} semitone${Math.abs(semitones) === 1 ? '' : 's'}`,
  }, 'sequence'));

  /* ----------------------------------------------------------- library */

  server.registerTool('search_progressions', {
    title: 'Search the progression library',
    description: 'Search public progressions by title, tags or chords (e.g. "jazz", "Dm7 G7", "lofi"). Empty query lists the most recent.',
    inputSchema: {
      query: z.string().max(100).optional(),
      limit: z.number().int().min(1).max(20).optional(),
    },
    ...ui('Searching the library…', 'Search results'),
    annotations: readOnly,
  }, async ({ query = '', limit = 10 }) => {
    const { items } = await store.search({ q: query, limit });
    return json({ query, results: items.map((p) => ({ ...p, url: `${publicUrl}/p/${p.id}` })) }, 'search');
  });

  server.registerTool('get_progression', {
    title: 'Get a progression',
    description: 'Full details of a progression: every chord with its start beat, length in beats and exact voicing (MIDI notes).',
    inputSchema: { id: z.string().max(20) },
    ...ui('Loading the loop…', 'Loop ready'),
    annotations: readOnly,
  }, async ({ id }) => {
    const p = await store.get(id);
    if (!p) throw new ValidationError(`No progression with id "${id}"`);
    return json(progressionResult(p, publicUrl), 'loop');
  });

  const metaSchema = {
    title: z.string().max(80).optional(),
    tempo: z.number().int().min(40).max(240).optional().describe('Beats per minute'),
    meter: z.string().max(5).optional()
      .describe('Time signature from bar 1: "4/4", "3/4", "5/4", "6/8", "7/8", "11/8", "13/8"… (n/4 or n/8, n up to 16). Default 4/4.'),
    meter_changes: z.array(z.object({
      bar: z.number().int().min(2).max(MAX_BARS).describe('1-based bar number where the new meter starts'),
      meter: z.string().max(5),
    })).max(64).optional()
      .describe('Meter changes later in the loop, e.g. [{bar: 4, meter: "3/4"}, {bar: 5, meter: "4/4"}]. Replaces existing changes ([] removes them). '
        + 'Chords stay in their bars; a chord that no longer fits a shortened bar is removed.'),
    beats_per_bar: z.number().int().min(1).max(16).optional().describe('Older form of meter: n means n/4'),
    sound: z.enum(SOUNDS).optional(),
    tags: z.array(z.string().max(24)).max(8).optional(),
    listed: z.boolean().optional().describe('Show in the public library (default true). Unlisted progressions are still readable by link.'),
    drums: drumsSchema.optional(),
  };
  const toPatch = (a) => ({
    ...(a.title !== undefined ? { title: a.title } : {}),
    ...(a.tempo !== undefined ? { tempo: a.tempo } : {}),
    ...(a.sound !== undefined ? { sound: a.sound } : {}),
    ...(a.tags !== undefined ? { tags: a.tags } : {}),
    ...(a.listed !== undefined ? { listed: a.listed } : {}),
  });

  server.registerTool('create_progression', {
    title: 'Create a progression',
    description: 'Save a new chord progression to the public library. Chords play one after another; give each a length in beats and optionally an exact voicing. Optionally add a drum groove (a preset and/or step patterns). Returns the id, an edit_key (needed to change it later) and links.',
    inputSchema: { ...metaSchema, title: z.string().min(1).max(80), chords: chordListSchema },
    ...ui('Saving the loop…', 'Loop saved'),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (args) => {
    const meters = targetMeters(args) ?? [{ bar: 0, num: 4, den: 4 }];
    const events = eventsFromChordList(args.chords, { meters });
    const drums = args.drums ? drumsFrom(args.drums, null, meters) : undefined;
    const { progression, editKey } = await store.create(
      { tempo: 90, sound: 'epiano', ...toPatch(args), meters, events, drums },
      { source: 'mcp' },
    );
    return json(progressionResult(progression, publicUrl, {
      edit_key: editKey,
      edit_url: `${publicUrl}/p/${progression.id}#k=${editKey}`,
    }), 'loop');
  });

  server.registerTool('update_progression', {
    title: 'Update a progression',
    description: 'Change a progression you can edit: pass its edit_link (or id + edit_key). Works for loops made by people in the browser and by AI. Any field you pass replaces the old value; passing "chords" replaces the whole chord sequence (use get_progression first to edit part of it).',
    inputSchema: {
      ...credentialSchema,
      ...metaSchema,
      chords: chordListSchema.optional(),
      delete_bars: z.array(z.number().int().min(1).max(MAX_BARS)).max(MAX_BARS).optional()
        .describe('1-based bar numbers to delete completely (their chords go, later bars move earlier and keep their meters). Applied before other changes.'),
    },
    ...ui('Updating the loop…', 'Loop updated'),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    const { id, key } = credentials(args);
    const patch = toPatch(args);
    let removed = 0;
    const current = await store.get(id);
    if (!current) throw new ValidationError(`No progression with id "${id}"`);
    if (args.delete_bars?.length && !args.chords) {
      // delete bars (highest first, so the numbers stay valid), then continue from the result
      const track = progressionToTrack(current);
      const bars = [...new Set(args.delete_bars)].sort((a, b) => b - a);
      if (bars.length >= track.bars) throw new ValidationError('A progression needs at least one bar');
      for (const b of bars) {
        if (b > track.bars) throw new ValidationError(`There is no bar ${b} (the loop has ${track.bars} bars)`);
        removed += deleteBar(track, b - 1);
      }
      current.events = track.events.map(({ start, len, sym, notes }) => ({ start, len, sym, notes }));
      current.meters = track.meters;
      current.bars = track.bars;
      patch.events = current.events;
      patch.meters = current.meters;
      patch.bars = current.bars;
    }
    const target = targetMeters(args, current);
    let meters = metersOf(current);
    if (args.chords) {
      meters = target ?? meters;
      patch.events = eventsFromChordList(args.chords, { meters });
      patch.bars = 1; // recomputed from the new length
      patch.meters = meters;
    } else if (target) {
      // existing chords follow their bars through the meter changes
      const track = progressionToTrack(current);
      track.bars = Math.min(MAX_BARS, Math.max(track.bars, ...target.map((m) => m.bar + 1)));
      const bars = [...new Set([...track.meters, ...target].map((m) => m.bar))].sort((a, b) => a - b);
      for (const bar of bars) {
        const m = [...target].reverse().find((x) => x.bar <= bar);
        removed += setMeterAt(track, bar, m);
      }
      patch.events = track.events.map(({ start, len, sym, notes }) => ({ start, len, sym, notes }));
      patch.meters = track.meters;
      patch.bars = track.bars;
      meters = track.meters;
    }
    if (args.drums || patch.meters) patch.drums = args.drums ? drumsFrom(args.drums, current.drums, meters) : current.drums;
    const p = await store.update(id, key, patch);
    return json(progressionResult(p, publicUrl, removed ? { removed_chords: removed, note: `${removed} chord(s) were removed (deleted bars, or no longer fitting shortened bars)` } : {}), 'loop');
  });

  server.registerTool('delete_progression', {
    title: 'Delete a progression',
    description: 'Permanently delete a progression you can edit (edit_link, or id + edit_key). Only when the user asks.',
    inputSchema: credentialSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async (args) => {
    const { id, key } = credentials(args);
    await store.remove(id, key);
    return json({ deleted: id });
  });

  server.registerTool('open_edit_link', {
    title: 'Open an edit link',
    description: 'Use an edit link the user gave you (…/p/<id>#k=<key>), from a loop made in the browser or by an AI. '
      + 'Checks that it grants edit access and returns the loop, its id and edit_key. Nothing changes: the user keeps editing too '
      + '(shared access). Afterwards pass edit_link (or id + edit_key) to update_progression.',
    inputSchema: { edit_link: z.string().max(500) },
    ...ui('Opening the loop…', 'Loop opened'),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ edit_link: link }) => {
    const { id, key } = credentials({ edit_link: link });
    const p = await store.verify(id, key);
    return json(progressionResult(p, publicUrl, {
      access: 'edit (shared with everyone who has this edit link)',
      edit_key: key,
      edit_url: `${publicUrl}/p/${id}#k=${key}`,
    }), 'loop');
  });

  server.registerTool('take_ownership', {
    title: 'Take exclusive ownership',
    description: 'Replace the loop\'s edit key so that ONLY you hold edit access: every existing edit link stops working, '
      + 'including the one in the browser of the person who made it. Use only when the user explicitly asks to take over or '
      + 'to revoke other people\'s access. Returns the new edit_key and edit_url; give the edit_url to the user or they lose access too.',
    inputSchema: credentialSchema,
    ...ui('Taking ownership…', 'Ownership taken'),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (args) => {
    const { id, key } = credentials(args);
    const { progression, editKey } = await store.rotateKey(id, key);
    return json(progressionResult(progression, publicUrl, {
      access: 'exclusive: all previous edit links were revoked',
      edit_key: editKey,
      edit_url: `${publicUrl}/p/${id}#k=${editKey}`,
    }), 'loop');
  });

  return server;
}

/** Mount POST /mcp (stateless: a fresh server + transport per request). */
export function registerMcpRoutes(app, { store, publicUrl, rateLimit, view = null }) {
  app.post('/mcp', { config: { rateLimit } }, async (req, reply) => {
    const server = buildMcpServer({ store, publicUrl, view });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  const notAllowed = (req, reply) => reply.code(405).header('Allow', 'POST').send({
    jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this MCP server is stateless, use POST' }, id: null,
  });
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}
