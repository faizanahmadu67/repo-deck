'use strict';
// The sidebar, the overview and the panel that shows a project without leaving it.
window.homeView = (app) => {
  const { h, btn, pill, icon, badge, fileLabel, ago, toast, menu, copy } = window.ui;
  const { S, rpc, guard, render } = app;

  const FILTERS = { all: ['repo', 'Overview'], changed: ['code', 'Changes'], push: ['up', 'To push'], pull: ['down', 'To pull'], nogit: ['folder', 'Without Git'] };
  const attention = (p) => p.repo && (p.changes || p.ahead || p.behind || p.operation || p.error);
  const groups = () => {
    const repos = S.list.filter((p) => p.repo);
    return { all: S.list, changed: repos.filter((p) => p.changes), push: repos.filter((p) => p.ahead),
      pull: repos.filter((p) => p.behind), nogit: S.list.filter((p) => !p.repo) };
  };
  const matches = (p) => `${p.name} ${p.branch || ''} ${p.domain || ''}`.toLowerCase().includes(S.find.toLowerCase());

  const tile = (name, small) => {
    const hue = [...String(name)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
    return h('span', { class: `mark ${small ? 'sm' : ''}`, style: `--hue:${hue}` }, String(name).trim().slice(0, 1).toUpperCase() || '?');
  };

  const state = (p) => {
    if (!p.repo) return pill('No Git', 'wn');
    const marks = [p.operation ? pill(`${p.operation} in progress`, 'bad') : null,
      p.changes ? pill(`${p.changes} changed`, 'wn') : null,
      p.ahead ? pill(`↑ ${p.ahead} to push`, 'ac') : null,
      p.behind ? pill(`↓ ${p.behind} to pull`) : null,
      p.error ? pill('cannot be read', 'bad') : null].filter(Boolean);
    return marks.length ? marks : pill('✓ Up to date', 'ok');
  };

  /* ---------- the panel ---------- */

  // What was typed and unticked stays with each project while the page is open.
  const notes = {};
  const note = (id) => (notes[id] ||= { summary: '', description: '', off: new Set() });
  let asked = 0;

  async function load(id) {
    const mine = ++asked;
    await guard(async () => {
      const data = await rpc('open', { project: id });
      const commits = data.repo ? await rpc('history', { project: id }) : [];
      if (mine !== asked || S.peek?.id !== id) return;
      Object.assign(S.peek, { data, commits: commits.slice(0, 30) });
    });
    render();
  }

  function peek(p, focus) {
    S.peek = { at: S.peek?.at || Date.now(), id: p.path, tab: S.peek?.id === p.path ? S.peek.tab : 'changes', data: S.peek?.id === p.path ? S.peek.data : null, commits: S.peek?.id === p.path ? S.peek.commits : [] };
    render();
    return load(p.path).then(() => { if (focus) document.getElementById('p-summary')?.focus(); });
  }

  const sync = async (action, p, done) => {
    await app.slow(action, { project: p.path }, p.name, done);
    await app.reload();
  };

  // The next sensible step for a project, as one button.
  function step(p) {
    const go = (label, run) => btn(label, (e) => { e.stopPropagation(); run(); }, 'primary sm');
    if (p.operation) return go('Resolve', () => app.open(p.path));
    if (p.changes) return go('Commit', () => peek(p, true));
    if (p.behind) return go('Pull', () => sync('pull', p, 'Pulled'));
    if (p.ahead) return go('Push', () => sync('push', p, 'Pushed'));
    return null;
  }

  let opener = '';
  const dismiss = () => {
    const id = S.peek?.id;
    S.peek = null;
    render();
    [...document.querySelectorAll('.item')].find((e) => e.dataset.id === (opener || id))?.focus();
  };

  // While the panel is open it is the only thing the keyboard can reach.
  let focused = '';
  function trap() {
    const open = !!(S.peek && !S.id);
    for (const el of document.querySelectorAll('#app .rail, #app .home-head, #app .split')) el.inert = open;
    if (!open) focused = '';
    else if (focused !== S.peek.id) {
      focused = opener = S.peek.id;
      document.querySelector('.drawer .close')?.focus();
    }
  }

  // Slides in from the right over a shade. Redraws carry the slide on instead of starting it again.
  function drawer(...content) {
    const delay = `animation-delay:-${Date.now() - S.peek.at}ms`;
    return [h('div', { class: 'veil', style: delay, onclick: dismiss }),
      h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Details of ${S.list.find((p) => p.path === S.peek.id)?.name || 'project'}`, style: delay }, content)];
  }

  function panel() {
    const p = S.list.find((x) => x.path === S.peek.id);
    const { data, commits } = S.peek;
    const close = btn('✕', dismiss, 'outline square close', { title: 'Close details', 'aria-label': 'Close details' });
    if (!p) return drawer(close);
    const web = data?.remotes?.find((r) => r.web)?.web;
    const tool = (glyph, title, onclick, extra) => btn(icon(glyph), onclick, 'outline square', { title, ...extra });
    const head = h('div', { class: 'side-head' }, tile(p.name), h('div', { class: 'grow clipbox' }, h('h2', { class: 'clip big' }, p.name),
      h('div', { class: 'muted small clip', title: p.path }, p.domain || p.path)), close);
    const actions = h('div', { class: 'tools' }, btn('Open project', () => app.open(p.path), 'primary lg'),
    tool('code', 'Open in editor (right click to choose another)', () => app.openEditor(p.path), { oncontextmenu: (e) => app.editorMenu(e, p.path) }),
    tool('folder', 'Show in file manager', () => guard(() => rpc('reveal', { project: p.path }))),
    web ? tool('external', 'View on GitHub', () => guard(() => rpc('openWeb', { url: web, project: undefined }))) : null);
    const wrap = (...body) => drawer(head, actions, body);
    if (!data) return wrap(h('div', { class: 'pad muted' }, 'Loading…'));
    if (!data.repo) return wrap(h('div', { class: 'pad muted' }, 'This folder is not using Git yet. Open it to start.'));

    const st = data.status;
    const n = note(p.path);
    const picked = st.files.map((f) => f.path).filter((f) => !n.off.has(f));
    const locked = !!st.operation;
    const ready = () => !locked && picked.length > 0 && !!n.summary.trim();
    const commit = async () => {
      if (!ready()) return;
      button.disabled = true;
      const ok = await guard(() => rpc('commit', { project: p.path, summary: n.summary, description: n.description, coauthors: [], files: picked, lines: {} }), 'Committed');
      if (ok) delete notes[p.path];
      else if (app.needsIdentity()) await app.settings();
      await app.reload();
    };
    const label = `Commit ${picked.length} ${picked.length === 1 ? 'file' : 'files'} to ${st.branch}`;
    const button = btn(h('span', { class: 'clip' }, label), commit, 'primary wide', { disabled: !ready(), title: label });
    const field = (tag, key, placeholder) => h(tag, { id: `p-${key}`, placeholder, value: n[key],
      oninput: (e) => { n[key] = e.target.value; button.disabled = !ready(); },
      onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit(); } });
    const tab = (key, label, count) => btn([label, count ? h('span', { class: 'count' }, count) : null],
      () => { S.peek.tab = key; render(); }, S.peek.tab === key ? 'on' : '', { 'aria-current': S.peek.tab === key ? 'page' : 'false' });
    const changes = () => [
      h('div', { class: 'scroll', id: 'peek-files' }, st.files.length ? h('div', { class: 'list' }, st.files.map((f) => h('div', { class: 'row', onclick: () => app.openAt(p.path, 'changes', { file: f.path }) },
        h('input', { type: 'checkbox', checked: !n.off.has(f.path), disabled: locked, title: 'Include in the commit', 'aria-label': `Include ${f.path}`,
          onclick: (e) => { e.stopPropagation(); e.target.checked ? n.off.delete(f.path) : n.off.add(f.path); render(); } }),
        fileLabel(f.path), badge(f.status)))) : h('div', { class: 'pad muted' }, 'Nothing to commit.')),
      // The commit box stays at the bottom while the files scroll.
      st.files.length && !locked ? h('div', { class: 'quick' }, field('input', 'summary', 'Summary (required)'), field('textarea', 'description', 'Description'), button) : null];
    const history = () => h('div', { class: 'scroll', id: 'peek-log' }, commits.length ? h('div', { class: 'list' }, commits.map((c) => h('div', { class: 'row commit', title: 'Open the full diff',
      onclick: () => app.openAt(p.path, 'history', { commit: { hash: c.hash } }) },
    h('div', { class: 'path' }, h('div', { class: 'clip' }, c.subject), h('div', { class: 'muted small' }, `${c.author} • ${ago(c.date)}`))))) : h('div', { class: 'pad muted' }, 'No commits yet.'));
    return wrap(
      h('div', { class: 'tools' }, pill(st.branch, 'ac'), state(p),
        h('span', { class: 'grow' }), p.behind ? btn([icon('down'), `Pull ${p.behind}`], () => sync('pull', p, 'Pulled'), 'primary lg') : null, p.ahead ? btn([icon('up'), `Push ${p.ahead}`], () => sync('push', p, 'Pushed'), 'primary lg') : null),
      h('nav', {}, tab('changes', 'Changes', st.files.length), tab('history', 'History')),
      S.peek.tab === 'history' ? history() : changes());
  }

  function activity() {
    const recent = S.list.filter((p) => p.last).sort((a, b) => b.last.when - a.last.when).slice(0, 12);
    return h('aside', { class: 'side' }, h('strong', { class: 'big' }, 'Recent activity'),
      h('div', { class: 'scroll', id: 'activity' }, recent.length ? recent.map((p) => h('div', { class: 'row commit', onclick: () => peek(p) }, tile(p.name, true),
        h('div', { class: 'path' }, h('div', { class: 'clip' }, p.last.subject), h('div', { class: 'muted small' }, `${p.name} • ${ago(p.last.when)}`)))) : h('div', { class: 'pad muted' }, 'No commits yet')));
  }

  /* ---------- sidebar and overview ---------- */

  function sidebar() {
    const count = groups();
    const current = S.id || S.peek?.id;
    const filter = ([key, [glyph, label]]) => h('button', { type: 'button', class: `nav ${!S.id && S.only === key ? 'on' : ''}`,
      'aria-current': !S.id && S.only === key ? 'page' : 'false', onclick: () => { S.only = key; if (S.id) app.open(''); else render(); } }, icon(glyph), h('span', { class: 'grow' }, label), key === 'all' ? null : h('span', { class: 'muted small' }, count[key].length));
    const project = (p) => h('button', { type: 'button', class: `nav ${current === p.path ? 'on' : ''}`, title: p.path,
      onclick: () => (S.id ? app.open(p.path) : peek(p)),
      oncontextmenu: (e) => menu(e, [['Open project', () => app.open(p.path)], ['Open in editor', () => app.openEditor(p.path)], ['Show in file manager', () => guard(() => rpc('reveal', { project: p.path }))], ['Copy folder path', () => copy(p.path)],
        p.lerd ? null : ['Remove from list', async () => { await guard(() => rpc('forget', { project: p.path })); if (S.peek?.id === p.path) S.peek = null; app.open(p.path === S.id ? '' : S.id); }, true]]),
    }, tile(p.name, true), h('span', { class: 'grow clip' }, p.name), p.changes ? h('span', { class: 'dot dirty', title: `${p.changes} changed` }) : null);
    return h('div', { class: 'rail', role: 'navigation', 'aria-label': 'Projects' }, Object.entries(FILTERS).map(filter), h('h3', {}, 'Projects'),
      h('div', { class: 'scroll', id: 'rail' }, S.list.map(project)),
      h('div', { class: 'rail-foot' }, btn([icon('person'), 'GitHub accounts'], app.manageAccounts, 'wide outline'), btn([icon('gear'), 'Git identity'], app.settings, 'wide outline')));
  }

  const card = (p, wide) => h('div', { class: `item ${S.peek?.id === p.path ? 'on' : ''}`, 'data-id': p.path, onclick: () => peek(p), ondblclick: () => app.open(p.path) },
    tile(p.name), h('div', { class: 'grow clipbox' }, h('div', { class: 'title' }, h('strong', { class: 'clip' }, p.name), p.branch ? h('span', { class: 'muted small lerd-mono clip' }, p.branch) : null),
      h('div', { class: 'muted small clip' }, p.last ? `${p.last.subject} · ${ago(p.last.when)}` : p.error || p.domain || p.path)),
    wide ? h('div', { class: 'tools end' }, state(p), step(p)) : p.repo ? pill('✓', 'ok') : pill('No Git', 'wn'));

  function overview(notice) {
    const all = S.list.filter(matches);
    const shown = groups()[S.only].filter(matches);
    const need = shown.filter(attention);
    const clean = shown.filter((p) => p.repo && !attention(p));
    const plain = shown.filter((p) => !p.repo);
    const waiting = S.list.filter(attention).length;
    const repos = S.list.filter((p) => p.repo);
    const hour = new Date().getHours();
    const section = (title, list, wide) => (list.length ? [h('h3', {}, title), h('div', { class: wide ? 'items' : 'tiles' }, list.map((p) => card(p, wide)))] : null);
    const find = h('input', { id: 'find', class: 'find', placeholder: 'Search projects', value: S.find,
      oninput: (e) => { S.find = e.target.value; render(); },
      onkeydown: (e) => { if (e.key === 'Enter' && all[0]) peek(all[0]); } });
    const head = h('div', { class: 'home-head' }, h('div', { class: 'grow clipbox' }, h('h1', { class: 'big' }, hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'),
      h('div', { class: 'muted small' }, !S.list.length ? 'Add a project to get started' : waiting ? `${waiting} ${waiting === 1 ? 'project needs' : 'projects need'} your attention` : 'Everything is up to date')),
    S.list.length ? find : null, btn('Clone', app.clone, 'outline'), btn('Add folder', app.add, 'outline'), btn([icon('person'), 'Accounts'], app.manageAccounts, 'outline narrow-only'),
    !repos.length ? null : btn('Fetch all', () => app.bulk('fetch', repos.filter((p) => p.remote), 'Fetched'), 'outline'),
    !repos.length ? null : btn('Pull clean', () => app.bulk('pull', repos.filter((p) => p.behind && !p.changes), 'Pulled'), 'primary', { title: 'Pulls projects that are behind and have no local changes' }),
    btn(icon('sync'), app.reload, 'outline square', { title: 'Refresh' }));
    const body = !S.list.length ? h('div', { class: 'empty' }, h('strong', {}, 'No projects yet'), h('span', { class: 'muted' }, 'Link a site in Lerd, or add a folder here.'), btn('Add folder', app.add, 'primary'))
      : [h('div', { class: 'chips' }, Object.entries(FILTERS).map(([k, [, label]]) => btn(`${k === 'all' ? 'All' : label} ${groups()[k].length}`, () => { S.only = k; render(); }, `chip ${S.only === k ? 'on' : ''}`, { 'aria-pressed': String(S.only === k) }))),
        section('Needs attention', need, true), section('Up to date', clean, false), section('Without Git', plain, false),
        shown.length ? null : h('div', { class: 'pad muted' }, 'No projects match')];
    return [head, h('div', { class: 'split' }, h('div', { class: 'scroll home', id: 'home' }, notice, body), activity()), S.peek ? panel() : null];
  }

  // Keeps the panel honest after anything changes.
  const refresh = () => (S.peek && !S.id ? load(S.peek.id) : null);

  return { sidebar, overview, refresh, dismiss, trap };
};
