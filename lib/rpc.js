'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { git, run } = require('./git');
const repo = require('./repo');
const projects = require('./projects');
const act = require('./actions');

const { safeName, safeFile, branchName } = repo;

// A cloned or pulled repository can ship .gitignore as a link to any file.
function gitignore(dir) {
  const file = path.join(dir, '.gitignore');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error('.gitignore is a symlink, so it was left alone');
  return { file, exists: Boolean(stat) };
}

// Actions that do not belong to one project.
const global = {
  async projects() {
    return Promise.all((await projects.all()).map(projects.summary));
  },
  async add(a) {
    return { id: projects.add(a.path) };
  },
  async clone(a) {
    const url = act.cloneUrl(a.url);
    if (!path.isAbsolute(a.parent || '') || !fs.existsSync(a.parent)) throw new Error('Choose an existing parent folder');
    const name = safeName(a.name || url.replace(/\/+$/, '').split(/[/:]/).pop().replace(/\.git$/, ''), 'folder name');
    if (name.includes('/') || name === '..' || name === '.') throw new Error('Invalid folder name');
    const target = path.join(a.parent, name);
    if (fs.existsSync(target) && fs.readdirSync(target).length) throw new Error('That folder is not empty');
    await git(a.parent, ['clone', '--', url, target]);
    return { id: projects.add(target) };
  },
  async settings() {
    const get = (k) => git(process.cwd(), ['config', '--global', '--get', k], { ok: [0, 1] }).then((v) => v.trim());
    let github = '';
    let ghInstalled = true;
    try {
      github = (await run('gh', ['api', 'user', '--jq', '.login'])).trim();
    } catch (e) {
      ghInstalled = !e.message.endsWith('not installed');
    }
    return { name: await get('user.name'), email: await get('user.email'), github, ghInstalled };
  },
  async saveIdentity(a, p) {
    const scope = p ? ['--local'] : ['--global'];
    const cwd = p ? p.path : process.cwd();
    await git(cwd, ['config', ...scope, 'user.name', safeName(a.name, 'name')]);
    await git(cwd, ['config', ...scope, 'user.email', safeName(a.email, 'email')]);
  },
};

