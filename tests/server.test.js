// Integration tests: REST API, public pages, rate limits and the MCP endpoint, against a real MongoDB.
// Needs MongoDB (npm run db). Each run uses a throwaway database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp } from '../server/app.js';

const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017';
const client = new MongoClient(MONGO_URL, { serverSelectionTimeoutMS: 2000 });
let mongoUp = true;
try { await client.connect(); } catch { mongoUp = false; }
const skip = mongoUp ? false : `MongoDB not reachable at ${MONGO_URL} (run: npm run db)`;
const dbName = `chordictionary_test_${process.pid}_${Date.now()}`;
const db = mongoUp ? client.db(dbName) : null;
const BIG = { read: { max: 10000, timeWindow: '1 minute' }, write: { max: 10000, timeWindow: '1 minute' }, mcp: { max: 10000, timeWindow: '1 minute' } };

test.after(async () => {
  if (mongoUp) { await db.dropDatabase(); await client.close(); }
});

const loop = (extra = {}) => ({
  title: 'Late night ii-V', tags: ['jazz'], tempo: 92, sound: 'epiano', beatsPerBar: 4, grid: 2,
  events: [
    { start: 0, len: 16, sym: 'Dm9', notes: [38, 53, 57, 60, 64] },
    { start: 16, len: 16, sym: 'G13', notes: [43, 53, 59, 64] },
    { start: 32, len: 32, sym: 'Cmaj9', notes: [36, 52, 55, 59, 62] },
  ],
  ...extra,
});

