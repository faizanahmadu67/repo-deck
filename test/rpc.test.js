'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'repodeck-'));
process.env.LERD_PLUGIN_DATA = path.join(root, 'data');
process.env.GIT_CONFIG_GLOBAL = path.join(root, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\nname=Tester\nemail=t@example.test\n[init]\ndefaultBranch=main\n');
delete process.env.LERD_API_URL;

const { dispatch } = require('../lib/rpc');
const remote = path.join(root, 'remote.git');
const dir = path.join(root, 'my project');
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const write = (f, t) => fs.writeFileSync(path.join(dir, f), t);
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const call = (action, args = {}) => dispatch({ action, project: dir, ...args });
const changed = (text, ...words) => text.split('\n')
  .flatMap((l, i) => (/^[+-]/.test(l) && words.some((w) => l.slice(1) === w) ? [i] : []));
const commitAll = async (summary) => {
  const { status } = await call('open');
  await call('commit', { summary, files: status.files.map((f) => f.path) });
};
const lines = (n, edit = {}) => Array.from({ length: n }, (_, i) => edit[i] ?? `line ${i}`).join('\n') + '\n';

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('add folder and initialise', async () => {
  fs.mkdirSync(dir);
  sh(root, 'init', '--bare', '-q', remote);
  await dispatch({ action: 'add', path: dir });
  assert.equal((await call('open')).repo, false);
  await call('init');
  assert.equal((await call('open')).repo, true);
  assert.match(read('.gitignore'), /\.env/);
});

test('first commit leaves unticked files out', async () => {
  write('a.txt', lines(30));
  write('skip.txt', 'no\n');
  await call('commit', { summary: 'first', files: ['a.txt', '.gitignore'] });
  const { status } = await call('open');
  assert.deepEqual(status.files.map((f) => f.path), ['skip.txt']);
  fs.rmSync(path.join(dir, 'skip.txt'));
});

test('commit picked lines, with description and co-author', async () => {
  write('a.txt', lines(30, { 1: 'TOP', 28: 'BOTTOM' }));
  const d = await call('diff', { file: 'a.txt' });
  assert.equal(d.selectable, true);
  assert.equal(d.text.match(/^@@/gm).length, 2);
  await call('commit', { summary: 'only bottom', description: 'why', coauthors: ['A B <a@b.test>'], files: ['a.txt'], lines: { 'a.txt': { pick: changed(d.text, 'BOTTOM', 'line 28'), text: d.text } } });
  assert.match(sh(dir, 'show', 'HEAD:a.txt'), /BOTTOM/);
  assert.doesNotMatch(sh(dir, 'show', 'HEAD:a.txt'), /TOP/);
  assert.match(read('a.txt'), /TOP/);
  assert.match(sh(dir, 'log', '-1', '--format=%B'), /why[\s\S]*Co-authored-by: A B/);
});

test('a stale partial selection is refused', async () => {
  const text = (await call('diff', { file: 'a.txt' })).text;
  write('a.txt', read('a.txt') + 'later edit\n');
  await assert.rejects(call('commit', { summary: 'x', files: ['a.txt'], lines: { 'a.txt': { pick: [5], text } } }), /changed since/);
});

test('discard, amend, undo', async () => {
  await call('discard', { files: ['a.txt'] });
  assert.doesNotMatch(read('a.txt'), /TOP/);
  write('b.txt', 'b\n');
  await commitAll('add b');
  await call('commit', { summary: 'add b amended', amend: true, files: [] });
  assert.equal(sh(dir, 'log', '-1', '--format=%s').trim(), 'add b amended');
  assert.equal((await call('undo')).message, 'add b amended');
  assert.equal((await call('open')).status.files[0].path, 'b.txt');
  await commitAll('add b');
});

test('discard handles renamed, deleted and untracked files', async () => {
  sh(dir, 'mv', 'b.txt', 'c.txt');
  fs.rmSync(path.join(dir, 'a.txt'));
  write('new.txt', 'x\n');
  await call('discard', { files: ['c.txt', 'a.txt', 'new.txt'] });
  assert.equal((await call('open')).status.files.length, 0);
});

test('history, show, tag, revert, cherry-pick, reset', async () => {
  const log = await call('history');
  assert.equal(log[0].subject, 'add b');
  assert.equal((await call('history', { search: 'bottom' })).length, 1);
  const shown = await call('show', { hash: log[0].hash });
  assert.deepEqual(shown.files.map((f) => [f.status, f.path]), [['A', 'b.txt']]);
  assert.equal(shown.added, 1);
  assert.match((await call('commitDiff', { hash: log[0].hash, file: 'b.txt' })).text, /\+b/);
  await call('tag', { name: 'v1.0.0', hash: log[0].hash });
  assert.deepEqual((await call('branches')).tags, ['v1.0.0']);
  await call('deleteTag', { name: 'v1.0.0' });
  await call('revert', { hash: log[0].hash });
  assert.equal(fs.existsSync(path.join(dir, 'b.txt')), false);
  await call('reset', { hash: log[0].hash, hard: true });
  await call('createBranch', { name: 'pick', from: log[1].hash });
  await call('cherryPick', { hash: log[0].hash });
  assert.equal(read('b.txt'), 'b\n');
  await call('switch', { name: 'main' });
  await call('deleteBranch', { name: 'pick', force: true });
});

test('branches, compare, merge, squash, rebase, stash', async () => {
  for (const [name, mode] of [['f/merge', 'merge'], ['f/squash', 'squash'], ['f/rebase', 'rebase']]) {
    await call('createBranch', { name });
    write(`${mode}.txt`, `${mode}\n`);
    await commitAll(`work ${mode}`);
    await call('switch', { name: 'main' });
    assert.equal((await call('compare', { name })).behind.length, 1);
    await call('merge', { name, mode });
    assert.equal(read(`${mode}.txt`), `${mode}\n`);
  }
  await call('renameBranch', { name: 'f/merge', to: 'done' });
  await call('deleteBranch', { name: 'done' });
  write('b.txt', 'changed\n');
  await call('switch', { name: 'f/squash', stash: true });
  await call('switch', { name: 'main' });
  const { stashes } = await call('open');
  assert.equal(stashes.length, 1);
  assert.match((await call('stashShow', { ref: stashes[0].ref })).text, /changed/);
  await call('stashPop', { ref: stashes[0].ref });
  assert.equal(read('b.txt'), 'changed\n');
  await call('discard', { files: ['b.txt'] });
});

test('conflicts: resolve and continue, or abort', async () => {
  await call('createBranch', { name: 'other' });
  write('b.txt', 'theirs\n');
  await commitAll('theirs');
  await call('switch', { name: 'main' });
  write('b.txt', 'ours\n');
  await commitAll('ours');
  await assert.rejects(call('merge', { name: 'other' }));
  let { status } = await call('open');
  assert.equal(status.operation, 'merge');
  assert.equal(status.files[0].status, 'U');
  await assert.rejects(call('resolveFile', { file: 'b.txt' }), /markers/);
  await call('abort');
  assert.equal(read('b.txt'), 'ours\n');
  await assert.rejects(call('merge', { name: 'other' }));
  await call('resolveFile', { file: 'b.txt', side: 'theirs' });
  await call('continue');
  ({ status } = await call('open'));
  assert.equal(status.operation, '');
  assert.equal(read('b.txt'), 'theirs\n');
  await assert.rejects(call('merge', { name: 'f/squash', mode: 'rebase' })).catch(() => {});
  if ((await call('open')).status.operation) await call('abort');
});

test('remote: push, fetch, pull, clone, summary', async () => {
  await call('addRemote', { url: `file://${remote}` });
  await call('push');
  let { status } = await call('open');
  assert.equal(status.upstream, 'origin/main');
  assert.equal(status.ahead, 0);
  const parent = path.join(root, 'clones');
  fs.mkdirSync(parent);
  const { id } = await dispatch({ action: 'clone', url: `file://${remote}`, parent, name: 'copy', token: 'abc' });
  assert.deepEqual(await dispatch({ action: 'progress', token: 'abc' }), { line: '' });
  await assert.rejects(dispatch({ action: 'clone', url: `file://${remote}`, parent, name: 'other', token: '../x' }), /token/);
  fs.writeFileSync(path.join(id, 'from-clone.txt'), 'hi\n');
  await dispatch({ action: 'commit', project: id, summary: 'from clone', files: ['from-clone.txt'] });
  await dispatch({ action: 'push', project: id });
  await call('fetch');
  assert.equal((await call('open')).status.behind, 1);
  await assert.rejects(call('undo'), /already pushed/);
  await call('pull');
  assert.equal(read('from-clone.txt'), 'hi\n');
  const all = await dispatch({ action: 'projects' });
  assert.equal(all.length, 2);
  assert.ok(all.every((p) => p.repo && !p.error));
});

test('hostile input is refused', async () => {
  const hash = sh(dir, 'rev-parse', 'HEAD').trim();
  await assert.rejects(dispatch({ action: 'open', project: '/etc' }), /Unknown project/);
  await assert.rejects(dispatch({ action: 'constructor' }), /Unknown action/);
  await assert.rejects(call('diff', { file: '../../etc/passwd' }), /outside/);
  await assert.rejects(call('discard', { files: ['../x'] }), /outside/);
  await assert.rejects(call('switch', { name: '--orphan' }), /Invalid/);
  await assert.rejects(call('show', { hash: '--output=/tmp/x' }), /Invalid/);
  await assert.rejects(call('createBranch', { name: 'bad..name' }), /valid branch/);
  await assert.rejects(call('addRemote', { url: 'ext::sh -c id' }), /address/);
  await assert.rejects(call('openWeb', { url: 'file:///etc/passwd' }), /https/);
  await assert.rejects(call('stashDrop', { ref: '--all' }), /Invalid/);
  assert.equal(sh(dir, 'rev-parse', 'HEAD').trim(), hash);
});

test('bin/rpc answers JSON over stdin', () => {
  const out = spawnSync(path.join(__dirname, '../bin/rpc'), { input: '{"action":"projects"}', encoding: 'utf8' });
  assert.equal(JSON.parse(out.stdout).data.length, 2);
});

test('manifest only names files that exist, and every run is executable', () => {
  const root2 = path.join(__dirname, '..');
  const yaml = fs.readFileSync(path.join(root2, 'plugin.yaml'), 'utf8');
  for (const [, run] of yaml.matchAll(/run: (\S+)/g)) fs.accessSync(path.join(root2, run), fs.constants.X_OK);
  for (const [f] of yaml.matchAll(/(?:ui|docs|bin)\/[\w.-]+|DOCS\.md/g)) assert.ok(fs.existsSync(path.join(root2, f)), f);
});

test('a symlinked .gitignore is never written through', async () => {
  const other = path.join(root, 'linked');
  const outside = path.join(root, 'outside.txt');
  fs.mkdirSync(other);
  fs.writeFileSync(outside, 'keep\n');
  fs.symlinkSync(outside, path.join(other, '.gitignore'));
  fs.writeFileSync(path.join(other, 'x.txt'), 'x\n');
  await dispatch({ action: 'add', path: other });
  await assert.rejects(dispatch({ action: 'init', project: other }), /symlink/);
  await assert.rejects(dispatch({ action: 'ignore', project: other, file: 'x.txt' }), /symlink/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep\n');
});

test('picking lines around a missing final newline', async () => {
  const d2 = path.join(root, 'eol');
  fs.mkdirSync(d2);
  await dispatch({ action: 'add', path: d2 });
  await dispatch({ action: 'init', project: d2 });
  fs.writeFileSync(path.join(d2, 'f'), 'a\nb');
  await dispatch({ action: 'commit', project: d2, summary: 'one', files: ['f'] });
  fs.writeFileSync(path.join(d2, 'f'), 'a\nB\nc\n');
  const { text } = await dispatch({ action: 'diff', project: d2, file: 'f' });
  await dispatch({ action: 'commit', project: d2, summary: 'add c only', files: ['f'], lines: { f: { pick: changed(text, 'c'), text } } });
  assert.equal(sh(d2, 'show', 'HEAD:f'), 'a\nb\nc\n');
});

test('continue refuses conflicts and leaves new files alone', async () => {
  await call('createBranch', { name: 'clash' });
  write('b.txt', 'left\n');
  await commitAll('left');
  await call('switch', { name: 'main' });
  write('b.txt', 'right\n');
  await commitAll('right');
  await assert.rejects(call('merge', { name: 'clash' }));
  await assert.rejects(call('continue'), /Resolve all conflicts/);
  write('unrelated.txt', 'x\n');
  write('b.txt', 'both\n');
  await call('resolveFile', { file: 'b.txt' });
  await call('continue');
  assert.deepEqual((await call('open')).status.files.map((f) => f.path), ['unrelated.txt']);
  fs.rmSync(path.join(dir, 'unrelated.txt'));
});

test('a failed switch gives the stashed changes back', async () => {
  write('b.txt', 'wip\n');
  await assert.rejects(call('switch', { name: 'no-such-branch', stash: true }));
  assert.equal(read('b.txt'), 'wip\n');
  assert.equal((await call('open')).stashes.length, 0);
  await call('discard', { files: ['b.txt'] });
});

test('image preview never follows a link', async () => {
  write('pic.png', 'not really a png');
  assert.match((await call('diff', { file: 'pic.png' })).image.after, /^data:image\/png;base64,/);
  fs.rmSync(path.join(dir, 'pic.png'));
  fs.symlinkSync(path.join(root, 'gitconfig'), path.join(dir, 'pic.png'));
  assert.equal((await call('diff', { file: 'pic.png' })).image, null);
  fs.rmSync(path.join(dir, 'pic.png'));
});

test('gh account list is read, and account names cannot carry shell text', () => {
  const github = require('../lib/github');
  const out = 'github.com\n  ✓ Logged in to github.com account one (keyring)\n  - Active account: false\n  ✓ Logged in to github.com account two-2 (keyring)\n  - Active account: true\n  X Failed to log in to github.com account bad\n  - Active account: false\n';
  assert.deepEqual(github.parseAccounts(out), [{ name: 'one', active: false }, { name: 'two-2', active: true }]);
  assert.throws(() => github.gitAuth('a"; rm -rf ~; "'), /Invalid account/);
  assert.throws(() => github.accountName('--user'), /Invalid account/);
  assert.equal(github.gitAuth('').length, 2);
});

test('the chosen account stays in the repository and clears again', async () => {
  await call('setAccount', { name: 'someone' });
  assert.equal((await call('open')).account, 'someone');
  await call('push');
  await call('setAccount', { name: '' });
  assert.equal((await call('open')).account, '');
});

test('browse lists folders only', async () => {
  const out = await dispatch({ action: 'browse', path: root });
  assert.ok(out.dirs.some((d) => d.name === 'my project' && d.git));
  assert.ok(!out.dirs.some((d) => d.name === 'gitconfig'));
  await assert.rejects(dispatch({ action: 'browse', path: path.join(root, 'nope') }), /Cannot open/);
});

test('a link opens without a project, and only https', async () => {
  await assert.rejects(dispatch({ action: 'openWeb', url: 'file:///etc/passwd' }), /https/);
});

test('a new folder is made where asked, and nowhere else', async () => {
  const made = await dispatch({ action: 'mkdir', parent: root, name: 'fresh' });
  assert.ok(fs.statSync(made.path).isDirectory());
  await assert.rejects(dispatch({ action: 'mkdir', parent: root, name: 'fresh' }), /already exists/);
  for (const name of ['', '..', 'a/b', '../x']) await assert.rejects(dispatch({ action: 'mkdir', parent: root, name }), /without slashes/);
  await assert.rejects(dispatch({ action: 'mkdir', parent: 'relative', name: 'x' }), /Choose where/);
});

test('gh versions are read, and old ones are told apart', () => {
  const github = require('../lib/github');
  const old = github.parseVersion('gh version 2.4.0+dfsg1 (2022-03-23 Ubuntu 2.4.0+dfsg1-2)\n');
  assert.deepEqual(old, [2, 4, 0]);
  assert.equal(github.atLeast(old, '2.40'), false);
  assert.equal(github.atLeast(github.parseVersion('gh version 2.103.3 (2026-10-26)'), '2.40'), true);
  assert.equal(github.gitAuth('')[1].includes('auth git-credential'), true);
});

test('common failures say what to do', () => {
  const run = (PATH, body) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '../bin/rpc')], { input: body, encoding: 'utf8', env: { ...process.env, PATH } }).stdout);
  const empty = fs.mkdtempSync(path.join(root, 'nopath-'));
  assert.match(run(empty, '{"action":"repos"}').error, /not installed\. Open Accounts/);
  assert.match(run(empty, JSON.stringify({ action: 'open', project: dir })).error, /sudo apt install git/);
});

