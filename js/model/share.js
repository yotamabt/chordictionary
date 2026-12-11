// Share payloads: what a shared loop contains, how it is validated, and how it is
// packed into a self-contained link when no share server is available.
// Runs in browsers and in Node (the share server validates uploads with it).
import { decodeTrack, encodeTrack, metersInUse } from './track.js';
import { normalizeDrums } from './drums.js';

export const APP_ID = 'chordictionary';
export const PAYLOAD_VERSION = 1;
export const MAX_TRACK_CHARS = 200_000;
export const MAX_EVENTS = 4000;

const cleanTitle = (t) => String(t ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Untitled loop';

export function makePayload({ track, tempo, sound, title, drums }) {
  return {
    app: APP_ID,
    v: PAYLOAD_VERSION,
    title: cleanTitle(title),
    tempo: Math.round(tempo),
    sound: String(sound || 'piano'),
    track: encodeTrack(track),
    drums: normalizeDrums(drums, metersInUse(track)),
  };
}

/** Validate untrusted input. Returns a normalised payload or null. */
export function readPayload(obj) {
  if (!obj || typeof obj !== 'object' || obj.app !== APP_ID || obj.v !== PAYLOAD_VERSION) return null;
  if (typeof obj.track !== 'string' || obj.track.length > MAX_TRACK_CHARS) return null;
  if (obj.track.split('~').length - 1 > MAX_EVENTS) return null;
  const track = decodeTrack(obj.track);
  if (!track || track.events.length > MAX_EVENTS) return null;
  const tempo = Number(obj.tempo);
  return {
    app: APP_ID,
    v: PAYLOAD_VERSION,
    title: cleanTitle(obj.title),
    tempo: tempo >= 40 && tempo <= 240 ? Math.round(tempo) : 90,
    sound: /^[a-zA-Z]{2,20}$/.test(obj.sound) ? obj.sound : 'piano',
    track: encodeTrack(track), // re-encoded: only well-formed events survive
    drums: normalizeDrums(obj.drums, metersInUse(track)),
  };
}

/* ------------------------------------------------------ compact links */

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** Pack a payload into a URL-safe string: "d" + deflate-raw (or "p" + plain if unsupported). */
export async function packPayload(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream === 'function') {
    return `d${toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')))}`;
  }
  return `p${toBase64Url(bytes)}`;
}

/** Inverse of packPayload; returns a validated payload or null. */
export async function unpackPayload(packed) {
  try {
    const kind = packed[0];
    let bytes = fromBase64Url(packed.slice(1));
    if (kind === 'd') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    else if (kind !== 'p') return null;
    if (bytes.length > MAX_TRACK_CHARS * 2) return null;
    return readPayload(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

/** Stable short id for a payload (same loop → same id), used by the share server. */
export async function payloadId(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return toBase64Url(hash).slice(0, 10);
}

export const SHARE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