test('REST: create, read, edit with key, search, delete', { skip }, async () => {
  const app = await buildApp({ db, publicUrl: 'http://test', limits: BIG });
  const created = await app.inject({ method: 'POST', url: '/api/progressions', payload: loop() });
  assert.equal(created.statusCode, 201);
  const { progression, editKey } = created.json();
  assert.match(progression.id, /^[A-Za-z0-9]{10}$/);
  assert.equal(progression.key, 'C major');
  assert.deepEqual(progression.chords, ['Dm9', 'G13', 'Cmaj9']);
  assert.equal(progression.editKeyHash, undefined);

  const got = (await app.inject(`/api/progressions/${progression.id}`)).json();
  assert.equal(got.title, 'Late night ii-V');
  assert.equal(got.editKeyHash, undefined);
  assert.equal(got.editable, true);

  const put = (key, payload) => app.inject({ method: 'PUT', url: `/api/progressions/${progression.id}`, headers: key ? { 'x-edit-key': key } : {}, payload });
  assert.equal((await put(null, { title: 'Hijack' })).statusCode, 403);
  assert.equal((await put('wrong-key', { title: 'Hijack' })).statusCode, 403);
  const ok = await put(editKey, { title: 'Late night ii–V–I', tempo: 100 });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().tempo, 100);
  assert.equal(ok.json().events.length, 3); // patch keeps the chords
  assert.equal((await put(editKey, { events: [{ start: 0, len: 4, sym: 'H7', notes: [60] }] })).statusCode, 400);

  await app.inject({ method: 'POST', url: '/api/progressions', payload: loop({ title: 'Hidden one', listed: false }) });
  const search = (q) => app.inject(`/api/progressions?q=${encodeURIComponent(q)}`).then((r) => r.json().items.map((i) => i.title));
  assert.deepEqual(await search('jazz'), ['Late night ii–V–I']);
  assert.deepEqual(await search('G13'), ['Late night ii–V–I']);
  assert.ok(!(await search('Hidden')).length, 'unlisted progressions stay out of the library');

  const midi = await app.inject(`/api/progressions/${progression.id}/midi`);
  assert.equal(midi.headers['content-type'], 'audio/midi');
  assert.equal(midi.rawPayload.subarray(0, 4).toString(), 'MThd');

  assert.equal((await app.inject({ method: 'DELETE', url: `/api/progressions/${progression.id}`, headers: { 'x-edit-key': 'nope' } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/progressions/${progression.id}`, headers: { 'x-edit-key': editKey } })).statusCode, 204);
  assert.equal((await app.inject(`/api/progressions/${progression.id}`)).statusCode, 404);
  await app.close();
});

test('validation errors are readable 400s; bad ids are 404s', { skip }, async () => {
  const app = await buildApp({ db, publicUrl: 'http://test', limits: BIG });
  const bad = await app.inject({ method: 'POST', url: '/api/progressions', payload: loop({ tempo: 999 }) });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error, /tempo/);
  assert.equal((await app.inject({ method: 'POST', url: '/api/progressions', payload: loop({ events: 'x' }) })).statusCode, 400);
  assert.equal((await app.inject('/api/progressions/..%2F..')).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/api/progressions', payload: { ...loop(), forkedFrom: '$ne' } })).statusCode, 400);
  await app.close();
});

test('pages and static files: OG previews, no server code exposed', { skip }, async () => {
  const app = await buildApp({ db, publicUrl: 'https://chords.example', limits: BIG });
  const { progression } = (await app.inject({ method: 'POST', url: '/api/progressions', payload: loop({ title: 'Sunday <b>morning</b>' }) })).json();
  const page = await app.inject(`/p/${progression.id}`);
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /<base href="\.\.\/">/);
  assert.match(page.body, /og:title" content="Sunday &lt;b&gt;morning&lt;\/b&gt;"/);
  assert.match(page.body, /og:url" content="https:\/\/chords\.example\/p\//);
  assert.match(page.body, /Dm9 · G13 · Cmaj9/);
  assert.equal((await app.inject('/p/doesnotexist')).statusCode, 404);
  assert.equal((await app.inject('/js/app.js')).statusCode, 200);
  assert.equal((await app.inject('/css/styles.css')).statusCode, 200);
  for (const path of ['/server/store.js', '/package.json', '/docker-compose.yml', '/js/../server/store.js', '/data/shares/x.json']) {
    assert.equal((await app.inject(path)).statusCode, 404, path);
  }
  await app.close();
});

test('writes are rate limited per client', { skip }, async () => {
  const app = await buildApp({ db, publicUrl: 'http://test', limits: { ...BIG, write: { max: 3, timeWindow: '1 minute' } } });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await app.inject({ method: 'POST', url: '/api/progressions', payload: loop() })).statusCode);
  assert.deepEqual(codes, [201, 201, 201, 429, 429]);
  await app.close();
});

test('MCP over HTTP: theory tools and create/update/get/delete', { skip }, async (t) => {
  const app = await buildApp({ db, publicUrl: 'http://chords.test', limits: BIG });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const url = new URL(`http://127.0.0.1:${app.server.address().port}/mcp`);
  const mcp = new Client({ name: 'test-client', version: '1.0.0' });
  t.after(async () => { await mcp.close(); await app.close(); });
  await mcp.connect(new StreamableHTTPClientTransport(url));
  const call = async (name, args) => {
    const r = await mcp.callTool({ name, arguments: args });
    return { error: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
  };

  const tools = (await mcp.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ['analyze_progression', 'chord_info', 'create_progression', 'delete_progression', 'fretboard_shapes',
    'get_progression', 'identify_chord', 'open_edit_link', 'search_progressions', 'take_ownership', 'transpose_chords',
    'update_progression', 'voice_chord']);

  assert.equal((await call('identify_chord', { notes: ['E3', 'G3', 'C4'] })).data.interpretations[0].symbol, 'C/E');
  assert.equal((await call('identify_chord', { notes: ['A', 'C', 'E', 'G'] })).data.interpretations[0].symbol, 'Am7');
  const info = (await call('chord_info', { symbol: 'F#m7b5' })).data;
  assert.deepEqual(info.notes, ['F#', 'A', 'C', 'E']);
  assert.ok(info.in_keys.some((k) => k.key === 'G major' && k.numeral === 'viiø7'));
  assert.equal((await call('fretboard_shapes', { symbol: 'C' })).data.shapes[0].tab, 'x 3 2 0 1 0');
  assert.deepEqual((await call('analyze_progression', { chords: ['Dm7', 'G7', 'Cmaj7'] })).data.chords.map((c) => c.numeral), ['ii7', 'V7', 'Imaj7']);
  const plagal = (await call('analyze_progression', { chords: ['Fmaj7', 'Fm6', 'Cmaj7/E'] })).data;
  assert.equal(plagal.key, 'C major');
  assert.deepEqual(plagal.chords.map((c) => [c.numeral, c.role]), [['IVmaj7', 'diatonic'], ['iv6', 'borrowed from C minor'], ['Imaj7', 'diatonic']]);
  assert.deepEqual((await call('transpose_chords', { chords: ['Dm7', 'G7'], semitones: 3 })).data.chords, ['Fm7', 'Bb7']);
  const badChord = await call('chord_info', { symbol: 'Zmaj7' });
  assert.ok(badChord.error);
  assert.match(badChord.data, /not a chord symbol/);

  const created = (await call('create_progression', {
    title: 'MCP blues', tempo: 110, tags: ['blues'],
    chords: [{ symbol: 'C7', beats: 4 }, { symbol: 'F7', beats: 4, notes: ['F2', 'A3', 'Eb4'] }, { symbol: 'G7', beats: 2 }],
  })).data;
  assert.match(created.edit_url, /^http:\/\/chords\.test\/p\/\w+#k=/);
  assert.deepEqual(created.chords.map((c) => [c.symbol, c.start_beat, c.beats]), [['C7', 0, 4], ['F7', 4, 4], ['G7', 8, 2]]);
  assert.deepEqual(created.chords[1].notes, [41, 57, 63]);
  assert.equal(created.key, 'C major'); // C7–F7–G7: a blues in C

  const denied = await call('update_progression', { id: created.id, edit_key: 'guess', title: 'pwned' });
  assert.ok(denied.error);
  const updated = (await call('update_progression', {
    id: created.id, edit_key: created.edit_key, chords: [{ symbol: 'C7' }, { symbol: 'C7' }, { symbol: 'F7' }, { symbol: 'C7' }],
  })).data;
  assert.equal(updated.title, 'MCP blues');
  assert.equal(updated.bars, 4);
  assert.equal(updated.drums.enabled, false);

  const grooved = (await call('update_progression', {
    id: created.id, edit_key: created.edit_key, drums: { preset: 'boombap', pattern: { shaker: 'x.x.' } },
  })).data;
  assert.deepEqual([grooved.drums.enabled, grooved.drums.swing, grooved.drums.grooves['4/4'].pattern.kick], [true, 35, 'X......x.xX.....']);
  assert.equal(grooved.drums.grooves['4/4'].pattern.shaker, 'x.x.x.x.x.x.x.x.');
  assert.equal(grooved.chords.length, 4); // chords untouched
  const midiBytes = Buffer.from(await (await fetch(`http://127.0.0.1:${app.server.address().port}/api/progressions/${created.id}/midi`)).arrayBuffer());
  assert.ok(midiBytes.includes(0x99), 'drums exported on MIDI channel 10');
  const twoBar = (await call('update_progression', {
    id: created.id, edit_key: created.edit_key, drums: { bars: 2, pattern: { snare: '.'.repeat(16) + '....X.......XxxX' } },
  })).data.drums.grooves['4/4'];
  assert.equal(twoBar.bars, 2);
  assert.equal(twoBar.pattern.kick, 'X......x.xX.....'.repeat(2), 'the groove carries into bar 2');
  assert.equal(twoBar.pattern.snare.slice(16), '....X.......XxxX', 'bar 2 gets its own fill');
  const badPreset = await call('update_progression', { id: created.id, edit_key: created.edit_key, drums: { preset: 'polka' } });
  assert.ok(badPreset.error);

  // the web REST API sees the MCP-made progression and accepts its key
  const viaRest = await app.inject(`/api/progressions/${created.id}`);
  assert.equal(viaRest.json().source, 'mcp');
  assert.equal((await call('get_progression', { id: created.id })).data.chords.length, 4);
  assert.ok((await call('search_progressions', { query: 'blues' })).data.results.some((r) => r.id === created.id));
  assert.equal((await call('delete_progression', { id: created.id, edit_key: created.edit_key })).data.deleted, created.id);
  assert.ok((await call('get_progression', { id: created.id })).error);
});

test('MCP + edit links: shared access to a human-made loop, then exclusive ownership', { skip }, async (t) => {
  const app = await buildApp({ db, publicUrl: 'https://chords.test', limits: BIG });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const mcp = new Client({ name: 'test-client', version: '1.0.0' });
  t.after(async () => { await mcp.close(); await app.close(); });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.server.address().port}/mcp`)));
  const call = async (name, args) => {
    const r = await mcp.callTool({ name, arguments: args });
    return { error: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
  };
  const rest = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { 'x-edit-key': key } : {} });

  // a person saves a loop in the browser (same REST call the web app makes)
  const { progression, editKey: humanKey } = (await rest('POST', '/api/progressions', null, loop({ title: 'Made by a human' }))).json();
  const editLink = `https://chords.test/p/${progression.id}#k=${humanKey}`;

  // the AI is handed the edit link
  const opened = (await call('open_edit_link', { edit_link: `Please tweak this: ${editLink}` })).data;
  assert.equal(opened.title, 'Made by a human');
  assert.match(opened.access, /shared/);
  assert.ok((await call('open_edit_link', { edit_link: `https://chords.test/p/${progression.id}#k=${'x'.repeat(32)}` })).error);
  assert.ok((await call('open_edit_link', { edit_link: 'https://chords.test/p/nope' })).error);

  const edited = (await call('update_progression', { edit_link: editLink, tempo: 128, drums: { preset: 'house' } })).data;
  assert.deepEqual([edited.tempo, edited.drums.enabled], [128, true]);
  // shared: the human's key still works
  assert.equal((await rest('PUT', `/api/progressions/${progression.id}`, humanKey, { title: 'Still mine too' })).statusCode, 200);
  assert.ok((await call('update_progression', { edit_link: editLink, id: 'otherid123', title: 'x' })).error, 'mismatched id is refused');

  // exclusive: the AI takes ownership, the human's link stops working
  const owned = (await call('take_ownership', { edit_link: editLink })).data;
  assert.match(owned.access, /exclusive/);
  assert.notEqual(owned.edit_key, humanKey);
  assert.equal((await rest('PUT', `/api/progressions/${progression.id}`, humanKey, { title: 'Hey' })).statusCode, 403);
  assert.ok((await call('update_progression', { edit_link: editLink, title: 'old link' })).error);
  assert.equal((await call('update_progression', { edit_link: owned.edit_url, title: 'Now the AI owns it' })).data.title, 'Now the AI owns it');

  // people can rotate too (Share dialog → Reset edit link)
  const rotated = await rest('POST', `/api/progressions/${progression.id}/rotate-key`, owned.edit_key);
  assert.equal(rotated.statusCode, 200);
  assert.equal((await call('update_progression', { edit_link: owned.edit_url, title: 'AI again' })).error, true);
  assert.equal((await rest('POST', `/api/progressions/${progression.id}/rotate-key`, 'wrong')).statusCode, 403);
  assert.equal((await rest('DELETE', `/api/progressions/${progression.id}`, rotated.json().editKey)).statusCode, 204);
});

test('MCP: odd meters, meter changes that reflow chords, and a groove per meter', { skip }, async (t) => {
  const app = await buildApp({ db, publicUrl: 'https://chords.test', limits: BIG });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const mcp = new Client({ name: 'test-client', version: '1.0.0' });
  t.after(async () => { await mcp.close(); await app.close(); });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.server.address().port}/mcp`)));
  const call = async (name, args) => {
    const r = await mcp.callTool({ name, arguments: args });
    return { error: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
  };

  const made = (await call('create_progression', {
    title: 'Odd one', meter: '7/8', meter_changes: [{ bar: 3, meter: '4/4' }],
    chords: [{ symbol: 'Dm7' }, { symbol: 'G7' }, { symbol: 'Cmaj7' }, { symbol: 'A7', beats: 2 }, { symbol: 'A7b9', beats: 2 }],
    drums: { preset: 'seven', meter: '7/8' },
  })).data;
  assert.equal(made.meter, '7/8');
  assert.deepEqual(made.meter_changes, [{ bar: 3, meter: '4/4' }]);
  assert.deepEqual(made.chords.map((c) => [c.bar, c.start_beat, c.beats]), [[1, 0, 3.5], [2, 3.5, 3.5], [3, 7, 4], [4, 11, 2], [4, 13, 2]]);
  assert.equal(made.drums.grooves['7/8'].pattern.kick, 'X.......X.....');
  assert.ok(made.drums.grooves['4/4'], 'the 4/4 bars get their own groove');

  // make bar 4 a 3/4 bar: the chord on its 2nd half-bar at beat 3–4 is cut short, nothing moves before it
  const changed = (await call('update_progression', {
    edit_link: made.edit_url, meter_changes: [{ bar: 3, meter: '4/4' }, { bar: 4, meter: '3/4' }],
  })).data;
  assert.deepEqual(changed.meter_changes, [{ bar: 3, meter: '4/4' }, { bar: 4, meter: '3/4' }]);
  assert.deepEqual(changed.chords.map((c) => [c.symbol, c.bar, c.beats]), [['Dm7', 1, 3.5], ['G7', 2, 3.5], ['Cmaj7', 3, 4], ['A7', 4, 2], ['A7b9', 4, 1]]);

  // shrink bar 4 to 2/4: the chord on beat 3 no longer fits and is removed (and reported)
  const shrunk = (await call('update_progression', { edit_link: made.edit_url, meter_changes: [{ bar: 3, meter: '4/4' }, { bar: 4, meter: '2/4' }] })).data;
  assert.equal(shrunk.removed_chords, 1);
  assert.deepEqual(shrunk.chords.map((c) => c.symbol), ['Dm7', 'G7', 'Cmaj7', 'A7']);

  // edit the 4/4 groove only
  const grooved = (await call('update_progression', { edit_link: made.edit_url, drums: { meter: '4/4', preset: 'rock' } })).data;
  assert.equal(grooved.drums.grooves['4/4'].pattern.kick, 'X.......X.x.....');
  assert.equal(grooved.drums.grooves['7/8'].pattern.kick, 'X.......X.....', 'the 7/8 groove is untouched');
  assert.ok((await call('update_progression', { edit_link: made.edit_url, meter: '7/3' })).error);
  // delete bars completely: bar 3 (the 4/4 bar with Cmaj7) goes, bar 4 moves up and keeps its 2/4 meter
  const cut = (await call('update_progression', { edit_link: made.edit_url, delete_bars: [3] })).data;
  assert.deepEqual(cut.chords.map((c) => [c.symbol, c.bar]), [['Dm7', 1], ['G7', 2], ['A7', 3]]);
  assert.deepEqual(cut.meter_changes, [{ bar: 3, meter: '2/4' }]);
  assert.equal(cut.removed_chords, 1);
  assert.ok((await call('update_progression', { edit_link: made.edit_url, delete_bars: [1, 2, 3] })).error, 'cannot delete every bar');
  // documents saved before meters existed (beatsPerBar + one drum pattern) still read correctly
  await db.collection('progressions').insertOne({
    _id: 'legacyDoc01', title: 'Old one', beatsPerBar: 11, bars: 1, grid: 2, tempo: 90, sound: 'piano', listed: true,
    events: [{ start: 0, len: 44, sym: 'C', notes: [48, 52, 55] }], drums: { enabled: true, bars: 1, pattern: { kick: 'x...' } },
    editKeyHash: null, createdAt: new Date(), updatedAt: new Date(),
  });
  const legacy = (await call('get_progression', { id: 'legacyDoc01' })).data;
  assert.equal(legacy.meter, '11/4');
  assert.equal(legacy.drums.grooves['11/4'].pattern.kick, 'x...'.repeat(11));
  const midi = Buffer.from(await (await fetch(`http://127.0.0.1:${app.server.address().port}/api/progressions/${made.id}/midi`)).arrayBuffer());
  const sigs = [];
  for (let i = 22; i < midi.length - 6; i++) if (midi[i] === 0xff && midi[i + 1] === 0x58) sigs.push(`${midi[i + 3]}/${2 ** midi[i + 4]}`);
  assert.deepEqual(sigs, ['7/8', '2/4'], 'the deleted 4/4 bar is gone from the MIDI file too');
});

test('MCP Apps: tools link to the in-chat view, the view resource is self-contained, results say which view', { skip }, async (t) => {
  const app = await buildApp({ db, publicUrl: 'https://chords.test', limits: BIG });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const mcp = new Client({ name: 'apps-host', version: '1.0.0' }, {
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
  });
  t.after(async () => { await mcp.close(); await app.close(); });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${app.server.address().port}/mcp`)));

  const tools = (await mcp.listTools()).tools;
  const uri = tools.find((x) => x.name === 'chord_info')._meta.ui.resourceUri;
  assert.match(uri, /^ui:\/\/chordictionary\/view-[0-9a-f]{12}\.html$/);
  for (const tool of tools) {
    if (tool.name === 'delete_progression') assert.equal(tool._meta?.ui, undefined);
    else {
      assert.equal(tool._meta.ui.resourceUri, uri, `${tool.name} links to the view`);
      assert.equal(tool._meta['openai/outputTemplate'], uri);
    }
  }

  const { resources } = await mcp.listResources();
  assert.deepEqual(resources.map((r) => [r.uri, r.mimeType]), [[uri, 'text/html;profile=mcp-app']]);
  const res = (await mcp.readResource({ uri })).contents[0];
  assert.equal(res.mimeType, 'text/html;profile=mcp-app');
  assert.match(res.text, /^<!doctype html>/);
  assert.match(res.text, /<script type="module">/);
  assert.doesNotMatch(res.text, /<script[^>]+src=/, 'no external scripts: everything is inlined');
  assert.doesNotMatch(res.text, /import\s*[{*\w][^;]*from\s*["']\.{0,2}\//, 'no unresolved module imports left in the bundle');
  assert.deepEqual(res._meta.ui.csp.connectDomains, []);
  assert.ok(res._meta.ui.csp.resourceDomains.includes('https://fonts.gstatic.com'));
  assert.ok(res.text.length < 200_000, `view is ${res.text.length} bytes`);

  const view = async (name, args) => {
    const r = await mcp.callTool({ name, arguments: args });
    assert.ok(r.content[0].text.length > 0, 'hosts without UI still get text');
    return r.structuredContent;
  };
  assert.deepEqual(Object.values(await view('chord_info', { symbol: 'F#m7b5' })).slice(0, 2), ['chord', 'F#m7b5']);
  assert.equal((await view('identify_chord', { notes: ['E3', 'G3', 'C4'] })).view, 'identify');
  assert.deepEqual((await view('voice_chord', { symbol: 'Cmaj7', voicing: 'drop2' })).midi, [43, 48, 52, 59]);
  assert.equal((await view('fretboard_shapes', { symbol: 'G', instrument: 'mandolin' })).instrument_id, 'mandolin');
  assert.equal((await view('analyze_progression', { chords: ['Dm7', 'G7', 'Cmaj7'] })).view, 'sequence');
  assert.match((await view('transpose_chords', { chords: ['C'], semitones: -2 })).caption, /down 2 semitones/);
  const made = await view('create_progression', { title: 'View test', chords: [{ symbol: 'Am7' }, { symbol: 'D9' }] });
  assert.equal(made.view, 'loop');
  assert.ok(made.edit_url && made.url && made.midi_url && made.chords.length === 2);
  assert.equal((await view('search_progressions', { query: 'View test' })).view, 'search');
  assert.equal((await view('get_progression', { id: made.id })).view, 'loop');
  const deleted = await mcp.callTool({ name: 'delete_progression', arguments: { edit_link: made.edit_url } });
  assert.equal(deleted.structuredContent, undefined);
});
