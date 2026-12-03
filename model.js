// Pure data functions, shared by the editor and automated tests.
export function key(name) {
  return String(name).normalize('NFKC').toLowerCase().replace(/[\s-]+/g, '');
}
export function parse(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.trim().split(/\n[\t ]*\n+/);
  const seen = new Set();
  return blocks.map((block, i) => {
    const lines = block.split('\n').map(s => s.trim());
    const name = lines[0];
    const mi = lines.indexOf('Moves');
    const ti = lines.indexOf('TMs');
    if (!name || mi !== 1 || ti <= mi || seen.has(name)) {
      throw new Error(`Invalid or duplicate Pokémon block ${i + 1}: ${name}`);
    }
    seen.add(name);
    const moves = lines.slice(mi + 1, ti).map(line => {
      const match = line.match(/^(\d+)\s+(.+)$/);
      if (!match || +match[1] < 1 || +match[1] > 100) throw new Error(`Invalid level-up entry for ${name}: ${line}`);
      return { level: +match[1], move: match[2] };
    });
    const tms = lines.slice(ti + 1);
    return { name, moves, tms };
  });
}
export function serialize(data) {
  return data.map(p => [p.name, '    Moves', ...p.moves.map(m => `${m.level} ${m.move}`), '    TMs', ...p.tms].join('\n')).join('\n\n') + '\n';
}
export function catalog(data) {
  const names = new Map();
  for (const m of data.moves) {
    const k = key(m.name);
    if (k && m.id !== 0 && m.name !== '-') names.set(k, m.name);
  }
  return names;
}
export function stableSort(moves) {
  moves.sort((a, b) => Number(a.level) - Number(b.level));
}
export function reorder(list, from, to, isLevel) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return;
  const [entry] = list.splice(from, 1);
  list.splice(to, 0, entry);
  if (isLevel) {
    const neighbor = from < to ? list[to - 1] : list[to + 1];
    entry.level = neighbor.level;
    stableSort(list);
  }
}
export function validate(data, names) {
  for (const p of data) {
    for (const entry of p.moves) {
      if (!Number.isInteger(Number(entry.level)) || Number(entry.level) < 1 || Number(entry.level) > 100) return `${p.name}: level must be an integer from 1 to 100.`;
      if (!names.has(key(entry.move))) return `${p.name}: choose a valid level-up move.`;
    }
    const seen = new Set();
    for (const move of p.tms) {
      const k = key(move);
      if (!names.has(k)) return `${p.name}: choose a valid TM move.`;
      if (seen.has(k)) return `${p.name}: duplicate TM ${move}.`;
      seen.add(k);
    }
  }
  return '';
}
export function moveMatches(p, move) {
  const k = key(move);
  return [p.moves.some(m => key(m.move) === k), p.tms.some(m => key(m) === k)];
}
export function search(data, names, query) {
  const q = key(query);
  if (!q) return [];
  const rank = n => key(n) === q ? 0 : key(n).startsWith(q) ? 1 : 2;
  const matching = [...names.values()].filter(n => key(n).includes(q));
  const results = [
    ...data.filter(p => key(p.name).includes(q)).map(p => ({ type: 'pokemon', name: p.name })),
    ...matching.map(name => ({ type: 'move', name })),
  ].sort((a, b) => rank(a.name) - rank(b.name) || (a.type === b.type ? 0 : a.type === 'pokemon' ? -1 : 1) || a.name.localeCompare(b.name));
  return results;
}
