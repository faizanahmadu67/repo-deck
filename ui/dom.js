'use strict';
// DOM helpers, icons, dialogs, popovers and menus. Everything on screen is built
// as DOM nodes, so names from git are never parsed as HTML.
window.ui = (() => {
  const dlg = document.getElementById('dlg');
  const picker = document.getElementById('picker');
  const pop = document.getElementById('pop');

  // A window is announced by its title.
  for (const box of [dlg, picker]) {
    const show = box.showModal.bind(box);
    box.showModal = () => {
      box.setAttribute('aria-label', box.querySelector('strong')?.textContent || 'RepoDeck');
      show();
    };
  }

  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
    // Clickable rows are reachable from the keyboard, and fields always have a name.
    if (props?.onclick && tag === 'div' && /(^| )(row|item)( |$)/.test(el.className)) el.tabIndex = 0;
    if (/^(input|textarea|select)$/.test(tag) && el.placeholder && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', el.placeholder);
    return el;
  }
  const btn = (label, onclick, cls, extra) => h('button', { type: 'button', class: cls, onclick, ...extra }, label);
  const pill = (text, cls = '') => h('span', { class: `pill ${cls}` }, text);

  const ICONS = {
    repo: ['M5 4a2 2 0 0 1 2-2h12v16H7a2 2 0 0 0-2 2z', 'M5 20a2 2 0 0 0 2 2h12v-4'],
    branch: ['M6 8.5v7', 'M18 8.5c0 5-12 3.500-12 7', 'M6 3.5a2.5 2.5 0 1 0 .01 0', 'M6 15.5a2.5 2.5 0 1 0 .01 0', 'M18 3.5a2.5 2.5 0 1 0 .01 0'],
    sync: ['M20 11a8 8 0 0 0-14.500-4L4 9', 'M4 4v5h5', 'M4 13a8 8 0 0 0 14.500 4L20 15', 'M20 20v-5h-5'],
    up: ['M12 20V5', 'M6 11l6-6 6 6'],
    back: ['M19 12H5', 'M11 6l-6 6 6 6'],
    down: ['M12 4v15', 'M6 13l6 6 6-6'],
    caret: ['M7 10l5 5 5-5'],
    check: ['M5 12.500l5 5L19 7'],
    gear: ['M4 7h9', 'M17 7h3', 'M15 4.500v5', 'M4 17h3', 'M11 17h9', 'M9 14.500v5'],
    more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
    external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
    code: ['M9 7l-5 5 5 5', 'M15 7l5 5-5 5'],
    stash: ['M4 8h16v11H4z', 'M3 4h18v4H3z', 'M9 12h6'],
    folder: ['M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z'],
    lock: ['M6 11h12v9H6z', 'M8.500 11V8a3.500 3.500 0 0 1 7 0v3'],
    person: ['M12 4a4 4 0 1 0 .01 0', 'M4 20c1-4 4.500-6 8-6s7 2 8 6'],
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? '3' : '1.800', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'icon', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    for (const d of ICONS[name]) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  // Status of a file as a small coloured square.
  const STATUS = { A: ['+', 'add', 'Added'], '?': ['+', 'add', 'New'], M: ['•', 'mod', 'Modified'], D: ['−', 'del', 'Deleted'], R: ['→', 'mod', 'Renamed'], C: ['→', 'mod', 'Copied'], T: ['•', 'mod', 'Type changed'], U: ['!', 'del', 'Conflicted'] };
  const badge = (code) => {
    const [mark, cls, title] = STATUS[code] || STATUS.M;
    return h('span', { class: `st ${cls}`, title }, mark);
  };

  const fileLabel = (path) => {
    const cut = path.lastIndexOf('/') + 1;
    // The folder gives up room first, so the file name stays readable.
    return h('span', { class: 'path file-path', title: path }, cut ? h('span', { class: 'dir' }, path.slice(0, cut)) : null, h('span', { class: 'base' }, path.slice(cut)));
  };

  function ago(value) {
    if (!value) return 'never';
    const s = Math.max(1, (Date.now() - new Date(value).getTime()) / 1000);
    const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
    const u = units.find(([, n]) => s >= n);
    if (!u) return 'just now';
    const n = Math.floor(s / u[1]);
    return `${n} ${u[0]}${n === 1 ? '' : 's'} ago`;
  }

  const avatar = (name) => {
    const hue = [...String(name)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
    return h('span', { class: 'avatar', style: `background:hsl(${hue} 50% 30%)`, title: name }, String(name).trim().slice(0, 1).toUpperCase() || '?');
  };

  function toast(text, err) {
    const t = h('div', { class: err ? 'toast err' : 'toast', onclick: () => t.remove() }, text);
    // An open dialog covers the rest of the page, so the message goes inside it.
    const open = [...document.querySelectorAll('dialog[open]')].pop();
    let box = document.getElementById('toasts');
    if (open) box = open.querySelector(':scope > .toasts') || open.appendChild(h('div', { class: 'toasts' }));
    box.append(t);
    setTimeout(() => t.remove(), err ? 9000 : 2800);
  }

  function copy(text) {
    const area = h('textarea', { value: text, style: 'position:fixed;opacity:0' });
    // Outside an open dialog nothing can be selected.
    ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    area.remove();
    toast(ok ? 'Copied' : text);
  }

  // One dialog for forms and confirmations. Resolves with the values, or null.
  function ask(title, fields = [], { ok = 'OK', danger, note } = {}) {
    closePop();
    return new Promise((resolve) => {
      const inputs = {};
      const rows = fields.map((f) => {
        if (f.type === 'check') {
          inputs[f.key] = h('input', { type: 'checkbox', checked: !!f.value });
          return h('label', { class: 'check' }, inputs[f.key], f.label);
        }
        if (f.type === 'select') {
          inputs[f.key] = h('select', {}, f.options.map((o) => h('option', { value: o }, o)));
          inputs[f.key].value = f.value ?? f.options[0];
        } else {
          inputs[f.key] = h(f.type === 'area' ? 'textarea' : 'input', { value: f.value || '', placeholder: f.hint || '' });
        }
        if (f.type === 'folder') return h('label', {}, f.label, folderInput(inputs[f.key], f.disk));
        return h('label', {}, f.label, inputs[f.key]);
      });
      const close = (value) => { dlg.close(); resolve(value); };
      const submit = (e) => {
        e.preventDefault();
        close(Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.type === 'checkbox' ? el.checked : el.value.trim()])));
      };
      dlg.replaceChildren(h('form', { onsubmit: submit },
        h('strong', {}, title), note ? h('div', { class: 'muted' }, note) : null, rows,
        h('div', { class: 'tools end' }, btn('Cancel', () => close(null)),
          h('button', { type: 'submit', class: danger ? 'danger solid' : 'primary' }, ok))));
      dlg.oncancel = () => resolve(null);
      dlg.showModal();
    });
  }
  // A path field with a button that opens the folder chooser.
  const folderInput = (input, { browse, mkdir }) => h('div', { class: 'with-button' }, input,
    btn('Choose…', async (e) => {
      e.preventDefault();
      const chosen = await folder(input.value.trim(), { browse, mkdir });
      if (chosen === null) return;
      input.value = chosen;
      input.dispatchEvent(new Event('input'));
    }));

  // Walks the folders on this computer. browse(path, hidden) lists one of them,
  // mkdir(parent, name) makes a new one.
  function folder(start, { browse, mkdir }) {
    return new Promise((resolve) => {
      let at = '';
      let hidden = false;
      const close = (value) => { picker.close(); resolve(value); };
      const where = h('input', { class: 'grow lerd-mono', 'aria-label': 'Folder path', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); load(where.value.trim()); } } });
      const list = h('div', { class: 'folders' });
      const note = h('div', { class: 'small bad' });
      const select = btn('Select this folder', () => close(at), 'primary');
      const fail = (text, ...actions) => note.replaceChildren(h('span', {}, text), ...actions);
      async function create(parent, name) {
        try {
          const made = await mkdir(parent, name);
          adding.hidden = true;
          await load(made.path);
        } catch (e) {
          fail(e.message);
        }
      }
      const named = h('input', { class: 'grow', placeholder: 'New folder name', 'aria-label': 'New folder name', onkeydown: (e) => {
        if (e.key === 'Enter') { e.preventDefault(); create(at, named.value); }
        if (e.key === 'Escape') { e.preventDefault(); adding.hidden = true; }
      } });
      const adding = h('div', { class: 'with-button', hidden: true }, named, btn('Create', () => create(at, named.value), 'primary'), btn('✕', () => { adding.hidden = true; }, '', { title: 'Cancel new folder' }));
      const newFolder = btn('New folder', () => { adding.hidden = false; named.value = ''; named.focus(); });
      async function load(path) {
        note.replaceChildren();
        select.disabled = false;
        let data;
        try {
          data = await browse(path, hidden);
        } catch (e) {
          // A path that is not there yet can be created on the spot.
          const cut = path.replace(/\/+$/, '');
          const parent = cut.slice(0, cut.lastIndexOf('/')) || '/';
          const name = cut.slice(cut.lastIndexOf('/') + 1);
          if (!at) await load('');
          where.value = path;
          select.disabled = true;
          fail(e.message, btn('Create this folder', () => create(parent, name)));
          return;
        }
        at = data.path;
        where.value = at;
        const row = (label, target, git) => h('button', { type: 'button', class: 'folder', onclick: () => load(target) },
          icon(git ? 'repo' : 'folder'), h('span', { class: 'path' }, label), git ? pill('Git', 'ac') : null);
        list.replaceChildren(...[data.parent ? row('.. (up)', data.parent) : null,
          ...data.dirs.map((d) => row(d.name, `${at.replace(/\/$/, '')}/${d.name}`, d.git)),
          data.dirs.length ? null : h('div', { class: 'muted pad' }, 'No folders inside')].filter(Boolean));
        list.scrollTop = 0;
      }
      picker.replaceChildren(h('div', { class: 'working' }, h('strong', {}, 'Choose a folder'),
        h('div', { class: 'with-button' }, where, btn('Home', () => load(''))), list, adding, note,
        h('div', { class: 'tools' }, h('label', { class: 'check small' }, h('input', { type: 'checkbox', onchange: (e) => { hidden = e.target.checked; load(at); } }), 'Show hidden'),
          newFolder, h('span', { class: 'grow' }), btn('Cancel', () => close(null)), select)));
      picker.oncancel = () => resolve(null);
      picker.showModal();
      load(start);
    });
  }

  const sure = async (title, note, ok = 'Confirm') => (await ask(title, [], { note, ok, danger: true })) !== null;

  // A modal that stays up while something slow runs, and keeps the error if it fails.
  function progress(title, detail) {
    closePop();
    const started = Date.now();
    const fill = h('i');
    const bar = h('div', { class: 'progress unknown', role: 'progressbar' }, fill);
    const line = h('div', { class: 'muted small lerd-mono step' }, 'Starting…');
    const time = h('span', { class: 'muted small' }, '0s');
    const timer = setInterval(() => { time.textContent = `${Math.round((Date.now() - started) / 1000)}s`; }, 500);
    dlg.replaceChildren(h('div', { class: 'working' }, h('strong', {}, title),
      detail ? h('div', { class: 'muted small clip', title: detail }, detail) : null, bar, line, h('div', { class: 'tools end' }, time)));
    dlg.oncancel = (e) => e.preventDefault();
    if (!dlg.open) dlg.showModal();
    return {
      update(text) {
        if (!text) return;
        line.textContent = text;
        const percent = text.match(/(\d+)%/);
        if (!percent) return;
        bar.classList.remove('unknown');
        fill.style.width = `${percent[1]}%`;
      },
      // Stays visible long enough to be read, even when the work was instant.
      async done() {
        clearInterval(timer);
        bar.classList.remove('unknown');
        fill.style.width = '100%';
        line.textContent = 'Done';
        await new Promise((r) => setTimeout(r, Math.max(250, 700 - (Date.now() - started))));
        dlg.close();
      },
      fail(message) {
        clearInterval(timer);
        dlg.oncancel = null;
        dlg.replaceChildren(h('div', { class: 'working' }, h('strong', { class: 'bad' }, `${title} failed`),
          h('pre', { class: 'message lerd-mono' }, message),
          h('div', { class: 'tools end' }, btn('Copy', () => copy(message)), btn('Close', () => dlg.close(), 'primary'))));
      },
    };
  }

  // A panel hanging off a toolbar button, or a menu at the pointer. A menu asked
  // for inside a panel opens on top of it.
  let opened = '';
  const layers = [];
  function closeTop() {
    const layer = layers.pop();
    layer?.forEach((el) => el.remove());
    // Back to whatever opened it, unless a redraw has replaced that.
    if (layer?.[1].from?.isConnected) layer[1].from.focus();
    if (!layers.length) opened = '';
  }
  function closePop() {
    while (layers.length) closeTop();
  }
  function show(key, panel, x, y, stack) {
    if (!stack) {
      closePop();
      opened = key;
    }
    panel.from = document.activeElement;
    const shade = h('div', { class: 'shade', onmousedown: closeTop, oncontextmenu: (e) => { e.preventDefault(); closeTop(); } });
    pop.append(shade, panel);
    layers.push([shade, panel]);
    panel.style.left = `${Math.max(4, Math.min(x, window.innerWidth - panel.offsetWidth - 4))}px`;
    panel.style.top = `${Math.max(4, Math.min(y, window.innerHeight - panel.offsetHeight - 4))}px`;
  }
  function dropdown(key, anchor, content) {
    if (opened === key) return closePop();
    const box = anchor.getBoundingClientRect();
    const panel = h('div', { class: 'panel drop' }, content);
    show(key, panel, box.left, box.bottom);
    panel.querySelector('input')?.focus();
  }
  // items: [label, run, danger] rows, '-' for a divider, or null to leave out.
  function menu(event, items) {
    event.preventDefault();
    event.stopPropagation();
    const list = items.filter(Boolean);
    if (!list.length) return;
    const box = event.type === 'click' ? event.currentTarget.getBoundingClientRect() : null;
    const inside = pop.contains(event.currentTarget);
    const panel = h('div', { class: 'panel menu', role: 'menu' }, list.map((item) => (item === '-' ? h('hr')
      : btn(item[0], () => { closePop(); item[1](); }, item[2] ? 'danger' : '', { role: 'menuitem' }))));
    // A second menu replaces the first; the panel below stays.
    if (layers.at(-1)?.[1].classList.contains('menu')) closeTop();
    show('menu', panel, box ? box.left : event.clientX, box ? box.bottom : event.clientY, inside);
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...panel.querySelectorAll('button')];
      all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
    });
    panel.querySelector('button')?.focus();
  }

  // The installed applications, like the system's "Open with" window.
  // Resolves with { id, remember } or null.
  function chooseApp({ apps, current }) {
    closePop();
    return new Promise((resolve) => {
      let picked = current || (apps.find((a) => a.editor) || {}).id || 'lerd';
      let term = '';
      const remember = h('input', { type: 'checkbox', checked: true });
      const box = h('div', { class: 'apps' });
      const done = (value) => { dlg.onclose = null; dlg.close(); resolve(value); };
      const row = (a) => h('button', { type: 'button', class: `app ${a.id === picked ? 'on' : ''}`,
        onclick: () => { picked = a.id; fill(); }, ondblclick: () => done({ id: a.id, remember: remember.checked }) },
      h('span', { class: 'app-mark' }, a.name.slice(0, 1).toUpperCase()), h('span', { class: 'grow clip' }, a.name),
      a.id === current ? pill('default', 'ok') : null);
      function fill() {
        const hit = apps.filter((a) => a.name.toLowerCase().includes(term));
        const group = (title, list) => (list.length ? [h('h3', {}, title), list.map(row)] : []);
        const top = box.scrollTop;
        box.replaceChildren(...[group('Code editors', hit.filter((a) => a.editor)), group('Other applications', hit.filter((a) => !a.editor)),
          group('From Lerd', [{ id: 'lerd', name: 'Lerd’s editor' }].filter((a) => a.name.toLowerCase().includes(term)))].flat(Infinity));
        box.scrollTop = top;
      }
      fill();
      dlg.replaceChildren(h('div', { class: 'modal open-with' },
        h('div', { class: 'modal-head' }, h('strong', {}, 'Open with'), btn('✕', () => done(null), 'ghost', { title: 'Close' })),
        h('div', { class: 'modal-body' },
          h('input', { placeholder: 'Search installed applications', oninput: (e) => { term = e.target.value.toLowerCase(); fill(); } }),
          box, h('label', { class: 'check' }, remember, 'Make it the default')),
        h('div', { class: 'modal-foot' }, btn('Cancel', () => done(null)), btn('Open', () => done({ id: picked, remember: remember.checked }), 'primary'))));
      dlg.onclose = () => resolve(null);
      dlg.showModal();
    });
  }

  return { chooseApp, h, btn, pill, icon, badge, fileLabel, ago, avatar, toast, copy, ask, sure, progress, folder, folderInput, dropdown, menu, closePop, closeTop, isOpen: () => opened !== '' || dlg.open || picker.open };
})();
