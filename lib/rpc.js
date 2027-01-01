'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./git');
const repo = require('./repo');
const projects = require('./projects');
const act = require('./actions');
const github = require('./github');
const editors = require('./editors');
const os = require('node:os');

const { safeName, safeFile, branchName } = repo;

// A cloned or pulled repository can ship .gitignore as a link to any file.
function gitignore(dir) {
  const file = path.join(dir, '.gitignore');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error('.gitignore is a symlink, so it was left alone');
  return { file, exists: Boolean(stat) };
}

const tokenFile = (kind, token) => {
  if (!/^[\w-]{1,40}$/.test(token || '')) throw new Error('Invalid token');
  return path.join(projects.dataDir(), `${kind}-${token}`);
};
const progressFile = (token) => tokenFile('progress', token);

// git reports how far it is on stderr. The page asks for the latest line while it waits.
async function reporting(token, fn) {
  if (!token) return fn([], {});
  const file = progressFile(token);
  const onStderr = (chunk) => {
    const line = chunk.split(/[\r\n]+/).filter((l) => /\d+%/.test(l)).pop();
    if (line) fs.writeFileSync(file, line.trim().slice(0, 200));
  };
  try {
    return await fn(['--progress'], { onStderr });
  } finally {
    fs.rmSync(file, { force: true });
  }
}

// Actions that do not belong to one project.
const global = {
  async projects() {
    return Promise.all((await projects.all()).map(projects.summary));
  },
  async progress(a) {
    try { return { line: fs.readFileSync(progressFile(a.token), 'utf8') }; } catch { return { line: '' }; }
  },
  accounts: () => github.accounts(),
  ghTool: () => github.tool(),
  async editors() {
    const apps = editors.list().map(({ id, name, editor }) => ({ id, name, editor }));
    return { apps, current: editors.preferred()?.id || '' };
  },
  async setEditor(a) {
    editors.save(a.app);
  },
  async repos(a) {
    return { repos: await github.repositories(a.account) };
  },
  async useAccount(a) {
    await github.use(a.name);
  },
  async logout(a) {
    await github.logout(a.name);
  },
  async login(a) {
    const file = progressFile(a.token);
    const stop = tokenFile('cancel', a.token);
    try {
      await github.login({ onCode: (code) => fs.writeFileSync(file, code), cancelled: () => fs.existsSync(stop) });
    } finally {
      fs.rmSync(file, { force: true });
      fs.rmSync(stop, { force: true });
    }
  },
  async cancelLogin(a) {
    fs.writeFileSync(tokenFile('cancel', a.token), '');
  },
  // Folder names only, for choosing where a project is or where to clone.
  async browse(a) {
    const dir = path.resolve(a.path && path.isAbsolute(a.path) ? a.path : os.homedir());
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      throw new Error(`Cannot open ${dir}`);
    }
    const dirs = entries.filter((e) => e.isDirectory() && (a.hidden || !e.name.startsWith('.')))
      .map((e) => ({ name: e.name, git: fs.existsSync(path.join(dir, e.name, '.git')) }))
      .sort((x, y) => x.name.localeCompare(y.name));
    const parent = path.dirname(dir);
    return { path: dir, parent: parent === dir ? '' : parent, home: os.homedir(), dirs };
  },
  async openWeb(a) {
    const url = new URL(a.url);
    if (url.protocol !== 'https:') throw new Error('Only https links are opened');
    await act.openExternal(url.href);
  },
  async mkdir(a) {
    const name = String(a.name || '').trim();
    if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name)) throw new Error('Give a folder name without slashes');
    if (!path.isAbsolute(a.parent || '')) throw new Error('Choose where to create it first');
    const full = path.join(a.parent, name);
    try {
      fs.mkdirSync(full);
    } catch (e) {
      throw new Error(e.code === 'EEXIST' ? `${name} already exists` : `Cannot create ${full}`);
    }
    return { path: full };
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
    const auth = github.gitAuth((await github.tool()).multi ? a.account : '');
    await reporting(a.token, (flags, opts) => git(a.parent, [...auth, 'clone', ...flags, '--', url, target], opts));
    if (a.account && (await github.tool()).multi) await github.setProjectAccount(target, a.account);
    return { id: projects.add(target) };
  },
  async settings() {
    const get = (k) => git(process.cwd(), ['config', '--global', '--get', k], { ok: [0, 1] }).then((v) => v.trim());
    return { name: await get('user.name'), email: await get('user.email') };
  },
  async saveIdentity(a, p) {
    const scope = p ? ['--local'] : ['--global'];
    const cwd = p ? p.path : process.cwd();
    await git(cwd, ['config', ...scope, 'user.name', safeName(a.name, 'name')]);
    await git(cwd, ['config', ...scope, 'user.email', safeName(a.email, 'email')]);
  },
};

