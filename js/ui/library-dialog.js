// Library dialog: the public collection (searchable) and the loops made in this browser.
const uni = (s) => String(s).replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function ago(date) {
  const s = (Date.now() - new Date(date).getTime()) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function createLibraryDialog({ api, getMine, onOpen, onDelete, toast }) {
  const dlg = document.getElementById('library-dialog');
  const list = dlg.querySelector('#lib-list');
  const search = dlg.querySelector('#lib-search');
  const more = dlg.querySelector('#lib-more');
  let tab = 'public';
  let nextOffset = null;
  let timer;
  let seq = 0;

  const card = (p, mine) => `<li class="lib-item">
    <button type="button" class="lib-open" data-open="${esc(p.id)}">
      <span class="lib-title">${esc(p.title)}</span>
      <span class="lib-chords">${esc((p.chords || []).slice(0, 8).map(uni).join('  '))}${(p.chords || []).length > 8 ? '  …' : ''}</span>
      <span class="lib-meta">${esc([p.key, p.meter && p.meter !== '4/4' && p.meter, p.tempo && `${p.tempo} BPM`, p.bars && `${p.bars} bars`, p.updatedAt && ago(p.updatedAt)].filter(Boolean).join(' · '))}</span>
    </button>
    ${mine ? `<button type="button" class="lib-del" data-del="${esc(p.id)}" aria-label="Delete ${esc(p.title)}">Delete</button>` : ''}
  </li>`;

  async function loadPublic(append = false) {
    const my = ++seq;
    if (!append) list.innerHTML = '<li class="lib-empty">Loading…</li>';
    try {
      const res = await api.search(search.value, append ? nextOffset : 0);
      if (my !== seq) return;
      nextOffset = res.nextOffset;
      const html = res.items.map((p) => card(p, false)).join('');
      if (append) list.insertAdjacentHTML('beforeend', html);
      else list.innerHTML = html || `<li class="lib-empty">${search.value ? 'Nothing matches that search.' : 'No public loops yet. Save one and it shows up here.'}</li>`;
      more.hidden = nextOffset === null;
    } catch {
      list.innerHTML = '<li class="lib-empty">The library is unavailable right now (no server connection).</li>';
      more.hidden = true;
    }
  }

  function renderMine() {
    const q = search.value.trim().toLowerCase();
    const items = getMine().filter((p) => !q || `${p.title} ${(p.chords || []).join(' ')}`.toLowerCase().includes(q));
    list.innerHTML = items.map((p) => card(p, true)).join('')
      || '<li class="lib-empty">Loops you save in this browser appear here. They also stay editable through their edit links.</li>';
    more.hidden = true;
  }

  const refresh = () => (tab === 'public' ? loadPublic() : renderMine());

  function setTab(t) {
    tab = t;
    dlg.querySelectorAll('[data-lib]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.lib === t)));
    refresh();
  }

  dlg.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-lib]')?.dataset.lib;
    const open = e.target.closest('[data-open]')?.dataset.open;
    const del = e.target.closest('[data-del]')?.dataset.del;
    if (t) setTab(t);
    else if (open) { dlg.close(); onOpen(open); }
    else if (del) {
      const p = getMine().find((x) => x.id === del);
      if (!p || !confirm(`Delete “${p.title}” for everyone? This can't be undone.`)) return;
      if (await onDelete(del)) renderMine();
    } else if (e.target.closest('#lib-more')) loadPublic(true);
  });
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });

  return {
    open(t = 'public') {
      if (!dlg.open) dlg.showModal();
      setTab(t);
      search.focus();
    },
    toast,
  };
}
