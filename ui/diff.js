'use strict';
// Draws a unified diff, one column or side by side, with picking of single lines.
window.diffView = (() => {
  const { h } = window.ui;
  const LIMIT = 3000;

  // Every row keeps its line number within the diff text: that is what a commit picks.
  function parse(text) {
    const items = [];
    let hunk = null;
    let oldNo = 0;
    let newNo = 0;
    const lines = text.replace(/\n$/, '').split('\n');
    lines.forEach((line, i) => {
      if (line.startsWith('diff --git')) {
        hunk = null;
        items.push({ type: 'file', text: line.match(/ b\/(.*)$/)?.[1] || line.slice(11) });
      } else if (line.startsWith('@@')) {
        const m = line.match(/-(\d+)(?:,\d+)? \+(\d+)/);
        if (m) { oldNo = Number(m[1]); newNo = Number(m[2]); }
        hunk = { type: 'hunk', text: line, rows: [] };
        items.push(hunk);
      } else if (!hunk) {
        if (/^(new file|deleted file|rename |Binary )/.test(line)) items.push({ type: 'meta', text: line.replace(/ mode \d+$/, '') });
      } else if (line[0] === '\\') {
        hunk.rows.push({ kind: 'note', i, text: line.slice(2) });
      } else {
        const kind = line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'same';
        const row = { kind, i, text: line.slice(1) };
        if (kind !== 'add') row.old = oldNo++;
        if (kind !== 'del') row.new = newNo++;
        hunk.rows.push(row);
      }
    });
    return items;
  }

  // A run of removals followed by additions is one edit: pair them up.
  function pairs(rows) {
    const out = [];
    for (let i = 0; i < rows.length;) {
      if (rows[i].kind !== 'del' && rows[i].kind !== 'add') { out.push([rows[i], rows[i]]); i++; continue; }
      const dels = [];
      const adds = [];
      while (rows[i]?.kind === 'del') dels.push(rows[i++]);
      while (rows[i]?.kind === 'add') adds.push(rows[i++]);
      for (let n = 0; n < Math.max(dels.length, adds.length); n++) out.push([dels[n], adds[n]]);
      if (dels.length === adds.length) dels.forEach((d, n) => mark(d, adds[n]));
    }
    return out;
  }
  // Highlights the part of a line that changed.
  function mark(a, b) {
    let start = 0;
    const max = Math.min(a.text.length, b.text.length);
    while (start < max && a.text[start] === b.text[start]) start++;
    let end = 0;
    while (end < max - start && a.text[a.text.length - 1 - end] === b.text[b.text.length - 1 - end]) end++;
    if (!start && !end) return;
    a.mark = [start, a.text.length - end];
    b.mark = [start, b.text.length - end];
  }
  const content = (row) => {
    if (!row.mark || row.mark[0] >= row.mark[1]) return row.text || ' ';
    const [from, to] = row.mark;
    return [row.text.slice(0, from), h('em', {}, row.text.slice(from, to)), row.text.slice(to)];
  };

  // Dragging down the line numbers picks or drops a run of lines.
  let drag = null;
  window.addEventListener('mouseup', () => {
    if (!drag) return;
    const done = drag.done;
    drag = null;
    done();
  });

  // pick: { has(i), set(i, on), done() } or null when lines cannot be picked.
  function view(text, { split = false, pick = null, full = false, more } = {}) {
    if (!text) return h('div', { class: 'empty muted' }, 'No text changes to show');
    const items = parse(text);
    const cells = new Map();
    const paint = (i, on) => cells.get(i)?.forEach((el) => el.classList.toggle('picked', on));
    const choose = (i, on) => { pick.set(i, on); paint(i, on); };

    const gutter = (row, no) => {
      const changed = row && (row.kind === 'add' || row.kind === 'del');
      const el = h('span', { class: 'no' }, no ?? '');
      if (!pick || !changed) return el;
      el.classList.add('can');
      if (pick.has(row.i)) el.classList.add('picked');
      el.title = 'Click or drag to include these lines in the commit';
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        drag = { on: !pick.has(row.i), done: pick.done };
        choose(row.i, drag.on);
      });
      el.addEventListener('mouseenter', () => { if (drag) choose(row.i, drag.on); });
      cells.set(row.i, [...(cells.get(row.i) || []), el]);
      return el;
    };
    const unified = (row) => (row.kind === 'note' ? h('div', { class: 'meta' }, row.text)
      : h('div', { class: `ln ${row.kind}` }, gutter(row, row.old), gutter(row, row.new),
        h('span', { class: 'sign' }, row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ''),
        h('span', { class: 'code' }, content(row))));
    const side = (row, which) => (!row || row.kind === 'note' ? h('div', { class: 'half void' })
      : h('div', { class: `half ${row.kind}` }, gutter(row, row[which]), h('span', { class: 'code' }, content(row))));

    const out = [];
    let count = 0;
    for (const item of items) {
      if (!full && count > LIMIT) {
        out.push(h('div', { class: 'pad' }, h('button', { type: 'button', onclick: more }, 'Show the whole diff')));
        break;
      }
      if (item.type === 'file') { out.push(h('div', { class: 'file' }, item.text)); continue; }
      if (item.type === 'meta') { out.push(h('div', { class: 'meta' }, item.text)); continue; }
      const changed = item.rows.filter((r) => r.kind === 'add' || r.kind === 'del');
      const box = pick && changed.length ? h('input', {
        type: 'checkbox', title: 'Include this block in the commit',
        checked: changed.every((r) => pick.has(r.i)), indeterminate: !changed.every((r) => pick.has(r.i)) && changed.some((r) => pick.has(r.i)),
        onchange: (e) => { changed.forEach((r) => choose(r.i, e.target.checked)); pick.done(); },
      }) : null;
      out.push(h('div', { class: 'hunk' }, box, h('span', {}, item.text)));
      const paired = pairs(item.rows);
      count += item.rows.length;
      if (split) for (const [a, b] of paired) out.push(a?.kind === 'note' ? h('div', { class: 'meta' }, a.text) : h('div', { class: 'pair' }, side(a, 'old'), side(b, 'new')));
      else for (const row of item.rows) out.push(unified(row));
    }
    return h('div', { class: `diff lerd-mono ${split ? 'split-diff' : ''}` }, out);
  }
  return view;
})();