// git for talking to the remote, as the account chosen for this project.
async function online(dir, args, opts) {
  return git(dir, [...github.gitAuth(await github.projectAccount(dir)), ...args], opts);
}
const gh = async (dir, args) => github.gh(args, { cwd: dir, account: await github.projectAccount(dir) });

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
    let last = null;
    if (!status.unborn) {
      const [when, ...message] = (await git(p.path, ['log', '-1', '--format=%ct%n%B'])).trim().split('\n');
      last = { when: Number(when) * 1000, subject: message[0] || '', body: message.slice(1).join('\n').trim() };
    }
    return { project: p, repo: true, status, remotes, last, account: await github.projectAccount(p.path), stashes: await act.stashes(p.path) };
  },
  async init(a, p) {
    await git(p.path, ['init', '-b', a.branch ? await branchName(p.path, a.branch) : 'main']);
    const ignore = gitignore(p.path);
    if (!ignore.exists) fs.writeFileSync(ignore.file, '.env\n.env.*\n!.env.example\nvendor/\nnode_modules/\n*.log\n');
  },
  async setAccount(a, p) {
    await github.setProjectAccount(p.path, a.name);
  },
  async reveal(a, p) {
    await act.openExternal(p.path);
  },
  async forget(a, p) {
    projects.remove(p.path);
  },
  diff: (a, p) => act.diffFile(p.path, a.file, a),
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
  commitDiff: (a, p) => act.commitDiff(p.path, a),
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
    let name = safeName(a.name, 'branch');
    let args = ['switch', name];
    if (a.remote) {
      // A remote branch that already has a local copy is just that copy.
      const local = safeName(name.slice(name.indexOf('/') + 1), 'branch');
      const exists = await git(p.path, ['rev-parse', '-q', '--verify', `refs/heads/${local}`]).then(() => true, () => false);
      args = exists ? ['switch', local] : ['switch', '--track', name];
    }
    const count = async () => (await act.stashes(p.path)).length;
    const before = a.stash ? await count() : 0;
    if (a.stash) await git(p.path, ['stash', 'push', '-u', '-m', `Before switching to ${name}`]);
    const stashed = a.stash && (await count()) > before;
    try {
      await git(p.path, args);
    } catch (e) {
      if (stashed) await git(p.path, ['stash', 'pop']);
      throw e;
    }
  },
  renameBranch: async (a, p) => git(p.path, ['branch', '-m', safeName(a.name), await branchName(p.path, a.to)]),
  deleteBranch: (a, p) => git(p.path, ['branch', a.force ? '-D' : '-d', safeName(a.name)]),
  async deleteRemoteBranch(a, p) {
    const [remote, ...rest] = safeName(a.name).split('/');
    await online(p.path, ['push', remote, '--delete', safeName(rest.join('/'))]);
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
      const stages = (await git(p.path, ['--literal-pathspecs', 'ls-files', '-u', '--', file]))
        .split('\n').filter(Boolean).map((l) => l.split(/\s+/)[2]);
      // The chosen side deleted the file.
      if (!stages.includes(a.side === 'ours' ? '2' : '3')) {
        await git(p.path, ['--literal-pathspecs', 'rm', '-q', '-f', '--', file]);
        return;
      }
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
    if ((await repo.status(p.path)).files.some((f) => f.status === 'U')) throw new Error('Resolve all conflicts first');
    // Only tracked files: unrelated new files must not slip into the commit.
    await git(p.path, ['add', '-u']);
    if (op === 'merge') await git(p.path, ['commit', '--no-edit']);
    else await git(p.path, [op, '--continue']);
  },
  fetch: (a, p) => reporting(a.token, (flags, opts) => online(p.path, ['fetch', ...flags, '--all', '--prune', '--tags'], opts)),
  pull: (a, p) => reporting(a.token, (flags, opts) => online(p.path, ['pull', ...flags, '--no-edit', ...(a.rebase ? ['--rebase'] : ['--no-rebase'])], opts)),
  push: (a, p) => reporting(a.token, async (flags, opts) => act.push(p.path, a.force, flags, opts, github.gitAuth(await github.projectAccount(p.path)))),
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
    await gh(p.path, ['repo', 'create', name, a.private === false ? '--public' : '--private',
      '--source=.', '--remote=origin', '--push', ...(a.description ? ['--description', String(a.description)] : [])]);
  },
  async github(a, p) {
    const list = async (args) => JSON.parse(await gh(p.path, args));
    return {
      pulls: await list(['pr', 'list', '--limit', '30', '--json', 'number,title,author,headRefName,url,isDraft,statusCheckRollup']),
      issues: await list(['issue', 'list', '--limit', '30', '--json', 'number,title,author,url']).catch(() => []),
      runs: await list(['run', 'list', '--limit', '10', '--json', 'displayTitle,status,conclusion,headBranch,url,workflowName']).catch(() => []),
    };
  },
  async createPull(a, p) {
    const title = String(a.title || '').trim();
    if (!title) throw new Error('Write a title');
    await act.push(p.path, false, [], {}, github.gitAuth(await github.projectAccount(p.path)));
    const url = await gh(p.path, ['pr', 'create', '--title', title, '--body', String(a.body || ''),
      ...(a.base ? ['--base', safeName(a.base)] : []), ...(a.draft ? ['--draft'] : [])]);
    return { url: url.trim() };
  },
  async checkoutPull(a, p) {
    const n = Number(a.number);
    if (!Number.isInteger(n) || n < 1) throw new Error('Invalid pull request');
    await gh(p.path, ['pr', 'checkout', String(n)]);
  },
  // Without a choice and without a saved default, the page is asked to show the list.
  async openEditor(a, p) {
    const id = a.app || editors.preferred()?.id;
    if (!id) return { choose: true };
    await editors.open(id, p.path);
    if (a.remember) editors.save(id);
    return {};
  },
};

