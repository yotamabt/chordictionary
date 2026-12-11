// Builds the in-chat view (MCP Apps): the view's modules bundled with esbuild and inlined, with its
// CSS, into one self-contained HTML document. Served as a ui:// resource whose URI carries a content
// hash, so hosts that cache views pick up new versions.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));

export const VIEW_MIME_TYPE = 'text/html;profile=mcp-app';
// fonts are optional (system fonts are the fallback); nothing else is loaded from the network
export const VIEW_RESOURCE_DOMAINS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

export async function buildView() {
  const out = await build({
    entryPoints: [join(root, 'js/view/main.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2020',
    write: false,
    legalComments: 'none',
  });
  const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = await readFile(join(root, 'js/view/view.css'), 'utf8');
  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chordictionary</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400..800&family=Martian+Mono:wght@400;500;700&display=swap">
<style>${css}</style>
</head>
<body>
<main id="app" aria-live="polite"></main>
<script type="module">${js}</script>
</body>
</html>`;
  const hash = createHash('sha256').update(html).digest('hex').slice(0, 12);
  return { html, uri: `ui://chordictionary/view-${hash}.html`, bytes: Buffer.byteLength(html) };
}