test('installed applications are listed per system, and given the folder', () => {
  const editors = require('../lib/editors');
  const base = fs.mkdtempSync(path.join(root, 'apps-'));
  const put = (f, t = '') => { const p = path.join(base, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); };
  put('linux/code.desktop', '[Desktop Entry]\nType=Application\nName=Visual Studio Code\nExec="/usr/share/code/code" --new-window %F\n[Desktop Action x]\nExec=other\n');
  put('linux/calc.desktop', '[Desktop Entry]\nType=Application\nName=Calculator\nExec=calc\n');
  put('linux/hidden.desktop', '[Desktop Entry]\nType=Application\nName=Hidden\nExec=x\nNoDisplay=true\n');
  const linux = editors.listLinux([path.join(base, 'linux')]);
  assert.deepEqual(linux.map((a) => [a.name, a.editor]), [['Visual Studio Code', true], ['Calculator', false]]);
  assert.deepEqual(editors.execArgs(linux[0].exec, '/p q'), ['/usr/share/code/code', '--new-window', '/p q']);
  assert.deepEqual(editors.execArgs('env A="b c" app %%', '/x'), ['env', 'A=b c', 'app', '%', '/x']);

  put('mac/PhpStorm.app/x');
  put('mac/Utilities/Terminal.app/x');
  assert.deepEqual(editors.listMac([path.join(base, 'mac')]).map((a) => a.name), ['PhpStorm', 'Terminal']);

  put('win/JetBrains/PhpStorm 2026.lnk');
  put('win/Git/Uninstall Git.lnk');
  put('win/Paint.lnk');
  assert.deepEqual(editors.listWindows([path.join(base, 'win')]).map((a) => a.name), ['PhpStorm 2026', 'Paint']);
  const where = { distro: 'Ubuntu', folder: '/home/a/p', unc: '\\\\wsl.localhost\\Ubuntu\\home\\a\\p' };
  assert.deepEqual(editors.windowsArgs('C:\\Program Files\\VS\\Code.exe', where), ['--remote', 'wsl+Ubuntu', '/home/a/p']);
  assert.deepEqual(editors.windowsArgs('C:\\x\\phpstorm64.exe', where), [where.unc]);
  assert.throws(() => editors.save('/bin/sh'), /no longer installed/);
});
