'use strict';
(() => {
  const app = document.getElementById('app');
  const dlg = document.getElementById('dlg');
  const siteMode = document.body.dataset.mode === 'site';
  const S = { list: [], id: '', data: null, tab: 'changes', filter: '', only: 'all', file: '', diff: null,
    off: new Set(), hunks: {}, commits: [], commit: null, search: '', branches: null, compare: null, github: null,
    draft: { summary: '', description: '', coauthors: '', amend: false } };

  // Everything on screen is built as DOM nodes, so names from git are never parsed as HTML.
  // Inline so it takes the theme's accent; the sandboxed frame will not load it as a CSS mask.
  function logo() {
    const svg = (tag, attrs, ...kids) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.append(...kids);
      return el;
    };
    return svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      svg('path', { d: 'M7.5 2.8h9' }),
      svg('rect', { x: '3.5', y: '6.2', width: '17', height: '15', rx: '3.5' }),
      svg('path', { d: 'M9 12.6v2.8M15 12.6c0 2.4-6 .6-6 2.8' }),
      ...[[9, 11], [9, 17], [15, 11]].map(([cx, cy]) => svg('circle', { cx, cy, r: '1.5' })));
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
    return el;
  }
  const btn = (label, onclick, cls, extra) => h('button', { type: 'button', class: cls, onclick, ...extra }, label);
  const pill = (text, cls = '') => h('span', { class: `pill ${cls}` }, text);

  function toast(text, err) {
    const t = h('div', { class: err ? 'toast err' : 'toast' }, text);
    document.getElementById('toasts').append(t);
    setTimeout(() => t.remove(), err ? 9000 : 2800);
  }

  async function rpc(action, args = {}) {
    let res = await lerd.api('rpc', { method: 'POST', body: { action, project: S.id || undefined, ...args } });
    if (typeof res === 'string') res = JSON.parse(res);
    if (res.error) throw new Error(res.error);
    return res.data;
  }

  let busy = 0;
  async function guard(fn, done) {
    document.body.classList.toggle('busy', ++busy > 0);
    try {
      await fn();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(e.message, true);
      return false;
    } finally {
      document.body.classList.toggle('busy', --busy > 0);
    }
  }
  // Run an action, then reload the project even if git stopped half way (conflicts).
  async function act(action, args, done) {
    const ok = await guard(() => rpc(action, args), done);
    await reload();
    return ok;
  }

  // One dialog for forms and confirmations. Resolves with the values, or null.
  function ask(title, fields = [], { ok = 'OK', danger, note } = {}) {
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
        return h('label', {}, f.label, inputs[f.key]);
      });
      const close = (value) => { dlg.close(); resolve(value); };
      const submit = (e) => {
        e.preventDefault();
        close(Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.type === 'checkbox' ? el.checked : el.value.trim()])));
      };
      dlg.replaceChildren(h('form', { onsubmit: submit },
        h('strong', {}, title), note ? h('div', { class: 'muted' }, note) : null, rows,
        h('div', { class: 'tools' }, h('span', { class: 'grow' }), btn('Cancel', () => close(null)),
          h('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, ok))));
      dlg.oncancel = () => resolve(null);
      dlg.showModal();
    });
  }
  const sure = async (title, note, ok = 'Confirm') => (await ask(title, [], { note, ok, danger: true })) !== null;

  function ago(value) {
    if (!value) return 'never';
    const s = Math.max(1, (Date.now() - new Date(value).getTime()) / 1000);
    const units = [['y', 31536000], ['mo', 2592000], ['d', 86400], ['h', 3600], ['m', 60]];
    const u = units.find(([, n]) => s >= n);
    return u ? `${Math.floor(s / u[1])}${u[0]} ago` : 'just now';
  }

  // Git's header lines are replaced by a file bar; each line gets its old and new number.
  function diffView(text, hunkBoxes) {
    if (!text) return h('div', { class: 'empty muted' }, 'No text changes to show');
    let hunk = -1;
    let inHunk = false;
    let oldNo = 0;
    let newNo = 0;
    const rows = [];
    const row = (cls, left, right, ...body) => h('div', { class: `ln ${cls}` },
      h('span', { class: 'no' }, left), h('span', { class: 'no' }, right), h('span', { class: 'code' }, ...body));
    for (const line of text.replace(/\n$/, '').split('\n')) {
      if (line.startsWith('diff --git')) {
        inHunk = false;
        const name = line.match(/ b\/(.*)$/)?.[1] || line.slice(11);
        rows.push(h('div', { class: 'file' }, name));
      } else if (line.startsWith('@@')) {
        const m = line.match(/-(\d+)(?:,\d+)? \+(\d+)/);
        if (m) { oldNo = Number(m[1]); newNo = Number(m[2]); }
        inHunk = true;
        hunk++;
        rows.push(h('div', { class: 'hunk' }, hunkBoxes ? hunkBoxes(hunk) : null, line));
      } else if (!inHunk) {
        if (/^(new file|deleted file|rename |Binary )/.test(line)) rows.push(h('div', { class: 'meta' }, line.replace(/ mode \d+$/, '')));
      } else if (line[0] === '+') rows.push(row('add', '', newNo++, line));
      else if (line[0] === '-') rows.push(row('del', oldNo++, '', line));
      else if (line[0] === '\\') rows.push(row('meta', '', '', line));
      else rows.push(row('', oldNo++, newNo++, line || ' '));
    }
    return h('div', { class: 'diff lerd-mono' }, rows);
  }

  /* ---------- data ---------- */

  async function loadList() {
    S.list = await rpc('projects', { project: undefined });
  }
  async function reload() {
    await guard(async () => {
      await loadList();
      if (S.id) {
        S.data = await rpc('open');
        S.commit = null; S.github = null; S.compare = null; S.branches = null;
        if (S.data.repo) await loadTab();
      }
    });
    render();
  }
  async function loadTab() {
    if (S.tab === 'changes') {
      const files = S.data.status.files;
      if (!files.some((f) => f.path === S.file)) S.file = files[0]?.path || '';
      // A partial selection only survives while the file's diff is unchanged.
      for (const [file, pick] of Object.entries(S.hunks)) {
        if (!files.some((f) => f.path === file) || (await rpc('diff', { file })).text !== pick.text) delete S.hunks[file];
      }
      S.diff = S.file ? await rpc('diff', { file: S.file }) : null;
    } else if (S.tab === 'history') S.commits = await rpc('history', { search: S.search });
    else if (S.tab === 'branches') S.branches = await rpc('branches');
    else if (S.tab === 'github') S.github = await rpc('github');
  }
  async function open(id) {
    Object.assign(S, { id, data: null, file: '', diff: null, off: new Set(), hunks: {}, commit: null,
      draft: { summary: '', description: '', coauthors: '', amend: false } });
    if (!id) S.tab = 'changes';
    await reload();
  }
  async function setTab(tab) {
    S.tab = tab; S.commit = null; S.github = null;
    render();
    await guard(loadTab);
    render();
  }

  /* ---------- actions ---------- */

  async function addProject() {
    const v = await ask('Add a local folder', [{ key: 'path', label: 'Full path', hint: '/home/you/code/project' }], { ok: 'Add' });
    if (!v) return;
    let id;
    if (await guard(async () => { id = (await rpc('add', { path: v.path, project: undefined })).id; })) open(id);
  }
  async function cloneProject() {
    const v = await ask('Clone a repository', [
      { key: 'url', label: 'Repository URL', hint: 'https://github.com/owner/repo.git' },
      { key: 'parent', label: 'Into folder (full path)', hint: '/home/you/code' },
      { key: 'name', label: 'Folder name (optional)' },
    ], { ok: 'Clone', note: 'Link the folder with Lerd afterwards to serve it as a site.' });
    if (!v) return;
    let id;
    if (await guard(async () => { id = (await rpc('clone', { ...v, project: undefined })).id; }, 'Cloned')) open(id);
  }
  async function settings() {
    let cur;
    if (!await guard(async () => { cur = await rpc('settings', { project: undefined }); })) return;
    const gh = !cur.ghInstalled ? 'GitHub CLI (gh) is not installed, so GitHub features are off.'
      : cur.github ? `Signed in to GitHub as ${cur.github}.` : 'Run "gh auth login" in a terminal to sign in to GitHub.';
    const v = await ask('Git identity', [
      { key: 'name', label: 'Name', value: cur.name }, { key: 'email', label: 'Email', value: cur.email },
      ...(S.id ? [{ key: 'local', label: 'Only for this project', type: 'check' }] : []),
    ], { ok: 'Save', note: gh });
    if (v) guard(() => rpc('saveIdentity', { name: v.name, email: v.email, project: v.local ? S.id : undefined }), 'Saved');
  }
  async function publish() {
    const v = await ask('Publish to GitHub', [
      { key: 'name', label: 'Repository name', value: S.data.project.name },
      { key: 'description', label: 'Description' },
      { key: 'private', label: 'Keep this repository private', type: 'check', value: true },
    ], { ok: 'Publish', note: 'Creates the repository with the GitHub CLI and pushes this branch.' });
    if (v) act('publish', v, 'Published to GitHub');
  }
  async function addRemote() {
    const v = await ask('Connect a remote', [{ key: 'url', label: 'Remote URL', value: S.data.remotes[0]?.url, hint: 'git@github.com:owner/repo.git' }], { ok: 'Save' });
    if (v) act('addRemote', { url: v.url }, 'Remote saved');
  }
  async function newBranch(from) {
    const v = await ask('New branch', [{ key: 'name', label: 'Name', hint: 'feature/login' }], { ok: 'Create' });
    if (v) act('createBranch', { name: v.name, from }, `On ${v.name}`);
  }
  async function switchTo(b) {
    let stash = false;
    if (S.data.status.files.length) {
      const v = await ask(`Switch to ${b.name}`, [{ key: 'stash', label: 'Stash my changes first', type: 'check', value: true }],
        { ok: 'Switch', note: 'Unticked, your changes come with you to the other branch.' });
      if (!v) return;
      stash = v.stash;
    }
    act('switch', { name: b.name, remote: b.remote, stash }, 'Switched');
  }
  async function doCommit() {
    const d = S.draft;
    const files = S.data.status.files.map((f) => f.path).filter((f) => !S.off.has(f));
    const hunks = Object.fromEntries(Object.entries(S.hunks).map(([f, p]) => [f, { pick: [...p.set], text: p.text }]));
    const ok = await guard(() => rpc('commit', { ...d, coauthors: d.coauthors.split('\n'), files, hunks }), 'Committed');
    if (ok) { S.draft = { summary: '', description: '', coauthors: '', amend: false }; S.off.clear(); }
    await reload();
  }
  async function undo() {
    let res;
    if (await guard(async () => { res = await rpc('undo'); }, 'Last commit undone, changes kept')) {
      const [summary, ...rest] = res.message.split('\n');
      Object.assign(S.draft, { summary, description: rest.join('\n').trim() });
    }
    await reload();
  }

  /* ---------- views ---------- */

  function sidebar() {
    const q = S.filter.toLowerCase();
    const items = S.list.filter((p) => p.name.toLowerCase().includes(q)).map((p) => h('div',
      { class: `item ${p.path === S.id ? 'on' : ''}`, title: p.path, onclick: () => open(p.path) },
      h('span', { class: `dot ${!p.repo ? 'none' : p.error || p.operation ? 'bad' : p.changes ? 'dirty' : ''}` }),
      h('span', { class: 'name' }, p.name),
      p.changes ? pill(p.changes, 'wn') : null, p.ahead ? pill(`↑${p.ahead}`, 'ac') : null, p.behind ? pill(`↓${p.behind}`, 'ac') : null));
    return h('aside', {},
      h('div', { class: 'brand', style: 'cursor:pointer', onclick: () => open('') }, logo(), h('span', {}, 'RepoDeck')),
      h('input', { placeholder: 'Search projects', value: S.filter, id: 'filter',
        oninput: (e) => { S.filter = e.target.value; render(); } }),
      h('div', { class: 'scroll' }, items),
      h('div', { class: 'foot' }, btn('Add', addProject), btn('Clone', cloneProject), btn('Settings', settings)));
  }

  function overview() {
    const repos = S.list.filter((p) => p.repo);
    const groups = { all: S.list, changed: repos.filter((p) => p.changes), push: repos.filter((p) => p.ahead),
      pull: repos.filter((p) => p.behind), nogit: S.list.filter((p) => !p.repo) };
    const names = { all: 'All', changed: 'With changes', push: 'To push', pull: 'To pull', nogit: 'Without Git' };
    const bulk = async (action, list, label) => {
      let failed = [];
      await guard(async () => {
        for (const p of list) await rpc(action, { project: p.path }).catch((e) => failed.push(`${p.name}: ${e.message}`));
      });
      toast(failed.length ? failed.join('\n') : list.length ? `${label}: ${list.length} ${list.length === 1 ? 'project' : 'projects'}` : 'Nothing to do', failed.length > 0);
      reload();
    };
    return h('main', {},
      h('header', {}, h('h1', {}, 'All projects'), h('span', { class: 'grow' }),
        btn('Refresh', reload),
        btn('Fetch all', () => bulk('fetch', repos.filter((p) => p.remote), 'Fetched')),
        btn('Pull clean', () => bulk('pull', repos.filter((p) => p.behind && !p.changes), 'Pulled'), 'primary',
          { title: 'Pulls projects that are behind and have no local changes' })),
      h('div', { class: 'right pad' },
        h('div', { class: 'stats' }, Object.entries(names).map(([k, v]) =>
          btn(`${v} · ${groups[k].length}`, () => { S.only = k; render(); }, S.only === k ? 'primary' : ''))),
        S.list.length ? h('div', { class: 'cards' }, groups[S.only].map((p) => h('div', { class: 'card', onclick: () => open(p.path) },
          h('div', { class: 'tools' }, h('strong', {}, p.name), h('span', { class: 'grow' }), p.lerd ? null : pill('local')),
          h('div', { class: 'muted small' }, p.domain || p.path),
          h('div', { class: 'tools' }, !p.repo ? pill('No Git', 'wn') : [pill(p.branch, 'ac'),
            p.changes ? pill(`${p.changes} changed`, 'wn') : pill('clean', 'ok'),
            p.ahead ? pill(`↑${p.ahead}`) : null, p.behind ? pill(`↓${p.behind}`) : null,
            p.remote ? null : pill('no remote'), p.operation ? pill(`${p.operation} in progress`, 'bad') : null]),
          h('div', { class: 'muted small' }, p.last ? `${p.last.subject} · ${ago(p.last.when)}` : p.error || ''))))
        : h('div', { class: 'empty' }, h('strong', {}, 'No projects yet'), h('span', { class: 'muted' }, 'Link a site in Lerd, or add a folder here.'), btn('Add folder', addProject, 'primary'))));
  }

  function changesView() {
    const st = S.data.status;
    const picked = st.files.filter((f) => !S.off.has(f.path)).length;
    const select = async (file) => {
      S.file = file; S.diff = null; render();
      await guard(async () => { S.diff = await rpc('diff', { file }); });
      render();
    };
    const rows = st.files.map((f) => h('div', { class: `row ${f.path === S.file ? 'on' : ''}`, title: f.path, onclick: () => select(f.path) },
      h('input', { type: 'checkbox', checked: !S.off.has(f.path), disabled: !!st.operation,
        onclick: (e) => { e.stopPropagation(); e.target.checked ? S.off.delete(f.path) : S.off.add(f.path); delete S.hunks[f.path]; render(); } }),
      h('span', { class: 'path' }, f.path.split('/').pop(),
        h('span', { class: 'dir' }, f.path.split('/').slice(0, -1).join('/'))),
      h('span', { class: `st lerd-mono ${f.status === '?' ? 'q' : f.status}` }, f.status === '?' ? 'N' : f.status)));
    const d = S.draft;
    const field = (tag, key, placeholder) => h(tag, { placeholder, value: d[key], id: `c-${key}`, oninput: (e) => { d[key] = e.target.value; } });
    const current = st.files.find((f) => f.path === S.file);
    const tools = current ? h('div', { class: 'tools pad' }, h('strong', {}, current.path), h('span', { class: 'grow' }),
      current.status === 'U' ? [
        btn('Use ours', () => act('resolveFile', { file: S.file, side: 'ours' })),
        btn('Use theirs', () => act('resolveFile', { file: S.file, side: 'theirs' })),
        btn('Mark resolved', () => act('resolveFile', { file: S.file }))] : [
        current.status === '?' ? btn('Ignore', () => act('ignore', { file: S.file }, 'Added to .gitignore')) : null,
        btn('Discard', async () => { if (await sure(`Discard changes to ${S.file}?`, 'This cannot be undone.', 'Discard')) act('discard', { files: [S.file] }); }, 'danger')]) : null;
    const boxes = S.diff?.hunks && !st.operation && !S.off.has(S.file) ? (i) => {
      const total = S.diff.text.split('\n').filter((l) => l.startsWith('@@')).length;
      const set = S.hunks[S.file]?.set;
      return h('input', { type: 'checkbox', title: 'Include this part in the commit', checked: !set || set.has(i), style: 'margin-right:8px',
        onchange: (e) => {
          const next = S.hunks[S.file]?.set || new Set([...Array(total).keys()]);
          e.target.checked ? next.add(i) : next.delete(i);
          S.hunks[S.file] = { set: next, text: S.diff.text };
        } });
    } : null;
    return h('div', { class: 'split' },
      h('div', { class: 'left' },
        h('div', { class: 'row' }, h('input', { type: 'checkbox', checked: picked === st.files.length && picked > 0,
          onclick: (e) => { S.off = new Set(e.target.checked ? [] : st.files.map((f) => f.path)); S.hunks = {}; render(); } }),
          h('span', { class: 'path muted' }, `${st.files.length} changed ${st.files.length === 1 ? 'file' : 'files'}`),
          st.files.length ? btn('Stash all', () => act('stash', {}, 'Changes stashed')) : null),
        h('div', { class: 'scroll' }, rows,
          S.data.stashes.length ? [h('h3', { class: 'pad' }, 'Stashes'), S.data.stashes.map((s) => h('div', { class: 'row', onclick: async () => {
            await guard(async () => { S.diff = { text: (await rpc('stashShow', { ref: s.ref })).text }; S.file = ''; });
            render();
          } }, h('span', { class: 'path' }, s.subject),
            btn('Restore', (e) => { e.stopPropagation(); act('stashPop', { ref: s.ref }, 'Restored'); }),
            btn('Drop', async (e) => { e.stopPropagation(); if (await sure('Drop this stash?', s.subject, 'Drop')) act('stashDrop', { ref: s.ref }); }, 'danger')))] : null),
        h('div', { class: 'box' },
          field('input', 'summary', 'Summary (required)'),
          field('textarea', 'description', 'Description'),
          h('details', {}, h('summary', { class: 'muted small' }, 'Co-authors'), field('textarea', 'coauthors', 'Name <email>, one per line')),
          h('label', { class: 'small check' }, h('input', { type: 'checkbox', checked: d.amend, onchange: (e) => { d.amend = e.target.checked; render(); } }), 'Amend last commit'),
          btn(d.amend ? 'Amend commit' : `Commit to ${st.branch}`, doCommit, 'primary', { id: 'commit', disabled: !picked && !d.amend && !st.operation }),
          !st.unborn && (st.ahead || !st.upstream) ? btn('Undo last commit', undo) : null)),
      h('div', { class: 'right' }, tools,
        st.files.length || S.diff ? (S.diff ? diffView(S.diff.text, boxes) : null)
          : h('div', { class: 'empty' }, h('strong', {}, 'Working tree is clean'), h('span', { class: 'muted' }, st.ahead ? `${st.ahead} ${st.ahead === 1 ? 'commit' : 'commits'} waiting to be pushed` : 'Nothing to commit'),
            btn('Open in editor', () => guard(() => rpc('openEditor')))),
        S.diff?.truncated ? h('div', { class: 'pad muted' }, 'Diff is too large and was cut.') : null));
  }

  function historyView() {
    const pick = async (c) => {
      await guard(async () => { S.commit = { ...c, ...await rpc('show', { hash: c.hash }) }; });
      render();
    };
    const c = S.commit;
    const run = async (action, title, note, args = {}) => { if (await sure(title, note)) act(action, { hash: c.hash, ...args }, 'Done'); };
    return h('div', { class: 'split' },
      h('div', { class: 'left' },
        h('div', { class: 'box' }, h('input', { id: 'search', placeholder: 'Search commit messages, then Enter', value: S.search,
          onkeydown: (e) => { if (e.key === 'Enter') { S.search = e.target.value; setTab('history'); } } })),
        h('div', { class: 'scroll' }, S.commits.map((x) => h('div', { class: `row ${c?.hash === x.hash ? 'on' : ''}`, onclick: () => pick(x) },
          h('div', { class: 'path' }, h('div', { class: 'path' }, x.subject),
            h('div', { class: 'muted small' }, `${x.author} · ${ago(x.date)} · ${x.short}`)),
          x.refs.filter((r) => r.startsWith('tag: ')).map((r) => pill(r.slice(5), 'ac')))),
          S.commits.length && S.commits.length % 100 === 0 ? btn('Load more', async () => {
            await guard(async () => { S.commits = S.commits.concat(await rpc('history', { search: S.search, skip: S.commits.length })); });
            render();
          }) : null)),
      h('div', { class: 'right' }, c ? [
        h('div', { class: 'pad' }, h('strong', { style: 'white-space:pre-wrap' }, c.body),
          h('div', { class: 'muted small' }, `${c.author} <${c.email}> · ${new Date(c.date).toLocaleString()} · ${c.hash}`),
          h('div', { class: 'tools', style: 'margin-top:9px' },
            btn('Branch from here', () => newBranch(c.hash)),
            btn('Tag', async () => { const v = await ask('New tag', [{ key: 'name', label: 'Tag name', hint: 'v1.0.0' }]); if (v) act('tag', { name: v.name, hash: c.hash }, 'Tagged'); }),
            btn('Cherry-pick', () => run('cherryPick', 'Cherry-pick this commit?', `It is copied onto ${S.data.status.branch}.`)),
            btn('Revert', () => run('revert', 'Revert this commit?', 'A new commit undoes it.')),
            btn('Check out', () => run('checkoutCommit', 'Check out this commit?', 'HEAD becomes detached.')),
            btn('Reset to here', async () => {
              const v = await ask('Reset branch to this commit', [{ key: 'hard', label: 'Also throw away file changes (cannot be undone)', type: 'check' }],
                { ok: 'Reset', danger: true, note: 'Later commits leave the branch.' });
              if (v) act('reset', { hash: c.hash, hard: v.hard }, 'Reset');
            }, 'danger'))),
        diffView(c.text)] : h('div', { class: 'empty muted' }, S.commits.length ? 'Select a commit' : 'No commits yet')));
  }

  function branchesView() {
    const b = S.branches;
    if (!b) return h('div', { class: 'empty muted' }, 'Loading…');
    const current = S.data.status.branch;
    const merge = async (name) => {
      const v = await ask(`Bring ${name} into ${current}`, [{ key: 'mode', label: 'How', type: 'select', options: ['merge', 'squash', 'rebase'] }], { ok: 'Start' });
      if (v) act('merge', { name, mode: v.mode }, 'Done');
    };
    const row = (x) => h('div', { class: 'row' }, h('span', { class: 'path' }, x.name, ' ', x.current ? pill('current', 'ok') : null),
      h('span', { class: 'muted small' }, ago(x.date)),
      x.current ? btn('Rename', async () => { const v = await ask('Rename branch', [{ key: 'to', label: 'New name', value: x.name }]); if (v) act('renameBranch', { name: x.name, to: v.to }); }) : [
        btn('Switch', () => switchTo(x)),
        btn('Compare', async () => { await guard(async () => { S.compare = { name: x.name, ...await rpc('compare', { name: x.name }) }; }); render(); }),
        btn('Merge', () => merge(x.name)),
        btn('Delete', async () => {
          if (x.remote) { if (await sure(`Delete ${x.name} on the remote?`, 'Everyone using the remote loses this branch.', 'Delete')) act('deleteRemoteBranch', { name: x.name }, 'Deleted'); return; }
          const v = await ask(`Delete ${x.name}?`, [{ key: 'force', label: 'Delete even if it is not merged', type: 'check' }], { ok: 'Delete', danger: true });
          if (v) act('deleteBranch', { name: x.name, force: v.force }, 'Deleted');
        }, 'danger')]);
    const cmp = S.compare;
    return h('div', { class: 'right pad' },
      h('div', { class: 'tools' }, btn('New branch', () => newBranch(), 'primary')),
      cmp ? [h('h3', {}, `Compared with ${cmp.name}: ${cmp.ahead.length} ahead, ${cmp.behind.length} behind`),
        [...cmp.ahead.map((c) => ['↑', c]), ...cmp.behind.map((c) => ['↓', c])].map(([a, c]) => h('div', { class: 'row' }, pill(a, 'ac'), h('span', { class: 'path' }, c.subject), h('span', { class: 'muted small' }, c.short)))] : null,
      h('h3', {}, 'Local'), b.list.filter((x) => !x.remote).map(row),
      h('h3', {}, 'Remote'), b.list.filter((x) => x.remote).map(row),
      h('h3', {}, 'Tags'), b.tags.length ? b.tags.map((t) => h('div', { class: 'row' }, h('span', { class: 'path' }, t),
        btn('Delete', async () => { if (await sure(`Delete tag ${t}?`, 'The local tag is removed.', 'Delete')) act('deleteTag', { name: t }); }, 'danger'))) : h('div', { class: 'muted' }, 'No tags'));
  }

  function githubView() {
    const g = S.github;
    if (!g) return h('div', { class: 'empty muted' }, h('span', {}, 'GitHub data comes from the gh CLI.'), btn('Retry', () => setTab('github')));
    const link = (url) => btn('Open', () => guard(() => rpc('openWeb', { url })));
    const state = (checks) => {
      if (!checks?.length) return null;
      const bad = checks.some((c) => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT'].includes(c.conclusion || c.state));
      const wait = checks.some((c) => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING');
      return bad ? pill('checks failing', 'bad') : wait ? pill('checks running', 'wn') : pill('checks passed', 'ok');
    };
    const create = async () => {
      const v = await ask('New pull request', [{ key: 'title', label: 'Title' }, { key: 'body', label: 'Description', type: 'area' },
        { key: 'base', label: 'Into branch (empty for default)' }, { key: 'draft', label: 'Draft', type: 'check' }], { ok: 'Create', note: 'The current branch is pushed first.' });
      if (v) act('createPull', v, 'Pull request created');
    };
    const row = (title, sub, ...rest) => h('div', { class: 'row' }, h('div', { class: 'path' }, h('div', { class: 'path' }, title), h('div', { class: 'muted small' }, sub)), rest);
    return h('div', { class: 'right pad' }, h('div', { class: 'tools' }, btn('New pull request', create, 'primary')),
      h('h3', {}, 'Pull requests'), g.pulls.length ? g.pulls.map((p) => row(`#${p.number} ${p.title}`, `${p.author?.login} · ${p.headRefName}`,
        p.isDraft ? pill('draft') : null, state(p.statusCheckRollup), btn('Check out', () => act('checkoutPull', { number: p.number }, 'Checked out')), link(p.url))) : h('div', { class: 'muted' }, 'No open pull requests'),
      h('h3', {}, 'Issues'), g.issues.length ? g.issues.map((i) => row(`#${i.number} ${i.title}`, i.author?.login, link(i.url))) : h('div', { class: 'muted' }, 'No open issues'),
      h('h3', {}, 'Actions'), g.runs.length ? g.runs.map((r) => row(r.displayTitle, `${r.workflowName} · ${r.headBranch}`,
        pill(r.conclusion || r.status, r.conclusion === 'success' ? 'ok' : r.conclusion === 'failure' ? 'bad' : 'wn'), link(r.url))) : h('div', { class: 'muted' }, 'No workflow runs'));
  }

  function projectView() {
    const d = S.data;
    if (!d) return h('main', {}, h('div', { class: 'empty muted' }, 'Loading…'));
    if (!d.repo) {
      return h('main', {}, h('div', { class: 'empty' }, h('strong', {}, `${d.project.name} is not using Git yet`),
        h('span', { class: 'muted' }, d.project.path),
        btn('Initialize Git', () => act('init', {}, 'Repository created'), 'primary'),
        d.project.lerd ? null : btn('Remove from list', async () => { await guard(() => rpc('forget')); open(''); })));
    }
    const st = d.status;
    const web = d.remotes.find((r) => r.web)?.web;
    let sync;
    if (!d.remotes.length) sync = [btn('Connect remote', addRemote), btn('Publish to GitHub', publish, 'primary')];
    else {
      sync = [h('span', { class: 'muted small' }, st.lastFetch ? `Fetched ${ago(st.lastFetch)}` : 'Not fetched yet'), btn('Fetch', () => act('fetch', {}, 'Fetched'), '', { id: 'fetch' }),
        st.behind ? btn(`Pull ↓${st.behind}`, () => act('pull', {}, 'Pulled'), 'primary') : null,
        st.ahead || !st.upstream ? btn(st.upstream ? `Push ↑${st.ahead}` : 'Publish branch', () => act('push', {}, 'Pushed'), 'primary', { disabled: st.unborn }) : null,
        st.ahead && st.behind ? btn('Force push', async () => { if (await sure('Force push?', 'Replaces the remote branch. Uses --force-with-lease.', 'Force push')) act('push', { force: true }, 'Pushed'); }, 'danger') : null];
    }
    const tabs = [['changes', `Changes${st.files.length ? ` (${st.files.length})` : ''}`], ['history', 'History'], ['branches', 'Branches'], ['github', 'GitHub']];
    const views = { changes: changesView, history: historyView, branches: branchesView, github: githubView };
    return h('main', {},
      h('header', {}, h('h1', {}, d.project.name),
        btn(`⎇ ${st.branch}`, () => setTab('branches'), '', { title: 'Branches' }),
        h('span', { class: 'grow' }), sync,
        btn('Editor', () => guard(() => rpc('openEditor'))),
        web ? btn('View on GitHub', () => guard(() => rpc('openWeb', { url: web }))) : null,
        d.remotes.length ? btn('Remote', addRemote) : null,
        btn('Refresh', reload)),
      st.operation ? h('div', { class: 'banner' }, h('strong', {}, `${st.operation} in progress`),
        h('span', {}, st.files.some((f) => f.status === 'U') ? 'Resolve the conflicts, then continue.' : 'Ready to continue.'),
        h('span', { class: 'grow' }), btn('Continue', () => act('continue', {}, 'Done'), 'primary'), btn('Abort', () => act('abort', {}, 'Aborted'), 'danger')) : null,
      h('nav', {}, tabs.map(([k, label]) => btn(label, () => setTab(k), S.tab === k ? 'on' : '', { id: `tab-${k}` }))),
      views[S.tab]());
  }

  function render() {
    const active = document.activeElement;
    const id = active?.id;
    const caret = active && 'selectionStart' in active ? active.selectionStart : null;
    const scrolls = [...app.querySelectorAll('.scroll, .right')].map((e) => e.scrollTop);
    app.replaceChildren(...[siteMode ? null : sidebar(), S.id ? projectView() : overview()].filter(Boolean));
    app.querySelectorAll('.scroll, .right').forEach((e, i) => { e.scrollTop = scrolls[i] || 0; });
    if (id) {
      const el = document.getElementById(id);
      el?.focus();
      if (el && caret !== null) el.setSelectionRange?.(caret, caret);
    }
  }

  async function start() {
    render();
    if (siteMode) {
      await guard(async () => {
        await loadList();
        const site = lerd.context.site;
        const { domain } = lerd.context;
        const found = S.list.find((p) => domain && p.domain === domain) || S.list.find((p) => p.name === site);
        if (!found) throw new Error(`Project "${site}" was not found`);
        S.id = found.path;
      });
    }
    await reload();
  }
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && S.tab === 'changes' && S.id && !dlg.open) document.getElementById('commit')?.click();
  });
  window.addEventListener('focus', () => { if (!dlg.open && !busy) reload(); });
  start();
})();