// git's own wording does not say what to do about a refused sign in.
function explain(message) {
  if (/^gh is not installed/.test(message)) return 'The GitHub CLI (gh) is not installed. Open Accounts to see how to install it.';
  if (/^git is not installed/.test(message)) return 'Git is not installed. In a terminal run: sudo apt install git';
  if (/gh auth login|not logged into any/i.test(message)) return 'You are not signed in to GitHub. Open Accounts and sign in.';
  if (/dubious ownership/.test(message)) return `${message}\n\nGit does not trust this folder because another user owns it (common for Windows folders under WSL). Run the command above in a terminal, then try again.`;
  if (/Could not resolve host|Network is unreachable|Connection timed out/i.test(message)) {
    return `${message}\n\nGitHub could not be reached. Check your internet connection. On Windows, check it inside WSL too.`;
  }
  if (/could not read Username|Authentication failed|terminal prompts disabled|Repository not found/i.test(message)) {
    return `${message}\n\nGitHub did not accept the sign in. Open Accounts and add the account that can reach this repository.`;
  }
  if (/Permission denied \(publickey/i.test(message)) {
    return `${message}\n\nThis remote uses SSH and your key was refused. Add your key to GitHub, or change the remote to its https address.`;
  }
  return message;
}

async function dispatch(a) {
  try {
    return await handle(a);
  } catch (e) {
    e.message = explain(e.message);
    throw e;
  }
}

async function handle(a) {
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
