import { config } from './config.js';
import { key, parse, serialize, catalog, stableSort, reorder, validate, moveMatches, search } from './model.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, value) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value !== undefined) node.textContent = value;
  return node;
};
const project = (() => {
  if (config.owner && config.repo) return { owner: config.owner, repo: config.repo };
  if (!location.hostname.endsWith('.github.io')) return null;
  const owner = location.hostname.slice(0, -'.github.io'.length);
  const repo = location.pathname.split('/').filter(Boolean)[0] || `${owner}.github.io`;
  return { owner, repo };
})();
const scope = `pmd-moves:v1:${project ? `${project.owner}/${project.repo}/${config.branch}/${config.path}` : location.pathname}`;
const storage = {
  read(k, fallback) { try { return JSON.parse(localStorage.getItem(`${scope}:${k}`)) ?? fallback; } catch { return fallback; } },
  write(k, v) { try { localStorage.setItem(`${scope}:${k}`, JSON.stringify(v)); return true; } catch { return false; } },
  remove(k) { try { localStorage.removeItem(`${scope}:${k}`); } catch {} },
};
let names = new Map(), moveTypes = new Map(), published = [], data = [], publishedText = '', sha = null;
let token = null, owner = null, ready = false, editing = false, dirty = false;
let conflict = false, busy = false, refreshing = false, timer = null, lastCommit = 0;
let draftBase = null;
let draftSaved = true, failed = false, filterMove = '', selectedResult = -1, drag = null;
let openNames = storage.read('workspaces', []);
if (!Array.isArray(openNames)) openNames = [];
let scrollPositions = storage.read('scroll', {});
if (!scrollPositions || typeof scrollPositions !== 'object') scrollPositions = {};
let scrollTimer = null;
const clone = value => structuredClone(value);

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
  if (!draftSaved && editing) $('status').textContent += ' Browser storage unavailable; export or publish before closing.';
}
function updateControls() {
  $('mode').textContent = editing ? `Editing · ${owner}` : 'Read only';
  $('mode').classList.toggle('editing', editing);
  $('unlock').textContent = editing ? 'Lock editing' : 'Unlock editing';
  $('unlock').disabled = !ready || !project || busy || refreshing;
  $('publish').hidden = !editing;
  $('publish').disabled = !dirty || busy || refreshing || conflict || !!validate(data, names);
  $('discard').hidden = !editing || !dirty;
  $('discard').disabled = busy || refreshing;
  $('refresh').disabled = busy || refreshing || !ready;
  $('export').disabled = !ready;
}
function endpoint() {
  return `/repos/${encodeURIComponent(project.owner)}/${encodeURIComponent(project.repo)}/contents/${config.path.split('/').map(encodeURIComponent).join('/')}`;
}
async function api(path, auth = null, options = {}) {
  const headers = { Accept: 'application/vnd.github+json', ...options.headers };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const response = await fetch(`https://api.github.com${path}`, { ...options, headers, cache: 'no-store', redirect: 'error', credentials: 'omit' });
  if (!response.ok) {
    const info = await response.json().catch(() => ({}));
    const error = new Error(`GitHub ${response.status}: ${info.message || response.statusText}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
function decode64(value) {
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value.replace(/\s/g, '')), c => c.charCodeAt(0)));
}
function encode64(value) {
  const bytes = new TextEncoder().encode(value);
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}
async function remote(auth = null) {
  const file = await api(`${endpoint()}?ref=${encodeURIComponent(config.branch)}`, auth);
  if (file.type !== 'file' || file.encoding !== 'base64' || !file.sha) throw new Error('Expected a GitHub text file under 1 MB.');
  const text = decode64(file.content);
  const parsed = parse(text);
  return { text, data: parsed, sha: file.sha };
}
function acceptRemote(file) {
  published = file.data;
  publishedText = file.text;
  sha = file.sha;
}
function saveView() { storage.write('workspaces', openNames); }
function saveDraft() {
  if (!editing) return;
  dirty = serialize(data) !== serialize(published);
  if (dirty) {
    if (!conflict) draftBase = sha;
    draftSaved = storage.write(`draft:${owner.toLowerCase()}`, { baseSha: draftBase, data });
  }
  else { storage.remove(`draft:${owner.toLowerCase()}`); draftSaved = true; conflict = false; }
}
function touched(schedule = true) {
  if (!editing) return;
  saveDraft();
  failed = false;
  const issue = validate(data, names);
  if (conflict) status('Published file changed elsewhere. Export your draft, then discard/reload and merge manually.', true);
  else if (issue) status(`Draft saved locally. ${issue}`, true);
  else if (dirty) status('Draft saved locally · auto-publish pending');
  else status('All changes published.');
  updateControls();
  if (schedule) queuePublish();
}
function queuePublish() {
  clearTimeout(timer);
  if (!editing || !dirty || conflict || failed || validate(data, names)) return;
  timer = setTimeout(() => publish(false), Math.max(config.debounceMs, config.minimumCommitIntervalMs - (Date.now() - lastCommit)));
}
async function publish(manual = false) {
  if (!editing || !dirty || conflict || busy) return;
  if (refreshing) { queuePublish(); return; }
  const issue = validate(data, names);
  if (issue) { status(issue, true); return; }
  // A level or name input must finish before a commit can sort or publish its value.
  if (document.activeElement?.matches('.entry input')) { queuePublish(); return; }
  clearTimeout(timer);
  busy = true;
  failed = false;
  updateControls();
  const snapshot = clone(data);
  const text = serialize(snapshot);
  const base = sha;
  status('Publishing to GitHub…');
  try {
    const result = await api(endpoint(), token, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Update Pokémon movesets', content: encode64(text), sha: base, branch: config.branch }),
    });
    if (!result.content?.sha) throw new Error('GitHub did not return the new file SHA.');
    acceptRemote({ text, data: snapshot, sha: result.content.sha });
    lastCommit = Date.now();
    saveDraft();
    status(dirty ? 'Published snapshot · newer local changes pending' : 'Published to GitHub.');
  } catch (error) {
    if (error.status === 401) storage.remove('auth-token');
    // A write may have succeeded despite a lost response. Verify without overwriting remote edits.
    try {
      const latest = await remote(token);
      if (latest.text === text) {
        acceptRemote(latest);
        lastCommit = Date.now();
        saveDraft();
        status(dirty ? 'Published snapshot · newer local changes pending' : 'Published to GitHub.');
      } else if (latest.sha !== base) {
        conflict = true;
        status('Conflict: published file changed elsewhere. Export your draft, then discard/reload and merge manually.', true);
      } else {
        failed = true;
        status(`Publish failed; draft retained. ${error.message}. Use Publish now to retry.`, true);
      }
    } catch {
      failed = true;
      status(`Publish failed; draft retained. ${error.message}. Use Publish now to retry.`, true);
    }
  } finally {
    busy = false;
    updateControls();
    if (dirty && !conflict && !failed) queuePublish();
  }
}
async function refresh(manual = false) {
  if (!project || refreshing || busy || (editing && dirty)) {
    if (manual && editing && dirty) status('Local draft retained. Publish or discard it before refreshing.');
    return;
  }
  refreshing = true;
  const startingSha = sha;
  updateControls();
  try {
    const latest = await remote(editing ? token : null);
    if (busy || sha !== startingSha || (editing && dirty)) return;
    const changed = latest.sha !== sha;
    acceptRemote(latest);
    if (changed) {
      data = clone(published);
      render();
      renderSearch();
    }
    if (manual || changed) status(editing ? 'All changes published.' : 'Viewing latest published data.');
  } catch (e) {
    if (editing && e.status === 401) storage.remove('auth-token');
    status(`Live refresh unavailable; showing last loaded data. ${e.message}`, true);
  } finally { refreshing = false; updateControls(); }
}
async function unlock(auth) {
  // Restrict this personal-repository editor to the repository owner's GitHub login.
  const identity = await api('/user', auth);
  if (identity.login?.toLowerCase() !== project.owner.toLowerCase()) {
    const error = new Error('The token must belong to the repository owner.');
    error.invalidToken = true;
    throw error;
  }
  const latest = await remote(auth);
  acceptRemote(latest);
  owner = identity.login;
  token = auth;
  const tokenSaved = storage.write('auth-token', auth);
  editing = true;
  conflict = false;
  failed = false;
  draftSaved = true;
  data = clone(published);
  const draft = storage.read(`draft:${owner.toLowerCase()}`, null);
  draftBase = draft?.baseSha ?? sha;
  if (draft && Array.isArray(draft.data)) {
    data = draft.data;
    for (const p of data) {
      const original = published.find(x => x.name === p.name);
      if (draft.baseSha === sha && JSON.stringify(p.moves) !== JSON.stringify(original?.moves) && p.moves.every(m => Number.isInteger(Number(m.level)) && Number(m.level) >= 1 && Number(m.level) <= 100)) stableSort(p.moves);
      // Normalize a newly typed alias if the previous tab closed before blur.
      for (const m of p.moves) if (!original?.moves.some(o => o.move === m.move)) m.move = names.get(key(m.move)) || m.move;
      p.tms = p.tms.map(m => original?.tms.includes(m) ? m : names.get(key(m)) || m);
    }
    dirty = serialize(data) !== serialize(published);
    if (dirty && draft.baseSha !== sha) {
      conflict = true;
      status('Saved draft is based on an older file. Export it, then discard/reload and merge manually.', true);
    } else {
      touched();
    }
  } else { dirty = false; status('Editing enabled · changes auto-publish to GitHub.'); }
  if (!tokenSaved) $('status').textContent += ' Token could not be saved in browser storage.';
  render();
  renderSearch();
  updateControls();
}
function lock() {
  if (busy) return;
  saveDraft();
  if (dirty && !draftSaved && !confirm('Browser storage failed. Locking will lose your unpublished draft. Continue?')) return;
  clearTimeout(timer);
  storage.remove('auth-token');
  token = owner = null;
  editing = dirty = conflict = failed = false;
  data = clone(published);
  status('Read only · unpublished drafts are retained in this browser.');
  render();
  renderSearch();
  updateControls();
}
async function discard() {
  if (!editing || busy || refreshing || !confirm('Discard all unpublished changes and reload the current GitHub file? Export your draft first if you need it.')) return;
  clearTimeout(timer);
  refreshing = true;
  updateControls();
  try {
    const latest = await remote(token);
    acceptRemote(latest);
    data = clone(published);
    storage.remove(`draft:${owner.toLowerCase()}`);
    dirty = conflict = failed = false;
    draftSaved = true;
    status('Reloaded latest published data.');
    render(); renderSearch();
  } catch (e) {
    if (e.status === 401) storage.remove('auth-token');
    status(`Reload failed; draft retained. ${e.message}`, true);
  }
  finally { refreshing = false; updateControls(); }
}
function download() {
  const issue = validate(data, names);
  if (issue) { status(`Fix invalid entries before export. ${issue}`, true); return; }
  const blob = new Blob([serialize(data)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = el('a');
  anchor.href = url;
  anchor.download = 'pokemon_moves.txt';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function openPokemon(name) {
  if (!openNames.includes(name)) openNames.push(name);
  saveView();
  $('search').value = '';
  hideSearch();
  render();
  $('search').focus({ preventScroll: true });
  hideSearch();
  const card = [...$('workspaces').children].find(node => node.dataset.pokemon === name);
  card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function hideSearch() {
  $('results').hidden = true;
  $('search').setAttribute('aria-expanded', 'false');
  selectedResult = -1;
}
function chooseResult(result) {
  if (result.type === 'pokemon') openPokemon(result.name);
  else {
    filterMove = result.name;
    $('search').value = '';
    $('search').placeholder = `Filter ${filterMove} learners by Pokémon…`;
    render();
    $('search').focus();
    renderSearch();
  }
}
function renderSearch() {
  if (!ready) return;
  const query = $('search').value;
  let results;
  if (filterMove) {
    results = data.filter(p => key(p.name).includes(key(query)) && moveMatches(p, filterMove).some(Boolean)).map(p => {
      const [level, tm] = moveMatches(p, filterMove);
      return { type: 'pokemon', name: p.name, detail: level && tm ? 'Level-up + TM' : level ? 'Level-up' : 'TM' };
    });
  } else results = search(data, names, query);
  if (!query.trim() && !filterMove) { hideSearch(); return; }
  const box = $('results');
  box.replaceChildren();
  selectedResult = -1;
  for (const result of results) {
    const button = el('button', 'result');
    button.type = 'button';
    button.setAttribute('role', 'option');
    button.append(el('span', '', result.name), el('small', '', result.detail || (result.type === 'move' ? 'Move · find learners' : 'Pokémon')));
    button.addEventListener('click', () => chooseResult(result));
    box.append(button);
  }
  if (!results.length) box.append(el('div', 'no-results', 'No matches'));
  box.scrollTop = 0;
  box.hidden = false;
  $('search').setAttribute('aria-expanded', 'true');
}
function button(label, title, handler, cls = '') {
  const b = el('button', cls, label);
  b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.addEventListener('click', handler);
  return b;
}
function render() {
  const container = $('workspaces');
  container.replaceChildren();
  const lookup = new Map(data.map(p => [p.name, p]));
  openNames = openNames.filter((n, i, a) => lookup.has(n) && a.indexOf(n) === i);
  for (const name of openNames) container.append(workspace(lookup.get(name)));
  $('empty').hidden = openNames.length > 0;
  $('count').textContent = `${data.length} Pokémon / forms · ${names.size} moves`;
  $('filter').hidden = !filterMove;
  $('filter-label').textContent = filterMove ? `${filterMove} · ${data.filter(p => moveMatches(p, filterMove).some(Boolean)).length} Pokémon` : '';
}
const spriteBase = 'https://play.pokemonshowdown.com/sprites/';
function pokemonSpriteId(name) {
  const unown = /^Unown \[(\d+)\]$/.exec(name);
  if (unown) {
    const id = Number(unown[1]);
    if (id === 201) return 'unown';
    if (id >= 202 && id <= 226) return 'unown-' + String.fromCharCode(97 + id - 201);
    if (id === 415) return 'unown-exclamation';
    if (id === 416) return 'unown-question';
  }
  const forms = {
    'Castform [376]': 'castform',
    'Castform [377]': 'castform-snowy',
    'Castform [378]': 'castform-sunny',
    'Castform [379]': 'castform-rainy',
    'Deoxys [414]': 'deoxys',
    'Deoxys [417]': 'deoxys-attack',
    'Deoxys [418]': 'deoxys-defense',
    'Deoxys [419]': 'deoxys-speed',
  };
  return forms[name] || name.toLowerCase().replace(/♀/g, 'f').replace(/♂/g, 'm').replace(/[^a-z0-9]/g, '');
}
function pokemonSprite(name) {
  const id = pokemonSpriteId(name);
  const sprite = el('img', 'pokemon-sprite');
  sprite.alt = '';
  sprite.title = 'Animated sprite from Pokémon Showdown';
  sprite.width = 60;
  sprite.height = 60;
  sprite.decoding = 'async';
  sprite.referrerPolicy = 'no-referrer';
  const sources = [spriteBase + 'gen5ani/' + id + '.gif', spriteBase + 'ani/' + id + '.gif', spriteBase + 'gen5/' + id + '.png'];
  let attempt = 0;
  sprite.addEventListener('error', () => {
    if (++attempt < sources.length) sprite.src = sources[attempt];
    else sprite.hidden = true;
  });
  sprite.src = sources[0];
  return sprite;
}
function workspace(p) {
  const card = el('article', 'workspace');
  card.dataset.pokemon = p.name;
  const head = el('div', 'workspace-header');
  const identity = el('div', 'pokemon-identity');
  identity.append(pokemonSprite(p.name), el('h2', '', p.name));
  head.append(identity, button('×', `Close ${p.name}`, () => {
    openNames = openNames.filter(n => n !== p.name); saveView(); card.remove(); $('empty').hidden = openNames.length > 0;
  }, 'icon-btn'));
  const lists = el('div', 'lists');
  lists.append(listPanel(p, true), listPanel(p, false));
  card.append(head, lists);
  return card;
}
const typeNames = ['Typeless', 'Normal', 'Fire', 'Water', 'Grass', 'Electric', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel'];
function applyMoveType(node, move) {
  const type = moveTypes.get(key(move));
  if (Number.isInteger(type) && typeNames[type]) {
    node.dataset.type = String(type);
    node.title = `${typeNames[type]} type`;
  } else {
    delete node.dataset.type;
    node.removeAttribute('title');
  }
}
function listPanel(p, isLevel) {
  const list = isLevel ? p.moves : p.tms;
  const panel = el('section', 'list-panel');
  const head = el('div', 'list-heading');
  const title = el('h3');
  const entries = el('div', 'entries');
  const scrollKey = `${p.name}:${isLevel ? 'moves' : 'tms'}`;
  const label = isLevel ? 'Level-up' : 'TMs';
  const setTitle = () => { title.textContent = `${label} (${list.length})`; };
  head.append(title);
  if (editing) head.append(button('+ Add', `Add ${isLevel ? 'level-up move' : 'TM'} to ${p.name}`, () => {
    if (isLevel) { const entry = { level: 1, move: '' }; list.push(entry); stableSort(list); draw(); focusMove(list.indexOf(entry)); }
    else { list.push(''); draw(); focusMove(list.length - 1); }
    touched();
  }));
  function focusMove(index) { entries.children[index]?.querySelector('input.move')?.focus(); }
  function changeOrder(from, to) {
    if (!editing || from === to) return;
    reorder(list, from, to, isLevel);
    draw(); touched();
  }
  function draw() {
    const scroll = entries.scrollTop;
    entries.replaceChildren(); setTitle();
    list.forEach((value, index) => entries.append(makeRow(value, index)));
    entries.scrollTop = scroll;
  }
  function makeRow(value, index) {
    const row = el('div', 'entry');
    row.dataset.index = index;
    const move = isLevel ? value.move : value;
    if (filterMove && key(move) === key(filterMove)) row.classList.add('highlight');
    if (!editing) {
      row.classList.add('readonly');
      if (isLevel) row.append(el('span', 'level-text', value.level));
      const label = el('span', 'move', move);
      applyMoveType(label, move);
      row.append(label);
      return row;
    }
    const currentIndex = () => Number(row.dataset.index);
    const handle = el('span', 'drag-handle', '⠿');
    handle.draggable = true;
    handle.title = 'Drag to reorder';
    handle.addEventListener('dragstart', event => {
      drag = { entries, index: currentIndex() };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', 'pmd-entry');
      row.classList.add('dragging');
    });
    handle.addEventListener('dragend', () => { drag = null; row.classList.remove('dragging'); entries.querySelectorAll('.dragover').forEach(n => n.classList.remove('dragover')); });
    row.addEventListener('dragover', event => { if (drag?.entries === entries) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; row.classList.add('dragover'); } });
    row.addEventListener('dragleave', event => { if (!row.contains(event.relatedTarget)) row.classList.remove('dragover'); });
    row.addEventListener('drop', event => {
      if (drag?.entries !== entries) return;
      event.preventDefault();
      const from = drag.index; drag = null;
      changeOrder(from, currentIndex());
    });
    row.append(handle);
    if (isLevel) {
      const level = el('input', 'level');
      level.type = 'number'; level.min = '1'; level.max = '100'; level.step = '1'; level.value = value.level;
      level.setAttribute('aria-label', `${p.name} move level`);
      const validLevel = () => level.value !== '' && Number.isInteger(+level.value) && +level.value >= 1 && +level.value <= 100;
      level.classList.toggle('invalid', !validLevel());
      let levelEdited = false;
      level.addEventListener('input', () => {
        levelEdited = true;
        clearTimeout(timer); value.level = level.value; level.classList.toggle('invalid', !validLevel()); touched(false);
      });
      level.addEventListener('blur', () => {
        if (!levelEdited) { if (dirty) queuePublish(); return; }
        levelEdited = false;
        if (validLevel()) {
          value.level = +level.value;
          const before = [...list];
          stableSort(list);
          // Move existing DOM rows to preserve other input elements and focus.
          const rows = [...entries.children];
          list.forEach((entry, i) => {
            const node = rows[before.indexOf(entry)];
            if (node) { node.dataset.index = i; if (entries.children[i] !== node) entries.insertBefore(node, entries.children[i] || null); }
          });
          entries.querySelectorAll('.up').forEach((b,i) => { b.disabled = i === 0; });
          entries.querySelectorAll('.down').forEach((b,i) => { b.disabled = i === list.length - 1; });
        }
        touched();
      });
      level.addEventListener('keydown', event => { if (event.key === 'Enter') level.blur(); });
      row.append(level);
    }
    const input = el('input', 'move');
    input.type = 'text'; input.value = move; input.placeholder = 'Choose move'; input.autocomplete = 'off'; input.spellcheck = false;
    input.setAttribute('list', 'move-options');
    input.setAttribute('aria-label', `${p.name} ${isLevel ? 'level-up move' : 'TM'}`);
    input.classList.toggle('invalid', !names.has(key(move)));
    applyMoveType(input, move);
    function setMove(v) { if (isLevel) value.move = v; else list[currentIndex()] = v; }
    let moveEdited = false;
    input.addEventListener('input', () => {
      moveEdited = true;
      clearTimeout(timer); setMove(input.value); input.classList.toggle('invalid', !names.has(key(input.value))); applyMoveType(input, input.value); touched(false);
    });
    input.addEventListener('blur', () => {
      if (!moveEdited) { if (dirty) queuePublish(); return; }
      moveEdited = false;
      const canonical = names.get(key(input.value));
      if (canonical) { input.value = canonical; setMove(canonical); }
      input.classList.toggle('invalid', !canonical);
      applyMoveType(input, input.value);
      row.classList.toggle('highlight', !!filterMove && key(input.value) === key(filterMove));
      touched();
    });
    input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
    row.append(input);
    const controls = el('span', 'row-controls');
    const up = button('↑', 'Move entry up', () => changeOrder(currentIndex(), currentIndex() - 1), 'up');
    const down = button('↓', 'Move entry down', () => changeOrder(currentIndex(), currentIndex() + 1), 'down');
    up.disabled = index === 0; down.disabled = index === list.length - 1;
    controls.append(up, down, button('×', 'Remove entry', () => { list.splice(currentIndex(), 1); draw(); touched(); }, 'remove'));
    row.append(controls);
    return row;
  }
  panel.append(head, entries);
  draw();
  // Restore after insertion, when the element has layout.
  requestAnimationFrame(() => { entries.scrollTop = Number(scrollPositions[scrollKey]) || 0; });
  entries.addEventListener('scroll', () => {
    scrollPositions[scrollKey] = entries.scrollTop;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => storage.write('scroll', scrollPositions), 150);
  });
  return panel;
}

$('search').addEventListener('input', renderSearch);
$('search').addEventListener('focus', renderSearch);
$('search').addEventListener('keydown', event => {
  if (event.key === 'Escape') { hideSearch(); return; }
  if ($('results').hidden && event.key === 'ArrowDown') renderSearch();
  const rows = [...$('results').querySelectorAll('.result')];
  if (!rows.length || $('results').hidden) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    selectedResult = Math.max(0, Math.min(rows.length - 1, selectedResult + (event.key === 'ArrowDown' ? 1 : -1)));
    rows.forEach((r, i) => { r.classList.toggle('active', i === selectedResult); r.setAttribute('aria-selected', i === selectedResult ? 'true' : 'false'); });
    rows[selectedResult].scrollIntoView({ block: 'nearest' });
  } else if (event.key === 'Enter') { event.preventDefault(); rows[Math.max(0, selectedResult)].click(); }
});
document.addEventListener('click', event => { if (!event.target.closest('.search-wrap')) hideSearch(); });
$('clear-filter').addEventListener('click', () => {
  filterMove = ''; $('search').value = ''; $('search').placeholder = 'e.g. Charmander or Psywave'; render(); hideSearch();
});
$('unlock').addEventListener('click', () => {
  if (editing) { lock(); return; }
  $('auth-error').textContent = ''; $('token').value = ''; $('auth-dialog').showModal(); $('token').focus();
});
$('cancel-auth').addEventListener('click', () => { $('token').value = ''; $('auth-dialog').close(); });
$('auth-dialog').addEventListener('close', () => { $('token').value = ''; });
$('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const auth = $('token').value.trim();
  if (!auth) return;
  $('submit-auth').disabled = true; $('cancel-auth').disabled = true; $('auth-error').textContent = 'Verifying GitHub account…';
  try { await unlock(auth); $('auth-dialog').close(); }
  catch (e) { $('auth-error').textContent = e.message; }
  finally { $('submit-auth').disabled = false; $('cancel-auth').disabled = false; $('token').value = ''; }
});
$('auth-dialog').addEventListener('cancel', event => { if ($('submit-auth').disabled) event.preventDefault(); });
$('publish').addEventListener('click', () => publish(true));
$('refresh').addEventListener('click', () => refresh(true));
$('discard').addEventListener('click', discard);
$('export').addEventListener('click', download);
window.addEventListener('pagehide', () => { if (editing && !conflict) saveDraft(); storage.write('scroll', scrollPositions); });
window.addEventListener('beforeunload', event => { if (editing && (dirty || busy)) { event.preventDefault(); event.returnValue = ''; } });
async function initialize() {
  try {
    const [catalogResponse, snapshotResponse] = await Promise.all([fetch('moves.json'), fetch('pokemon_moves.txt')]);
    if (!catalogResponse.ok || !snapshotResponse.ok) throw new Error('Could not load the bundled data files.');
    const moveCatalog = await catalogResponse.json();
    names = catalog(moveCatalog);
    moveTypes = new Map();
    for (const m of moveCatalog.moves) {
      const k = key(m.name);
      if (k && m.id !== 0 && m.name !== '-') moveTypes.set(k, m.type_id);
    }
    const text = await snapshotResponse.text();
    acceptRemote({ text, data: parse(text), sha: null });
    data = clone(published);
    for (const name of [...names.values()].sort((a,b) => a.localeCompare(b))) { const option = el('option'); option.value = name; $('move-options').append(option); }
    ready = true; $('search').disabled = false; render(); updateControls();
    if (project) {
      const savedToken = storage.read('auth-token', null);
      if (typeof savedToken === 'string' && savedToken.trim()) {
        refreshing = true;
        updateControls();
        status('Restoring editing access…');
        try {
          await unlock(savedToken);
        } catch (e) {
          if (e.status === 401 || e.invalidToken) storage.remove('auth-token');
          status(`Could not restore editing access. ${e.message}. Unlock editing to try again.`, true);
        } finally {
          refreshing = false;
          updateControls();
        }
        if (!editing) {
          await refresh(false);
          status('Editing access could not be restored. Unlock editing to try again.', true);
        }
      } else {
        status('Checking latest GitHub data…');
        await refresh(true);
      }
      setInterval(() => { if (!document.hidden) refresh(); }, config.pollMs);
    }
    else status('Read-only local preview. Deploy to GitHub Pages or configure owner/repo in config.js for editing.');
  } catch (e) { status(`Unable to load editor: ${e.message}`, true); }
}
initialize();
