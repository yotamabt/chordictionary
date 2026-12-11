// Serves index.html, with per-progression link previews (Open Graph) on /p/:id pages.
import { readFile } from 'node:fs/promises';

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const uni = (s) => s.replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');

export async function loadIndex(file) {
  return readFile(file, 'utf8');
}

/** index.html for a progression page: <base> so relative assets resolve from /p/:id, plus OG tags. */
export function progressionPage(html, p, url) {
  const chords = (p.chords || []).slice(0, 12).map(uni).join(' · ');
  const desc = [p.key, `${p.tempo} BPM`, chords].filter(Boolean).join(' · ');
  const title = `${p.title} · Chordictionary`;
  return html
    .replace('<head>', '<head>\n  <base href="../">')
    .replace(/<title>[^<]*<\/title>/, `<title>${attr(title)}</title>`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${attr(p.title)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${attr(desc)}">`)
    .replace('<meta property="og:type" content="website">', `<meta property="og:type" content="music.song">\n  <meta property="og:url" content="${attr(url)}">`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${attr(desc)}">`);
}