// Actions on one project. p is { path, name, domain, lerd }.
const scoped = {
  async open(a, p) {
    if (!(await repo.isRepo(p.path))) return { project: p, repo: false };
    const status = await repo.status(p.path);
    const remotes = [];
    for (const name of status.remotes) {
      const url = (await git(p.path, ['remote', 'get-url', name])).trim().replace(/\/\/[^@/]+:[^@/]+@/, '//');
      remotes.push({ name, url, web: act.webUrl(url) });
    }
    return { project: p, repo: true, status, remotes, stashes: await act.stashes(p.path) };
  },
  async init(a, p) {
    await git(p.path, ['init', '-b', a.branch ? await branchName(p.path, a.branch) : 'main']);
    const ignore = gitignore(p.path);
    if (!ignore.exists) fs.writeFileSync(ignore.file, '.env\n.env.*\n!.env.example\nvendor/\nnode_modules/\n*.log\n');
  },
  async forget(a, p) {
    projects.remove(p.path);
  },
  diff: (a, p) => act.diffFile(p.path, a.file),
  commit: (a, p) => act.commit(p.path, a),
  discard: (a, p) => act.discard(p.path, a.files),
  async undo(a, p) {
    const s = await repo.status(p.path);
    if (s.upstream && !s.ahead) throw new Error('The last commit is already pushed. Revert it instead.');
    const count = Number((await git(p.path, ['rev-list', '--count', 'HEAD'])).trim());
    const message = (await git(p.path, ['log', '-1', '--format=%B'])).trim();
    if (count > 1) await git(p.path, ['reset', '-q', '--soft', 'HEAD~1']);
    else await git(p.path, ['update-ref', '-d', 'HEAD']);
    return { message };
  },
  async ignore(a, p) {
    const file = safeFile(p.path, a.file);
    fs.appendFileSync(gitignore(p.path).file, `\n/${file.replace(/[*?[\]!#]/g, '\\$&')}\n`);
  },
  history: (a, p) => act.history(p.path, a),
  show: (a, p) => act.show(p.path, a.hash),
  async revert(a, p) {
    const parents = (await git(p.path, ['rev-list', '--parents', '-n', '1', safeName(a.hash)])).trim().split(' ');
    await git(p.path, ['revert', '--no-edit', ...(parents.length > 2 ? ['-m', '1'] : []), a.hash]);
  },
  cherryPick: (a, p) => git(p.path, ['cherry-pick', safeName(a.hash)]),
  checkoutCommit: (a, p) => git(p.path, ['checkout', '-q', '--detach', safeName(a.hash)]),
  reset: (a, p) => git(p.path, ['reset', a.hard ? '--hard' : '--mixed', '-q', safeName(a.hash)]),
  tag: (a, p) => git(p.path, ['tag', '-a', safeName(a.name, 'tag'), '-m', a.name, ...(a.hash ? [safeName(a.hash)] : [])]),
  deleteTag: (a, p) => git(p.path, ['tag', '-d', safeName(a.name, 'tag')]),
  branches: (a, p) => act.branches(p.path),
  async createBranch(a, p) {
    const name = await branchName(p.path, a.name);
    await git(p.path, ['switch', '-c', name, ...(a.from ? [safeName(a.from)] : [])]);
  },
  async switch(a, p) {
    const name = safeName(a.name, 'branch');
    if (a.stash) await git(p.path, ['stash', 'push', '-u', '-m', `Before switching to ${name}`]);
    if (a.remote) await git(p.path, ['switch', '--track', name]);
    else await git(p.path, ['switch', name]);
  },
  renameBranch: async (a, p) => git(p.path, ['branch', '-m', safeName(a.name), await branchName(p.path, a.to)]),
  deleteBranch: (a, p) => git(p.path, ['branch', a.force ? '-D' : '-d', safeName(a.name)]),
  async deleteRemoteBranch(a, p) {
    const [remote, ...rest] = safeName(a.name).split('/');
    await git(p.path, ['push', remote, '--delete', safeName(rest.join('/'))]);
  },
  async merge(a, p) {
    const name = safeName(a.name, 'branch');
    if (a.mode === 'rebase') return git(p.path, ['rebase', name]);
    if (a.mode === 'squash') {
      await git(p.path, ['merge', '--squash', name]);
      return git(p.path, ['commit', '-m', `Squash merge ${name}`]);
    }
    return git(p.path, ['merge', '--no-edit', name]);
  },
  async compare(a, p) {
    const other = safeName(a.name, 'branch');
    return {
      ahead: await act.history(p.path, { range: `${other}..HEAD` }),
      behind: await act.history(p.path, { range: `HEAD..${other}` }),
    };
  },
  async resolveFile(a, p) {
    const file = safeFile(p.path, a.file);
    if (a.side === 'ours' || a.side === 'theirs') {
      await git(p.path, ['--literal-pathspecs', 'checkout', `--${a.side}`, '--', file]);
    } else if (/^(<{7}|>{7}) /m.test(fs.readFileSync(path.join(p.path, file), 'utf8'))) {
      throw new Error('The file still has conflict markers');
    }
    await git(p.path, ['--literal-pathspecs', 'add', '--', file]);
  },
  async abort(a, p) {
    const op = await repo.operation(p.path);
    if (!op) throw new Error('Nothing to abort');
    await git(p.path, [op, '--abort']);
  },
  async continue(a, p) {
    const op = await repo.operation(p.path);
    if (!op) throw new Error('Nothing to continue');
    await git(p.path, ['add', '-A']);
    if (op === 'merge') await git(p.path, ['commit', '--no-edit']);
    else await git(p.path, [op, '--continue']);
  },
  fetch: (a, p) => git(p.path, ['fetch', '--all', '--prune', '--tags']),
  pull: (a, p) => git(p.path, ['pull', '--no-edit', ...(a.rebase ? ['--rebase'] : ['--no-rebase'])]),
  push: (a, p) => act.push(p.path, a.force),
  stash: (a, p) => git(p.path, ['stash', 'push', '-u', ...(a.message ? ['-m', String(a.message)] : [])]),
  stashPop: (a, p) => git(p.path, ['stash', 'pop', act.stashRef(a.ref)]),
  stashDrop: (a, p) => git(p.path, ['stash', 'drop', act.stashRef(a.ref)]),
  stashShow: async (a, p) => ({ text: await git(p.path, ['stash', 'show', '-p', '--no-ext-diff', '--no-textconv', act.stashRef(a.ref)]) }),
  async addRemote(a, p) {
    const name = safeName(a.name || 'origin', 'remote name');
    const url = act.cloneUrl(a.url);
    const exists = (await git(p.path, ['remote'])).split('\n').includes(name);
    await git(p.path, ['remote', exists ? 'set-url' : 'add', name, url]);
  },
  removeRemote: (a, p) => git(p.path, ['remote', 'remove', safeName(a.name)]),
  async publish(a, p) {
    if (!(await act.hasHead(p.path))) throw new Error('Make a first commit before publishing');
    const name = safeName(a.name, 'repository name');
    await act.gh(p.path, ['repo', 'create', name, a.private === false ? '--public' : '--private',
      '--source=.', '--remote=origin', '--push', ...(a.description ? ['--description', String(a.description)] : [])]);
  },
  async github(a, p) {
    const list = async (args) => JSON.parse(await act.gh(p.path, args));
    return {
      pulls: await list(['pr', 'list', '--limit', '30', '--json', 'number,title,author,headRefName,url,isDraft,statusCheckRollup']),
      issues: await list(['issue', 'list', '--limit', '30', '--json', 'number,title,author,url']).catch(() => []),
      runs: await list(['run', 'list', '--limit', '10', '--json', 'displayTitle,status,conclusion,headBranch,url,workflowName']).catch(() => []),
    };
  },
  async createPull(a, p) {
    const title = String(a.title || '').trim();
    if (!title) throw new Error('Write a title');
    await act.push(p.path, false);
    const url = await act.gh(p.path, ['pr', 'create', '--title', title, '--body', String(a.body || ''),
      ...(a.base ? ['--base', safeName(a.base)] : []), ...(a.draft ? ['--draft'] : [])]);
    return { url: url.trim() };
  },
  async checkoutPull(a, p) {
    const n = Number(a.number);
    if (!Number.isInteger(n) || n < 1) throw new Error('Invalid pull request');
    await act.gh(p.path, ['pr', 'checkout', String(n)]);
  },
  async openWeb(a) {
    const url = new URL(a.url);
    if (url.protocol !== 'https:') throw new Error('Only https links are opened');
    await act.openExternal(process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href]);
  },
  async openEditor(a, p) {
    await run(process.env.LERD_BIN || 'lerd', ['code'], { cwd: p.path });
  },
};

async function dispatch(a) {
  const action = String(a.action || '');
  if (Object.hasOwn(global, action)) {
    const p = a.project ? await projects.resolve(a.project) : null;
    return global[action](a, p);
  }
  if (!Object.hasOwn(scoped, action)) throw new Error('Unknown action');
  const p = await projects.resolve(a.project);
  const result = await scoped[action](a, p);
  // Raw git output is noise for the page; only structured answers go back.
  return typeof result === 'string' ? {} : result;
}

module.exports = { dispatch };
