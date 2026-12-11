// Share dialog: link, social networks, native share sheet and file exports.
// The app passes a "context" describing what is being shared (a loop or a chord).

const enc = encodeURIComponent;
const NETWORKS = {
  whatsapp: ({ text, url }) => `https://wa.me/?text=${enc(`${text} ${url}`)}`,
  facebook: ({ url }) => `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`,
  x: ({ text, url }) => `https://x.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`,
  telegram: ({ text, url }) => `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`,
  reddit: ({ title, url }) => `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(title)}`,
  email: ({ title, text, url }) => `mailto:?subject=${enc(title)}&body=${enc(`${text}\n\n${url}`)}`,
};

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function createShareDialog({ toast, onImport }) {
  const dlg = document.getElementById('share-dialog');
  const urlInput = dlg.querySelector('#share-url');
  const note = dlg.querySelector('#share-note');
  const heading = dlg.querySelector('#share-what');
  const files = dlg.querySelector('#share-files');
  const nativeBtn = dlg.querySelector('[data-net="native"]');
  const importInput = dlg.querySelector('#share-import');
  const editBox = dlg.querySelector('#share-edit');
  const editInput = dlg.querySelector('#share-edit-url');
  let ctx = null;
  let link = null;

  const ensureLink = async () => {
    if (!link) link = await ctx.getLink();
    return link;
  };

  async function open(context) {
    ctx = context;
    link = null;
    heading.textContent = ctx.title;
    urlInput.value = 'Creating link…';
    note.textContent = '';
    editBox.hidden = true;
    files.querySelectorAll('[data-loop-only]').forEach((el) => { el.hidden = ctx.kind !== 'loop'; });
    nativeBtn.hidden = !navigator.share;
    if (!dlg.open) dlg.showModal();
    try {
      const l = await ensureLink();
      urlInput.value = l.url;
      editBox.hidden = !l.editUrl;
      editInput.value = l.editUrl || '';
      const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
      note.textContent = l.note + (local
        ? ' This link points at localhost, so it only opens on this computer. Host the app (npm start on a server) to share it with others.'
        : '');
    } catch (e) {
      urlInput.value = '';
      note.textContent = `Could not create a link${e?.message ? `: ${e.message}` : ''}.`;
    }
  }

  async function copyLink() {
    const { url } = await ensureLink();
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      urlInput.select();
      toast('Press Ctrl+C to copy the selected link');
    }
  }

  async function shareToInstagram() {
    const { url } = await ensureLink();
    const blob = await ctx.image();
    const file = new File([blob], `${ctx.fileBase}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: ctx.title, text: `${ctx.text} ${url}` });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    // Instagram has no web share link: hand over the image and put the link on the clipboard
    download(blob, `${ctx.fileBase}.png`);
    try { await navigator.clipboard.writeText(url); } catch { /* ignore */ }
    toast('Image saved and link copied. Post the image from the Instagram app and paste the link in your caption or bio.');
  }

  dlg.addEventListener('click', async (e) => {
    const net = e.target.closest('[data-net]')?.dataset.net;
    const file = e.target.closest('[data-file]')?.dataset.file;
    if (e.target.closest('#share-copy')) return copyLink();
    if (e.target.closest('#share-edit-reset') && ctx.resetEdit) {
      if (!confirm('Reset the edit link? Every older edit link stops working, including ones on your other devices or given to an AI. This browser keeps access.')) return;
      try {
        editInput.value = await ctx.resetEdit();
        link = { ...link, editUrl: editInput.value };
        toast('New edit link created. The old ones no longer work');
      } catch (err) {
        toast(`Could not reset the link: ${err.message}`);
      }
      return;
    }
    if (e.target.closest('#share-edit-copy')) {
      try { await navigator.clipboard.writeText(editInput.value); toast('Edit link copied. Keep it private'); } catch { editInput.select(); }
      return;
    }
    if (net === 'instagram') return shareToInstagram();
    if (net === 'native') {
      const { url } = await ensureLink();
      try { await navigator.share({ title: ctx.title, text: ctx.text, url }); } catch { /* cancelled */ }
      return;
    }
    if (net && NETWORKS[net]) {
      const { url } = await ensureLink();
      const target = NETWORKS[net]({ title: ctx.title, text: ctx.text, url });
      if (net === 'email') location.href = target;
      else window.open(target, '_blank', 'noopener,noreferrer,width=640,height=640');
      return;
    }
    if (file === 'image') download(await ctx.image(), `${ctx.fileBase}.png`);
    else if (file === 'midi') download(new Blob([ctx.midi()], { type: 'audio/midi' }), `${ctx.fileBase}.mid`);
    else if (file === 'song') download(new Blob([ctx.songFile()], { type: 'application/json' }), `${ctx.fileBase}.chordloop.json`);
    else if (file === 'open') importInput.click();
  });

  importInput.addEventListener('change', async () => {
    const f = importInput.files[0];
    importInput.value = '';
    if (!f) return;
    if (f.size > 1024 * 1024) { toast('That file is too large to be a Chordictionary loop'); return; }
    if (await onImport(await f.text())) dlg.close();
  });

  return { open };
}
