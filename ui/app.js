'use strict';
(() => {
  const { h, btn, pill, icon, badge, fileLabel, ago, avatar, toast, copy, ask, sure, progress, dropdown, menu, closePop, closeTop, isOpen, chooseApp } = window.ui;
  const app = document.getElementById('app');
  const siteMode = document.body.dataset.mode === 'site';
  const freshDraft = () => ({ summary: '', description: '', coauthors: '', showCoauthors: false, amend: false });
  // Everything that belongs to the open project; cleared when another one is opened.
  const fresh = () => ({ data: null, file: '', diff: null, stash: null, off: new Set(), lines: {}, commits: [], commit: null,
    commitFile: '', commitText: null, search: '', compare: null, github: null, githubList: 'pulls', full: false, draft: freshDraft() });
  const S = { list: [], ghTool: null, id: '', peek: null, find: '', tab: 'changes', only: 'all', split: false, ignoreSpace: false, ...fresh() };

  /* ---------- talking to the plugin ---------- */

  async function rpc(action, args = {}) {
    let res = await lerd.api('rpc', { method: 'POST', body: { action, project: S.id || undefined, ...args } });
    if (typeof res === 'string') res = JSON.parse(res);
    if (res.error) throw new Error(res.error);
    return res.data;
  }

  let busy = 0;
  let lastError = '';
  async function guard(fn, done) {
    document.body.classList.toggle('busy', ++busy > 0);
    try {
      await fn();
      if (done) toast(done);
      return true;
    } catch (e) {
      lastError = e.message;
      toast(e.message, true);
      return false;
    } finally {
      document.body.classList.toggle('busy', --busy > 0);
    }
  }
  // Actions slow enough to deserve a progress window.
  const SLOW = { clone: 'Cloning repository', add: 'Adding folder', init: 'Creating repository', fetch: 'Fetching', pull: 'Pulling',
    push: 'Pushing', publish: 'Publishing to GitHub', merge: 'Merging', createPull: 'Creating pull request', checkoutPull: 'Checking out pull request' };

  // Runs a slow action under the progress window. Resolves with its answer, or null if it failed.
  async function slow(action, args, detail, done) {
    const win = progress(SLOW[action], detail);
    const token = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    let running = true;
    (async () => {
      while (running) {
        await new Promise((r) => setTimeout(r, 500));
        if (!running) break;
        const res = await rpc('progress', { token, project: undefined }).catch(() => null);
        if (running && res) win.update(res.line);
      }
    })();
    try {
      const data = await rpc(action, { ...args, token });
      running = false;
      await win.done();
      if (done) toast(done);
      return data || {};
    } catch (e) {
      running = false;
      win.fail(e.message);
      return null;
    }
  }

  // Run an action, then reload the project even if git stopped half way (conflicts).
  let acting = false;
  async function act(action, args, done) {
    if (acting) return false;
    acting = true;
    const ok = SLOW[action] ? await slow(action, args, S.data?.project.name, done) !== null : await guard(() => rpc(action, args), done);
    acting = false;
    await reload();
    return ok;
  }

  /* ---------- data ---------- */

  // Answers that arrive after the user has moved on are dropped.
  const latest = {};
  const ticket = (key) => {
    const n = (latest[key] = (latest[key] || 0) + 1);
    const id = S.id;
    return () => latest[key] === n && S.id === id;
  };

  // Asked once, and again after the Accounts window, to offer setup help.
  async function checkGh() {
    S.ghTool = await rpc('ghTool', { project: undefined }).catch(() => null);
    render();
  }

  async function reload() {
    const current = ticket('reload');
    await guard(async () => {
      const list = await rpc('projects', { project: undefined });
      if (!current()) return;
      S.list = list;
      if (!S.id) return;
      const data = await rpc('open');
      if (!current()) return;
      S.data = data;
      if (data.repo) await loadTab();
    });
    render();
    await home.refresh();
  }

  async function loadTab() {
    if (S.tab === 'changes') await loadChanges();
    else if (S.tab === 'history') await loadHistory();
    else if (S.tab === 'github' && !S.github) await loadGithub();
  }

  async function loadChanges() {
    const files = S.data.status.files;
    if (!files.some((f) => f.path === S.file)) S.file = files[0]?.path || '';
    const paths = new Set(files.map((f) => f.path));
    S.off = new Set([...S.off].filter((p) => paths.has(p)));
    // A line selection only survives while the file's diff is unchanged.
    for (const [file, pick] of Object.entries(S.lines)) {
      if (!paths.has(file) || (await rpc('diff', { file })).text !== pick.text) delete S.lines[file];
    }
    if (S.stash && !S.data.stashes.some((s) => s.ref === S.stash.ref && s.date === S.stash.date)) S.stash = null;
    await loadDiff();
  }
  async function loadDiff() {
    const current = ticket('diff');
    const file = S.file;
    const diff = file && !S.stash ? await rpc('diff', { file, ignoreSpace: S.ignoreSpace }) : null;
    if (current()) S.diff = diff;
  }

  async function loadHistory() {
    const current = ticket('history');
    const commits = await rpc('history', { search: S.search, range: S.compare ? `HEAD...${S.compare.name}` : undefined });
    if (!current()) return;
    S.commits = commits;
    const keep = commits.find((c) => c.hash === S.commit?.hash) || commits[0];
    if (keep) await loadCommit(keep);
    else S.commit = S.commitText = null;
  }
  async function loadCommit(c) {
    const current = ticket('commit');
    const info = await rpc('show', { hash: c.hash });
    if (!current()) return;
    const same = S.commit?.hash === c.hash;
    S.commit = { ...c, ...info };
    if (!same || !info.files.some((f) => f.path === S.commitFile)) S.commitFile = info.files[0]?.path || '';
    await loadCommitFile();
  }
  async function loadCommitFile() {
    const current = ticket('commitFile');
    const entry = S.commit?.files.find((f) => f.path === S.commitFile);
    const out = entry ? await rpc('commitDiff', { hash: S.commit.hash, file: entry.path, from: entry.from, ignoreSpace: S.ignoreSpace }) : null;
    if (current()) S.commitText = out;
  }

  async function loadGithub() {
    const current = ticket('github');
    const data = await rpc('github').then((v) => v, (e) => ({ error: e.message }));
    if (current()) S.github = data;
  }

  async function open(id) {
    closePop();
    Object.assign(S, { id, peek: null }, fresh());
    if (!id) S.tab = 'changes';
    render();
    await reload();
  }
  // Straight to one file or commit of a project.
  async function openAt(id, tab, pick) {
    closePop();
    Object.assign(S, { id, tab, peek: null }, fresh(), pick);
    render();
    await reload();
  }
  async function setTab(tab) {
    closePop();
    S.tab = tab;
    S.full = false;
    render();
    await guard(loadTab);
    render();
  }
  async function pickFile(file) {
    Object.assign(S, { file, stash: null, diff: null, full: false });
    render();
    await guard(loadDiff);
    render();
  }
  async function pickStash(stash) {
    const current = ticket('diff');
    Object.assign(S, { stash, diff: null, full: false });
    render();
    await guard(async () => {
      const { text } = await rpc('stashShow', { ref: stash.ref });
      if (current()) S.diff = { text };
    });
    render();
  }
  async function pickCommit(c) {
    S.full = false;
    await guard(() => loadCommit(c));
    render();
  }
  async function pickCommitFile(path) {
    Object.assign(S, { commitFile: path, commitText: null, full: false });
    render();
    await guard(loadCommitFile);
    render();
  }
  async function redraw() {
    render();
    await guard(async () => { if (S.tab === 'history') await loadCommitFile(); else await loadDiff(); });
    render();
  }

  /* ---------- actions ---------- */

  const disk = {
    browse: (path, hidden) => rpc('browse', { path, hidden, project: undefined }),
    mkdir: (parent, name) => rpc('mkdir', { parent, name, project: undefined }),
  };
  // Where the last clone or the other projects already live.
  const codeFolder = () => S.lastParent || (S.list[0]?.path || '').split('/').slice(0, -1).join('/');

  async function addProject() {
    const v = await ask('Add a local folder', [{ key: 'path', label: 'Folder', hint: '/home/you/code/project', type: 'folder', disk }], { ok: 'Add' });
    if (!v) return;
    const res = await slow('add', { path: v.path, project: undefined }, v.path, 'Folder added');
    if (res) open(res.id);
  }
  async function cloneProject() {
    const v = await window.github.cloneDialog({ rpc, disk, parent: codeFolder(), manage: manageAccounts });
    if (!v) return;
    S.lastParent = v.parent;
    const res = await slow('clone', { ...v, project: undefined }, v.url, 'Cloned');
    if (res) open(res.id);
  }
  async function manageAccounts() {
    closePop();
    await window.github.accountsDialog({ rpc, project: S.data?.repo ? { name: S.data.project.name, account: S.data.account } : null });
    checkGh();
    if (S.id) { S.github = null; await reload(); }
  }
  async function settings() {
    closePop();
    let cur;
    if (!await guard(async () => { cur = await rpc('settings', { project: undefined }); })) return;
    const v = await ask('Git identity', [
      { key: 'name', label: 'Name', value: cur.name }, { key: 'email', label: 'Email', value: cur.email },
      ...(S.id ? [{ key: 'local', label: 'Only for this project', type: 'check' }] : []),
    ], { ok: 'Save', note: 'The name and email written into your commits. GitHub sign in is under Accounts.' });
    if (v) guard(() => rpc('saveIdentity', { name: v.name, email: v.email, project: v.local ? S.id : undefined }), 'Saved');
  }
  async function publish() {
    await checkGh();
    if (S.ghTool && !S.ghTool.installed) return manageAccounts();
    const v = await ask('Publish to GitHub', [
      { key: 'name', label: 'Repository name', value: S.data.project.name },
      { key: 'description', label: 'Description' },
      { key: 'private', label: 'Keep this repository private', type: 'check', value: true },
    ], { ok: 'Publish', note: 'Creates the repository with the GitHub CLI and pushes this branch.' });
    if (v) act('publish', v, 'Published to GitHub');
  }
  async function addRemote() {
    const v = await ask('Remote repository', [{ key: 'url', label: 'Remote URL', value: S.data.remotes[0]?.url, hint: 'git@github.com:owner/repo.git' }], { ok: 'Save' });
    if (v) act('addRemote', { url: v.url }, 'Remote saved');
  }
  async function newBranch(from) {
    const v = await ask('New branch', [{ key: 'name', label: 'Name', hint: 'feature/login' }], { ok: 'Create' });
    if (v) act('createBranch', { name: v.name, from }, `On ${v.name}`);
  }
  async function switchTo(b) {
    closePop();
    let stash = false;
    if (S.data.status.files.length) {
      const v = await ask(`Switch to ${b.name}`, [{ key: 'stash', label: 'Stash my changes first', type: 'check', value: true }],
        { ok: 'Switch', note: 'Unticked, your changes come with you to the other branch.' });
      if (!v) return;
      stash = v.stash;
    }
    act('switch', { name: b.name, remote: b.remote, stash }, 'Switched');
  }
  async function mergeBranch(name) {
    const current = S.data.status.branch;
    const v = await ask(`Bring ${name} into ${current}`, [{ key: 'mode', label: 'How', type: 'select', options: ['merge', 'squash', 'rebase'] }], { ok: 'Start' });
    if (v) act('merge', { name, mode: v.mode }, 'Done');
  }
  async function renameBranch(name) {
    const v = await ask('Rename branch', [{ key: 'to', label: 'New name', value: name }], { ok: 'Rename' });
    if (v) act('renameBranch', { name, to: v.to }, 'Renamed');
  }
  async function deleteBranch(b) {
    if (b.remote) {
      if (await sure(`Delete ${b.name} on the remote?`, 'Everyone using the remote loses this branch.', 'Delete')) act('deleteRemoteBranch', { name: b.name }, 'Deleted');
      return;
    }
    const v = await ask(`Delete ${b.name}?`, [{ key: 'force', label: 'Delete even if it is not merged', type: 'check' }], { ok: 'Delete', danger: true });
    if (v) act('deleteBranch', { name: b.name, force: v.force }, 'Deleted');
  }
  function compareWith(name) {
    closePop();
    Object.assign(S, { compare: { name }, commit: null, search: '' });
    setTab('history');
  }

  const changedFiles = () => S.data.status.files.map((f) => f.path).filter((f) => !S.off.has(f));
  let committing = false;
  async function doCommit() {
    if (committing) return;
    committing = true;
    const d = S.draft;
    const lines = Object.fromEntries(Object.entries(S.lines).map(([f, p]) => [f, { pick: [...p.set], text: p.text }]));
    const ok = await guard(() => rpc('commit', { ...d, coauthors: d.coauthors.split('\n'), files: changedFiles(), lines }), d.amend ? 'Commit amended' : 'Committed');
    committing = false;
    // A machine that never committed has no name yet: ask for it here.
    if (!ok && /tell me who you are|empty ident|auto-detect email/i.test(lastError)) await settings();
    if (ok) Object.assign(S, { draft: freshDraft(), off: new Set(), lines: {} });
    await reload();
  }
  async function undo() {
    let res;
    if (await guard(async () => { res = await rpc('undo'); }, 'Commit undone, changes kept')) {
      const [summary, ...rest] = res.message.split('\n');
      Object.assign(S.draft, { summary, description: rest.join('\n').trim(), amend: false });
      S.tab = 'changes';
    }
    await reload();
  }
  async function discardFiles(files) {
    const what = files.length === 1 ? files[0] : `all ${files.length} changed files`;
    if (await sure(`Discard changes to ${what}?`, 'This cannot be undone.', 'Discard')) act('discard', { files }, 'Discarded');
  }
  // Opens in the default application; asks which when there is none yet.
  async function openEditor(project = S.id, choose = false) {
    closePop();
    let res = { choose: true };
    if (!choose && !await guard(async () => { res = await rpc('openEditor', { project }); })) return;
    if (!res.choose) return;
    let found;
    if (!await guard(async () => { found = await rpc('editors', { project: undefined }); })) return;
    const v = await chooseApp(found);
    if (v) guard(() => rpc('openEditor', { project, app: v.id, remember: v.remember }));
  }
  const editorMenu = (e, project = S.id) => {
    e.preventDefault();
    menu(e, [['Open with…', () => openEditor(project, true)], ['Forget the default', () => guard(() => rpc('setEditor', { app: '', project: undefined }), 'The list will be shown next time')]]);
  };
  const openWeb = (url) => guard(() => rpc('openWeb', { url }));
  const webUrl = () => S.data?.remotes?.find((r) => r.web)?.web;

  async function bulk(action, list, label) {
    closePop();
    if (!list.length) return toast('Nothing to do');
    const win = progress(`${SLOW[action]} ${list.length} ${list.length === 1 ? 'project' : 'projects'}`);
    const failed = [];
    for (const [i, p] of list.entries()) {
      win.update(`${p.name} (${i + 1} of ${list.length}) ${Math.round((i / list.length) * 100)}%`);
      await rpc(action, { project: p.path }).catch((e) => failed.push(`${p.name}: ${e.message}`));
    }
    if (failed.length) win.fail(failed.join('\n'));
    else {
      await win.done();
      toast(`${label}: ${list.length} ${list.length === 1 ? 'project' : 'projects'}`);
    }
    reload();
  }

  /* ---------- toolbar ---------- */

  const tool = (cls, glyph, small, big, onclick, extra = {}) => h('button', { type: 'button', class: `tool ${cls}`, onclick, ...extra },
    icon(glyph), h('span', { class: 'lines' }, h('small', {}, small), h('strong', {}, big)), extra.noCaret ? null : icon('caret'));

  // A popover list with a filter box. build(query) returns the rows.
  function filtered(placeholder, action, build, foot) {
    const body = h('div', { class: 'scroll' }, build(''));
    return [h('div', { class: 'drop-head' },
      h('input', { placeholder, oninput: (e) => body.replaceChildren(...[build(e.target.value.toLowerCase())].flat(Infinity).filter(Boolean)) }), action),
    body, foot];
  }

  const projectMarks = (p) => [p.changes ? h('span', { class: 'dot dirty', title: `${p.changes} changed` }) : null,
    p.ahead ? h('span', { class: 'count' }, `↑${p.ahead}`) : null, p.behind ? h('span', { class: 'count' }, `↓${p.behind}`) : null];

  function repoList() {
    const row = (p) => h('div', {
      class: `row ${p.path === S.id ? 'on' : ''}`, title: p.path, onclick: () => open(p.path),
      oncontextmenu: (e) => menu(e, [['Show in file manager', () => guard(() => rpc('reveal', { project: p.path }))], ['Copy folder path', () => copy(p.path)],
        p.lerd ? null : ['Remove from list', async () => { await guard(() => rpc('forget', { project: p.path })); open(p.path === S.id ? '' : S.id); }, true]]),
    }, icon('repo'), h('span', { class: 'path' }, p.name), projectMarks(p));
    return filtered('Filter projects', btn('Add ▾', (e) => menu(e, [['Add local folder…', addProject], ['Clone repository…', cloneProject]])), (q) => {
      const hit = S.list.filter((p) => p.name.toLowerCase().includes(q));
      const group = (title, list) => (list.length ? [h('h3', {}, title), list.map(row)] : null);
      return [group('Lerd sites', hit.filter((p) => p.lerd)), group('Added folders', hit.filter((p) => !p.lerd)),
        hit.length ? null : h('div', { class: 'pad muted' }, 'No projects match')];
    }, h('div', { class: 'drop-foot' }, btn('All projects', () => open(''), 'wide'), btn('Accounts', manageAccounts), btn('Settings', settings)));
  }

  function branchList() {
    const body = h('div', { class: 'scroll' }, h('div', { class: 'pad muted' }, 'Loading…'));
    let data = null;
    let query = '';
    const current = S.data.status.branch;
    const more = (b) => [
      b.current ? null : ['Switch to this branch', () => switchTo(b)],
      b.current ? null : [`Merge into ${current}…`, () => mergeBranch(b.name)],
      b.current ? null : [`Compare with ${current}`, () => compareWith(b.name)],
      ['Copy branch name', () => copy(b.name)],
      b.remote ? null : ['Rename…', () => renameBranch(b.name)],
      b.current ? null : '-',
      b.current ? null : ['Delete…', () => deleteBranch(b), true],
    ];
    const row = (b) => h('div', { class: 'row', onclick: () => (b.current ? closePop() : switchTo(b)), oncontextmenu: (e) => menu(e, more(b)) },
      h('span', { class: 'tick' }, b.current ? icon('check') : null), h('span', { class: 'path' }, b.name),
      h('span', { class: 'muted small' }, ago(b.date)),
      btn(icon('more'), (e) => menu(e, more(b)), 'ghost', { title: 'Branch actions' }));
    const fill = () => {
      if (!data) return;
      const hit = data.list.filter((b) => b.name.toLowerCase().includes(query));
      const local = hit.filter((b) => !b.remote);
      const remote = hit.filter((b) => b.remote);
      body.replaceChildren(...[local.length ? [h('h3', {}, 'Local branches'), local.map(row)] : null,
        remote.length ? [h('h3', {}, 'Remote branches'), remote.map(row)] : null,
        hit.length ? null : h('div', { class: 'pad muted' }, S.data.status.unborn ? 'Branches appear after the first commit' : 'No branches match')].flat(Infinity).filter(Boolean));
    };
    guard(async () => { data = await rpc('branches'); fill(); });
    return [h('div', { class: 'drop-head' },
      h('input', { placeholder: 'Filter branches', oninput: (e) => { query = e.target.value.toLowerCase(); fill(); } }),
      btn('New branch', () => newBranch(), '', { disabled: S.data.status.unborn })), body,
    h('div', { class: 'drop-foot' }, btn(`Choose a branch to merge into ${current}`, async () => {
      const others = data?.list.filter((b) => !b.current).map((b) => b.name) || [];
      if (!others.length) return toast('There is no other branch yet');
      const v = await ask(`Merge into ${current}`, [{ key: 'name', label: 'Branch', type: 'select', options: others }], { ok: 'Next' });
      if (v) mergeBranch(v.name);
    }, 'wide'))];
  }

  // One button that always offers the next sensible step.
  function syncButton() {
    const st = S.data.status;
    const fetched = st.lastFetch ? `Last fetched ${ago(st.lastFetch)}` : 'Never fetched';
    let main;
    if (!S.data.remotes.length) main = ['up', 'Publish repository', 'Push it to GitHub', publish];
    else if (st.detached) main = ['sync', 'Fetch origin', fetched, () => act('fetch', {}, 'Fetched')];
    else if (!st.upstream) main = ['up', 'Publish branch', 'Not on the remote yet', () => act('push', {}, 'Pushed')];
    else if (st.behind) main = ['down', `Pull origin ↓${st.behind}${st.ahead ? ` ↑${st.ahead}` : ''}`, fetched, () => act('pull', {}, 'Pulled')];
    else if (st.ahead) main = ['up', `Push origin ↑${st.ahead}`, fetched, () => act('push', {}, 'Pushed')];
    else main = ['sync', 'Fetch origin', fetched, () => act('fetch', {}, 'Fetched')];
    const [glyph, label, sub, run] = main;
    const more = S.data.remotes.length ? [
      ['Fetch', () => act('fetch', {}, 'Fetched')],
      st.upstream ? ['Pull with rebase', () => act('pull', { rebase: true }, 'Pulled')] : null,
      st.upstream ? ['Force push…', async () => { if (await sure('Force push?', 'Replaces the remote branch. Uses --force-with-lease.', 'Force push')) act('push', { force: true }, 'Pushed'); }, true] : null,
      '-', ['Change remote URL…', addRemote],
    ] : [['Publish to GitHub…', publish], ['Connect an existing remote…', addRemote]];
    return h('div', { class: 'joined' },
      tool(`sync ${glyph === 'sync' ? '' : 'hot'}`, glyph, sub, label, run, { noCaret: true, id: 'sync', disabled: st.unborn }),
      btn(icon('caret'), (e) => menu(e, more), 'tool arrow', { title: 'More remote actions' }));
  }

  function toolbar() {
    const d = S.data;
    const name = d?.project.name || (S.id ? 'Loading…' : 'All projects');
    const bar = [siteMode ? h('div', { class: 'tool repo still' }, icon('repo'), h('span', { class: 'lines' }, h('small', {}, 'Repository'), h('strong', {}, name)))
      : tool('repo', 'repo', 'Current repository', name, (e) => dropdown('repo', e.currentTarget, repoList()), { id: 'repo' })];
    if (S.id && !siteMode) bar.unshift(btn([icon('back'), h('span', {}, 'All projects')], () => open(''), 'tool back', { title: 'Back to all projects (Alt+Left)', id: 'back' }));
    if (S.id && d?.repo) {
      const st = d.status;
      bar.push(tool('branch', 'branch', st.detached ? 'Detached HEAD' : 'Current branch', st.detached ? d.last?.subject || 'HEAD' : st.branch,
        (e) => dropdown('branch', e.currentTarget, branchList()), { id: 'branch' }), syncButton());
    }
    bar.push(h('span', { class: 'grow' }));
    if (S.id && d) {
      const web = webUrl();
      bar.push(btn([icon('person'), d.account ? h('span', { class: 'who' }, d.account) : null], manageAccounts, 'ghost', { title: 'GitHub accounts', id: 'accounts' }),
        btn(icon('folder'), () => guard(() => rpc('reveal')), 'ghost', { title: 'Show in file manager' }),
        btn(icon('code'), () => openEditor(), 'ghost', { title: 'Open in editor (right click to choose another)', oncontextmenu: editorMenu }),
        web ? btn(icon('external'), () => openWeb(web), 'ghost', { title: 'View on GitHub' }) : null);
    }
    bar.push(btn(icon('sync'), reload, 'ghost', { title: 'Refresh' }));
    return h('header', {}, bar);
  }

  /* ---------- overview ---------- */

  function ghNotice() {
    const gh = S.ghTool;
    return gh && !(gh.installed && gh.multi) ? h('div', { class: 'notice' },
      h('span', {}, gh.installed ? `GitHub CLI ${gh.version} is old. Update it to use several accounts.` : 'GitHub CLI is not installed, so GitHub features are off.'),
      h('span', { class: 'grow' }), btn(gh.installed ? 'How to update' : 'How to install', manageAccounts, 'primary')) : null;
  }

  const home = window.homeView({ S, rpc, guard, render: () => render(), slow, reload, open, openAt, settings, manageAccounts,
    clone: cloneProject, add: addProject, bulk, openEditor: (id) => openEditor(id), editorMenu, needsIdentity: () => /tell me who you are|empty ident|auto-detect email/i.test(lastError) });

  /* ---------- diff pane ---------- */

  function gearMenu(e) {
    const flip = (key) => () => { S[key] = !S[key]; redraw(); };
    menu(e, [[`${S.split ? '' : '✓ '}Unified view`, () => { S.split = false; render(); }], [`${S.split ? '✓ ' : ''}Split view`, () => { S.split = true; render(); }],
      '-', [`${S.ignoreSpace ? '✓ ' : ''}Hide whitespace changes`, flip('ignoreSpace')]]);
  }
  const gear = () => btn(icon('gear'), gearMenu, 'ghost', { title: 'Diff settings' });
  const showAll = () => { S.full = true; render(); };

  function pictures(image) {
    const pane = (label, src, cls) => h('figure', { class: cls }, h('figcaption', {}, label), src ? h('img', { src, alt: `${label} version` }) : h('div', { class: 'muted' }, 'Nothing'));
    return h('div', { class: 'images' }, pane('Before', image.before, 'del'), pane('After', image.after, 'add'));
  }

  // The lines of the open file that will go into the next commit.
  function linePicker(file) {
    if (!S.diff?.selectable || S.data.status.operation) return null;
    const text = S.diff.text;
    const all = () => text.split('\n').reduce((set, line, i, lines) => {
      const inHunk = lines.slice(0, i).some((l) => l.startsWith('@@'));
      if (inHunk && (line[0] === '+' || line[0] === '-')) set.add(i);
      return set;
    }, new Set());
    const every = all();
    let set = S.off.has(file) ? new Set() : new Set(S.lines[file]?.set || every);
    return {
      has: (i) => set.has(i),
      set: (i, on) => (on ? set.add(i) : set.delete(i)),
      done: () => {
        delete S.lines[file];
        if (!set.size) S.off.add(file);
        else {
          S.off.delete(file);
          if (set.size < every.size) S.lines[file] = { set, text };
        }
        render();
      },
    };
  }

  function diffPane() {
    const st = S.data.status;
    if (S.stash) {
      const s = S.stash;
      return [h('div', { class: 'bar' }, icon('stash'), h('strong', { class: 'clip' }, s.subject), h('span', { class: 'grow' }),
        btn('Restore', () => { S.stash = null; act('stashPop', { ref: s.ref }, 'Restored'); }, 'primary'),
        btn('Discard', async () => { if (await sure('Discard this stash?', s.subject, 'Discard')) { S.stash = null; act('stashDrop', { ref: s.ref }); } }, 'danger'), gear()),
      h('div', { class: 'viewer' }, S.diff ? window.diffView(S.diff.text, { split: S.split, full: S.full, more: showAll }) : h('div', { class: 'empty muted' }, 'Loading…'))];
    }
    const current = st.files.find((f) => f.path === S.file);
    if (!current) return [cleanState()];
    const d = S.diff;
    return [h('div', { class: 'bar' }, fileLabel(current.from ? `${current.from} → ${current.path}` : current.path), h('span', { class: 'grow' }),
      current.status === 'U' ? [
        btn('Use ours', () => act('resolveFile', { file: S.file, side: 'ours' })),
        btn('Use theirs', () => act('resolveFile', { file: S.file, side: 'theirs' })),
        btn('Mark resolved', () => act('resolveFile', { file: S.file }), 'primary')] : null,
      gear(), badge(current.status)),
    h('div', { class: 'viewer' }, !d ? h('div', { class: 'empty muted' }, 'Loading…') : [
      d.image ? pictures(d.image) : null,
      d.image && /Binary files/.test(d.text) ? null : window.diffView(d.text, { split: S.split, pick: linePicker(S.file), full: S.full, more: showAll }),
      d.truncated ? h('div', { class: 'pad muted' }, 'This diff is too large and was cut.') : null])];
  }

  function cleanState() {
    const st = S.data.status;
    const suggest = (title, text, label, run, cls) => h('div', { class: 'suggest' }, h('div', {}, h('strong', {}, title), h('div', { class: 'muted small' }, text)), btn(label, run, cls));
    const web = webUrl();
    return h('div', { class: 'viewer' }, h('div', { class: 'welcome' },
      h('h2', {}, 'No local changes'), h('p', { class: 'muted' }, 'There are no uncommitted changes in this repository. Here is what you can do next.'),
      !S.data.remotes.length && !st.unborn ? suggest('Publish your repository', 'It only lives on this computer so far.', 'Publish', publish, 'primary') : null,
      S.data.remotes.length && st.ahead ? suggest(`Push ${st.ahead} ${st.ahead === 1 ? 'commit' : 'commits'}`, 'Send your work to the remote.', 'Push', () => act('push', {}, 'Pushed'), 'primary') : null,
      st.behind ? suggest(`Pull ${st.behind} ${st.behind === 1 ? 'commit' : 'commits'}`, 'The remote has newer work.', 'Pull', () => act('pull', {}, 'Pulled'), 'primary') : null,
      suggest('Show the files', S.data.project.path, 'Open folder', () => guard(() => rpc('reveal'))),
      suggest('Open the project in your editor', 'Asks which application the first time.', 'Open', () => openEditor()),
      suggest('Open with another application', 'Pick from what is installed, or change the default.', 'Choose', () => openEditor(S.id, true)),
      web ? suggest('View the repository on GitHub', web, 'View', () => openWeb(web)) : null,
      st.unborn ? null : suggest('Look back at earlier work', 'Browse every commit on this branch.', 'History', () => setTab('history'))));
  }

  /* ---------- changes ---------- */

  function fileMenu(e, f) {
    const folder = f.path.split('/').slice(0, -1).join('/');
    menu(e, [
      f.status === 'U' ? null : ['Discard changes…', () => discardFiles([f.path]), true],
      f.status === '?' ? ['Add to .gitignore', () => act('ignore', { file: f.path }, 'Added to .gitignore')] : null,
      f.status === '?' && folder ? [`Ignore the ${folder}/ folder`, () => act('ignore', { file: `${folder}/` }, 'Added to .gitignore')] : null,
      '-', ['Copy file path', () => copy(`${S.id}/${f.path}`)], ['Copy relative path', () => copy(f.path)], ['Open project in editor', () => openEditor()]]);
  }

  function commitBox() {
    const st = S.data.status;
    const d = S.draft;
    const picked = changedFiles().length;
    const ready = () => !!d.summary.trim() && (picked > 0 || d.amend || !!st.operation);
    const label = d.amend ? 'Amend last commit'
      : h('span', { class: 'clip' }, 'Commit ', picked ? `${picked} ${picked === 1 ? 'file' : 'files'} ` : '', 'to ', h('b', {}, st.detached ? 'detached HEAD' : st.branch));
    const button = btn(label, doCommit, 'primary wide', { id: 'commit', disabled: !ready(), title: d.amend ? '' : `Commit to ${st.branch}` });
    const count = h('span', { class: `limit ${d.summary.length > 72 ? 'over' : ''}`, title: 'Git shows summaries best under 72 characters' }, d.summary.length > 50 ? String(d.summary.length) : '');
    const field = (tag, key, placeholder) => h(tag, { placeholder, value: d[key], id: `c-${key}`, oninput: (e) => {
      d[key] = e.target.value;
      if (key !== 'summary') return;
      button.disabled = !ready();
      count.textContent = d.summary.length > 50 ? String(d.summary.length) : '';
      count.classList.toggle('over', d.summary.length > 72);
    } });
    const pushed = !st.unborn && st.upstream && !st.ahead;
    const amend = (e) => {
      d.amend = e.target.checked;
      if (d.amend && !d.summary && S.data.last) Object.assign(d, { summary: S.data.last.subject, description: S.data.last.body });
      render();
    };
    return h('div', { class: 'box' },
      h('div', { class: 'summary' }, avatar(S.data.project.name), field('input', 'summary', picked === 1 && !d.amend ? `Update ${changedFiles()[0].split('/').pop()}` : 'Summary (required)'), count),
      field('textarea', 'description', 'Description'),
      d.showCoauthors || d.coauthors ? field('textarea', 'coauthors', 'Co-authors: Name <email>, one per line') : null,
      h('div', { class: 'tools' },
        st.unborn || st.operation ? null : h('label', { class: 'small check' }, h('input', { type: 'checkbox', checked: d.amend, onchange: amend }), 'Amend'),
        h('span', { class: 'grow' }), d.showCoauthors || d.coauthors ? null : btn('+ Co-author', () => { d.showCoauthors = true; render(); }, 'ghost small')),
      d.amend && pushed ? h('div', { class: 'small warn' }, 'That commit is already pushed. Amending it needs a force push.') : null,
      button);
  }

  function undoStrip() {
    const st = S.data.status;
    const last = S.data.last;
    if (!last || st.operation || (st.upstream && !st.ahead)) return null;
    return h('div', { class: 'undo' }, h('div', { class: 'grow clipbox' }, h('div', { class: 'muted small' }, `Committed ${ago(last.when)}`), h('div', { class: 'clip', title: last.subject }, last.subject)),
      btn('Undo', undo));
  }

  function changesSide() {
    const st = S.data.status;
    const files = st.files;
    const picked = changedFiles().length;
    const partial = Object.keys(S.lines).length > 0;
    const all = h('input', { type: 'checkbox', disabled: !!st.operation || !files.length, title: 'Include all files',
      checked: files.length > 0 && picked === files.length && !partial, indeterminate: picked > 0 && (picked < files.length || partial),
      onclick: (e) => { S.off = new Set(e.target.checked ? [] : files.map((f) => f.path)); S.lines = {}; render(); } });
    const rows = files.map((f) => h('div', { class: `row ${!S.stash && f.path === S.file ? 'on' : ''}`, onclick: () => pickFile(f.path), oncontextmenu: (e) => fileMenu(e, f) },
      h('input', { type: 'checkbox', checked: !S.off.has(f.path), indeterminate: !!S.lines[f.path], disabled: !!st.operation, 'aria-label': `Include ${f.path}`,
        onclick: (e) => { e.stopPropagation(); e.target.checked ? S.off.delete(f.path) : S.off.add(f.path); delete S.lines[f.path]; render(); } }),
      fileLabel(f.path), btn(icon('more'), (e) => fileMenu(e, f), 'ghost hover', { title: 'File actions' }), badge(f.status)));
    const headMenu = (e) => menu(e, files.length ? [['Stash all changes', () => act('stash', {}, 'Changes stashed')], '-', ['Discard all changes…', () => discardFiles(files.map((f) => f.path)), true]] : []);
    return [
      h('div', { class: 'row head', oncontextmenu: headMenu }, all, h('span', { class: 'path' }, `${files.length} changed ${files.length === 1 ? 'file' : 'files'}`),
        files.length ? btn(icon('more'), headMenu, 'ghost', { title: 'All changes' }) : null),
      h('div', { class: 'scroll', id: 'files' }, rows),
      S.data.stashes.length ? h('div', { class: 'stashes' }, h('h3', {}, `Stashed changes (${S.data.stashes.length})`), h('div', { class: 'scroll' }, S.data.stashes.map((s) =>
        h('div', { class: `row ${S.stash?.ref === s.ref ? 'on' : ''}`, onclick: () => pickStash(s) }, icon('stash'), h('span', { class: 'path' }, s.subject), h('span', { class: 'muted small' }, ago(s.date)))))) : null,
      commitBox(),
      undoStrip()];
  }

  /* ---------- history ---------- */

  function commitMenu(e, c) {
    const branch = S.data.status.branch;
    const run = async (action, title, note) => { if (await sure(title, note)) act(action, { hash: c.hash }, 'Done'); };
    const reset = async () => {
      const v = await ask(`Reset ${branch} to ${c.short}`, [{ key: 'hard', label: 'Also throw away file changes (cannot be undone)', type: 'check' }],
        { ok: 'Reset', danger: true, note: 'Later commits leave the branch.' });
      if (v) act('reset', { hash: c.hash, hard: v.hard }, 'Reset');
    };
    const web = webUrl();
    const tags = c.refs.filter((r) => r.startsWith('tag: ')).map((r) => r.slice(5));
    menu(e, [
      ['Reset to this commit…', reset, true],
      ['Check out this commit…', () => run('checkoutCommit', 'Check out this commit?', 'HEAD becomes detached.')],
      ['Revert changes in commit…', () => run('revert', 'Revert this commit?', 'A new commit undoes it.')],
      '-',
      ['Create branch from commit…', () => newBranch(c.hash)],
      ['Create tag…', async () => { const v = await ask('New tag', [{ key: 'name', label: 'Tag name', hint: 'v1.0.0' }]); if (v) act('tag', { name: v.name, hash: c.hash }, 'Tagged'); }],
      ...tags.map((t) => [`Delete tag ${t}…`, async () => { if (await sure(`Delete tag ${t}?`, 'The local tag is removed.', 'Delete')) act('deleteTag', { name: t }); }, true]),
      [`Cherry-pick onto ${branch}…`, () => run('cherryPick', 'Cherry-pick this commit?', `It is copied onto ${branch}.`)],
      '-',
      ['Copy SHA', () => copy(c.hash)],
      web ? ['View on GitHub', () => openWeb(`${web}/commit/${c.hash}`)] : null,
    ]);
  }

  function historySide() {
    const st = S.data.status;
    // The newest commits are the ones the remote does not have yet.
    const unpushed = st.upstream && !S.compare && !S.search ? st.ahead : 0;
    const search = h('input', { id: 'search', placeholder: 'Search commit messages, then Enter', value: S.search,
      onkeydown: (e) => { if (e.key === 'Enter') { Object.assign(S, { search: e.target.value, compare: null, commit: null }); setTab('history'); } } });
    const compare = S.compare ? h('div', { class: 'compare' }, h('div', {}, 'Comparing with ', h('strong', {}, S.compare.name)),
      h('div', { class: 'muted small' }, 'Commits that are on only one of the two branches'),
      h('div', { class: 'tools' }, btn(`Merge into ${st.branch}`, () => mergeBranch(S.compare.name), 'primary'), btn('Done', () => { S.compare = null; S.commit = null; setTab('history'); }))) : null;
    const rows = S.commits.map((c, i) => h('div', { class: `row commit ${S.commit?.hash === c.hash ? 'on' : ''}`, onclick: () => pickCommit(c), oncontextmenu: (e) => commitMenu(e, c) },
      h('div', { class: 'path' }, h('div', { class: 'clip' }, c.subject),
        h('div', { class: 'muted small meta-line' }, avatar(c.author), `${c.author} • ${ago(c.date)}`)),
      c.refs.filter((r) => r.startsWith('tag: ')).map((r) => pill(r.slice(5), 'ac')),
      i < unpushed ? h('span', { class: 'count', title: 'Not pushed yet' }, '↑') : null));
    const moreRows = S.commits.length && S.commits.length % 100 === 0 ? btn('Load more', async () => {
      await guard(async () => { S.commits = S.commits.concat(await rpc('history', { search: S.search, skip: S.commits.length })); });
      render();
    }, 'wide') : null;
    return [h('div', { class: 'pad-s' }, search), compare, h('div', { class: 'scroll', id: 'commits' }, rows, moreRows, S.commits.length ? null : h('div', { class: 'pad muted' }, 'No commits to show'))];
  }

  function historyMain() {
    const c = S.commit;
    if (!c) return [h('div', { class: 'viewer' }, h('div', { class: 'empty muted' }, S.commits.length ? 'Loading…' : 'No commits yet'))];
    const [title, ...rest] = c.body.split('\n');
    const description = rest.join('\n').trim();
    const t = S.commitText;
    return [
      h('div', { class: 'commit-head' }, h('div', { class: 'tools' }, h('h2', { class: 'grow' }, title), btn(icon('more'), (e) => commitMenu(e, c), 'ghost', { title: 'Commit actions' })),
        description ? h('pre', { class: 'message' }, description) : null,
        h('div', { class: 'tools muted small' }, avatar(c.author), h('span', { title: c.email }, c.author), h('span', { title: new Date(c.date).toLocaleString() }, ago(c.date)),
          btn(c.short, () => copy(c.hash), 'ghost lerd-mono', { title: 'Copy the full SHA' }),
          h('span', { class: 'plus' }, `+${c.added}`), h('span', { class: 'minus' }, `-${c.deleted}`))),
      h('div', { class: 'split' },
        h('div', { class: 'files' }, h('div', { class: 'row head' }, `${c.files.length} changed ${c.files.length === 1 ? 'file' : 'files'}`),
          h('div', { class: 'scroll', id: 'commit-files' }, c.files.map((f) => h('div', { class: `row ${f.path === S.commitFile ? 'on' : ''}`, onclick: () => pickCommitFile(f.path),
            oncontextmenu: (e) => menu(e, [['Copy relative path', () => copy(f.path)]]) }, fileLabel(f.path), badge(f.status))))),
        h('div', { class: 'right' }, S.commitFile ? h('div', { class: 'bar' }, fileLabel(S.commitFile), h('span', { class: 'grow' }), gear()) : null,
          h('div', { class: 'viewer' }, t ? [window.diffView(t.text, { split: S.split, full: S.full, more: showAll }), t.truncated ? h('div', { class: 'pad muted' }, 'This diff is too large and was cut.') : null]
            : h('div', { class: 'empty muted' }, S.commitFile ? 'Loading…' : 'This commit changes no files'))))];
  }

  /* ---------- GitHub ---------- */

  const GH = { pulls: 'Pull requests', issues: 'Issues', runs: 'Actions' };
  function githubSide() {
    const g = S.github;
    return [h('div', { class: 'scroll' }, Object.entries(GH).map(([key, label]) => h('div', { class: `row ${S.githubList === key ? 'on' : ''}`, onclick: () => { S.githubList = key; render(); } },
      h('span', { class: 'path' }, label), g && !g.error ? h('span', { class: 'count' }, g[key].length) : null))),
    h('div', { class: 'box' }, btn('Refresh from GitHub', async () => { S.github = null; setTab('github'); }, 'wide'))];
  }
  function githubMain() {
    const g = S.github;
    if (!g) return [h('div', { class: 'viewer' }, h('div', { class: 'empty muted' }, 'Asking GitHub…'))];
    if (S.ghTool && !S.ghTool.installed) {
      return [h('div', { class: 'viewer' }, h('div', { class: 'guide' }, window.github.setup(rpc, S.ghTool, async () => {
        await checkGh();
        if (!S.ghTool?.installed) return toast('Still not found. Run the command, then check again.', true);
        S.github = null;
        setTab('github');
      })))];
    }
    if (g.error) {
      return [h('div', { class: 'viewer' }, h('div', { class: 'empty' }, h('strong', {}, 'GitHub is not available for this repository'),
        h('pre', { class: 'muted message' }, g.error), h('span', { class: 'muted small' }, 'This tab uses the gh CLI.'), btn('GitHub accounts', manageAccounts, 'primary')))];
    }
    const state = (checks) => {
      if (!checks?.length) return null;
      const bad = checks.some((c) => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT'].includes(c.conclusion || c.state));
      const wait = checks.some((c) => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING');
      return bad ? pill('checks failing', 'bad') : wait ? pill('checks running', 'wn') : pill('checks passed', 'ok');
    };
    const create = async () => {
      const v = await ask('New pull request', [{ key: 'title', label: 'Title', value: S.data.last?.subject }, { key: 'body', label: 'Description', type: 'area' },
        { key: 'base', label: 'Into branch (empty for default)' }, { key: 'draft', label: 'Draft', type: 'check' }], { ok: 'Create', note: 'The current branch is pushed first.' });
      if (v) { S.github = null; act('createPull', v, 'Pull request created'); }
    };
    const row = (title, sub, url, ...rest) => h('div', { class: 'row commit', onclick: () => openWeb(url) },
      h('div', { class: 'path' }, h('div', { class: 'clip' }, title), h('div', { class: 'muted small' }, sub)), rest, icon('external'));
    const list = S.githubList === 'pulls' ? g.pulls.map((p) => row(`#${p.number} ${p.title}`, `${p.author?.login} • ${p.headRefName}`, p.url,
      p.isDraft ? pill('draft') : null, state(p.statusCheckRollup),
      btn('Check out', (e) => { e.stopPropagation(); act('checkoutPull', { number: p.number }, 'Checked out'); })))
      : S.githubList === 'issues' ? g.issues.map((i) => row(`#${i.number} ${i.title}`, i.author?.login, i.url))
        : g.runs.map((r) => row(r.displayTitle, `${r.workflowName} • ${r.headBranch}`, r.url,
          pill(r.conclusion || r.status, r.conclusion === 'success' ? 'ok' : r.conclusion === 'failure' ? 'bad' : 'wn')));
    return [h('div', { class: 'bar' }, h('strong', {}, GH[S.githubList]), h('span', { class: 'grow' }), S.githubList === 'pulls' ? btn('New pull request', create, 'primary') : null),
      h('div', { class: 'viewer' }, list.length ? list : h('div', { class: 'empty muted' }, `Nothing open in ${GH[S.githubList].toLowerCase()}`))];
  }

  /* ---------- page ---------- */

  function projectView() {
    const d = S.data;
    if (!d) return h('div', { class: 'empty muted' }, 'Loading…');
    if (!d.repo) {
      return h('div', { class: 'empty' }, h('strong', {}, `${d.project.name} is not using Git yet`),
        h('span', { class: 'muted' }, d.project.path),
        btn('Initialize Git', () => act('init', {}, 'Repository created'), 'primary'),
        d.project.lerd ? null : btn('Remove from list', async () => { await guard(() => rpc('forget')); open(''); }));
    }
    const st = d.status;
    const conflicts = st.files.some((f) => f.status === 'U');
    const tabs = [['changes', 'Changes', st.files.length], ['history', 'History'], ['github', 'GitHub']];
    const [side, main] = { changes: [changesSide, diffPane], history: [historySide, historyMain], github: [githubSide, githubMain] }[S.tab];
    return [
      st.operation ? h('div', { class: 'banner' }, h('strong', {}, `${st.operation} in progress`),
        h('span', {}, conflicts ? 'Resolve the conflicted files, then continue.' : 'Ready to continue.'),
        h('span', { class: 'grow' }), btn('Continue', () => act('continue', {}, 'Done'), 'primary', { disabled: conflicts }), btn('Abort', () => act('abort', {}, 'Aborted'), 'danger')) : null,
      h('div', { class: 'split' },
        h('div', { class: 'left' },
          h('nav', {}, tabs.map(([k, label, n]) => btn([label, n ? h('span', { class: 'count' }, n) : null], () => setTab(k), S.tab === k ? 'on' : '', { id: `tab-${k}`, 'aria-current': S.tab === k ? 'page' : 'false' }))),
          side()),
        h('div', { class: 'right' }, main()))];
  }

  // Redrawing while the mouse button is down would swap the button out from
  // under the click, so it waits until the click is over.
  let pressed = false;
  let waiting = false;
  const release = () => {
    pressed = false;
    setTimeout(() => { if (waiting && !pressed) render(); }, 0);
  };
  document.addEventListener('pointerdown', () => { pressed = true; }, true);
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);

  function render() {
    waiting = pressed;
    if (pressed) return;
    const active = document.activeElement;
    const id = active?.id;
    const FOCUS = 'button, input, textarea, select, [tabindex]';
    const at = !id && app.contains(active) ? [...app.querySelectorAll(FOCUS)].indexOf(active) : -1;
    const caret = active && 'selectionStart' in active ? active.selectionStart : null;
    const key = (e) => e.id || e.className;
    const scrolls = [...app.querySelectorAll('.scroll, .viewer, .split')].map((e) => [key(e), e.scrollTop, e.scrollLeft]);
    const page = (S.id ? [toolbar(), projectView()] : home.overview(ghNotice())).flat().filter(Boolean);
    app.replaceChildren(...[siteMode ? null : home.sidebar(), h('main', { class: 'page' }, page)].filter(Boolean));
    app.classList.toggle('in-project', !!S.id);
    app.querySelectorAll('.scroll, .viewer, .split').forEach((e, i) => {
      if (scrolls[i]?.[0] !== key(e)) return;
      e.scrollTop = scrolls[i][1];
      e.scrollLeft = scrolls[i][2];
    });
    home.trap();
    if (at >= 0) app.querySelectorAll(FOCUS)[at]?.focus({ preventScroll: true });
    if (id) {
      const el = document.getElementById(id);
      el?.focus();
      if (el && caret !== null) el.setSelectionRange?.(caret, caret);
    }
  }

  // Up and down walk the list that belongs to the open tab.
  function step(by) {
    if (!S.id || !S.data?.repo) return false;
    const pickFrom = (list, at, go) => {
      const next = list[Math.max(0, Math.min(list.length - 1, at + by))];
      if (next) go(next);
      return !!next;
    };
    if (S.tab === 'changes') {
      const files = S.data.status.files;
      return pickFrom(files, files.findIndex((f) => f.path === S.file), (f) => pickFile(f.path));
    }
    if (S.tab === 'history') return pickFrom(S.commits, S.commits.findIndex((c) => c.hash === S.commit?.hash), pickCommit);
    return false;
  }

  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.row[tabindex], .item')) {
      e.preventDefault();
      return e.target.click();
    }
    if (e.key === 'Escape') return !isOpen() && S.peek && !S.id ? home.dismiss() : closeTop();
    if (isOpen()) return;
    if (e.altKey && e.key === 'ArrowLeft' && S.id && !siteMode) { e.preventDefault(); return open(''); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && S.tab === 'changes' && S.id) document.getElementById('commit')?.click();
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) {
      if (step(e.key === 'ArrowDown' ? 1 : -1)) {
        e.preventDefault();
        requestAnimationFrame(() => app.querySelector('.left .row.on')?.scrollIntoView({ block: 'nearest' }));
      }
    }
  });
  // Coming back to the page picks up changes made in the editor or a terminal.
  window.addEventListener('focus', () => { if (!isOpen() && !busy) reload(); });

  async function start() {
    render();
    if (siteMode) {
      await guard(async () => {
        S.list = await rpc('projects', { project: undefined });
        const site = lerd.context.site;
        const { domain } = lerd.context;
        const found = S.list.find((p) => domain && p.domain === domain) || S.list.find((p) => p.name === site);
        if (!found) throw new Error(`Project "${site}" was not found`);
        S.id = found.path;
      });
    }
    await reload();
    checkGh();
  }
  start();
})();
