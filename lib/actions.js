'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { git, run } = require('./git');
const repo = require('./repo');
const projects = require('./projects');

const { safeName, safeFile, branchName } = repo;
const MAX = 400 * 1024;
const clip = (t) => (t.length > MAX ? { text: t.slice(0, MAX), truncated: true } : { text: t, truncated: false });
const files = (dir, list) => {
  if (!Array.isArray(list) || !list.length) throw new Error('Choose at least one file');
  return list.map((f) => safeFile(dir, f));
};
const hasHead = (dir) => git(dir, ['rev-parse', '-q', '--verify', 'HEAD']).then(() => true, () => false);
const literal = ['--literal-pathspecs'];

const IMAGES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
const IMAGE_MAX = 1024 * 1024;
const dataUrl = (type, buf) => `data:${type};base64,${buf.toString('base64')}`;

// Before and after pictures. Links are never followed, so only the repository's own bytes are shown.
async function imagePair(dir, file, from, unborn) {
  const type = IMAGES[path.extname(file).slice(1).toLowerCase()];
  if (!type) return null;
  let before = '';
  let after = '';
  if (!unborn) {
    const blob = `HEAD:${from || file}`;
    const size = await git(dir, ['cat-file', '-s', blob]).then(Number, () => -1);
    if (size >= 0 && size <= IMAGE_MAX) before = dataUrl(type, await git(dir, ['cat-file', 'blob', blob], { encoding: 'buffer' }));
  }
  const full = path.join(dir, file);
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (stat?.isFile() && stat.size <= IMAGE_MAX && fs.realpathSync(full).startsWith(fs.realpathSync(dir) + path.sep)) {
    after = dataUrl(type, fs.readFileSync(full));
  }
  return before || after ? { before, after } : null;
}

async function diffFile(dir, file, { ignoreSpace = false } = {}) {
  safeFile(dir, file);
  const s = await repo.status(dir);
  const entry = s.files.find((f) => f.path === file);
  if (!entry) return { text: '', truncated: false, selectable: false };
  const image = await imagePair(dir, file, entry.from, s.unborn);
  if (entry.status === '?') {
    const out = await git(dir, ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--', '/dev/null', file], { ok: [0, 1] });
    return { ...clip(out), selectable: false, image };
  }
  const base = s.unborn ? ['--cached'] : ['HEAD'];
  const paths = entry.from ? [entry.from, file] : [file];
  const out = await git(dir, [...literal, 'diff', '--no-ext-diff', '--no-textconv', '-M', ...(ignoreSpace ? ['-w'] : []), ...base, '--', ...paths]);
  const selectable = !ignoreSpace && !s.unborn && entry.status === 'M' && out.length <= MAX && out.includes('\n@@');
  return { ...clip(out), selectable, image };
}

// Builds a patch holding only the picked lines of a one file diff. pick holds line
// numbers within that diff. An unpicked removal stays as context, an unpicked
// addition is left out.
function buildPatch(diff, pick) {
  const lines = diff.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const head = [];
  const hunks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('@@')) hunks.push({ header: line, body: [], changed: false });
    else if (!hunks.length) head.push(line);
    else if (line[0] !== '\\') {
      const hunk = hunks[hunks.length - 1];
      const noEol = lines[i + 1]?.startsWith('\\') ? lines[i + 1] : null;
      const chosen = pick.has(i);
      if (line[0] === ' ' || line === '') hunk.body.push({ text: line, noEol });
      else if (chosen) { hunk.body.push({ text: line, noEol }); hunk.changed = true; }
      else if (line[0] === '-') hunk.body.push({ text: ` ${line.slice(1)}`, noEol });
    }
  }
  const out = hunks.filter((h) => h.changed).flatMap((h) => [h.header, ...h.body.flatMap((l, i) => {
    if (!l.noEol) return [l.text];
    // Lines added after an old last line need that line to end in a newline.
    const grows = l.text[0] === ' ' && h.body.slice(i + 1).some((x) => x.text[0] === '+');
    return grows ? [`-${l.text.slice(1)}`, l.noEol, `+${l.text.slice(1)}`] : [l.text, l.noEol];
  })]);
  return out.length ? [...head, ...out].join('\n') + '\n' : '';
}

async function commit(dir, a) {
  const summary = String(a.summary || '').trim();
  if (!summary) throw new Error('Write a commit summary');
  let message = summary;
  if (String(a.description || '').trim()) message += `\n\n${String(a.description).trim()}`;
  const co = (a.coauthors || []).map((c) => String(c).trim()).filter(Boolean);
  if (co.some((c) => !/^[^<>\n]+<[^<>\s]+@[^<>\s]+>$/.test(c))) throw new Error('Co-author format: Name <email>');
  if (co.length) message += `\n\n${co.map((c) => `Co-authored-by: ${c}`).join('\n')}`;

  const state = await repo.status(dir);
  const flags = a.amend ? ['--amend'] : [];
  if (state.operation) {
    // Finishing a merge or similar takes everything that was resolved.
    if (state.files.some((f) => f.status === 'U')) throw new Error('Resolve all conflicts first');
    await git(dir, ['add', '-u']);
    return git(dir, ['commit', '-F', '-', ...flags], { input: message });
  }
  const picked = a.files || [];
  const partial = a.lines || {};
  const whole = picked.filter((f) => !partial[f]);
  if (!picked.length && !a.amend) throw new Error('Choose at least one file');

  for (const [file, part] of Object.entries(partial)) {
    safeFile(dir, file);
    if (picked.includes(file) && (await diffFile(dir, file)).text !== part.text) {
      throw new Error(`${file} changed since you selected parts of it. Refresh and select again.`);
    }
  }

  // The index is rebuilt from the selection, so unticked files stay out.
  if (!state.unborn) await git(dir, ['reset', '-q']);
  else await git(dir, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '.']);
  if (whole.length) {
    const paths = whole.flatMap((f) => {
      safeFile(dir, f);
      const from = state.files.find((e) => e.path === f)?.from;
      return from ? [from, f] : [f];
    });
    await git(dir, [...literal, 'add', '-A', '--', ...paths]);
  }
  for (const [file, { pick }] of Object.entries(partial)) {
    if (!picked.includes(file)) continue;
    safeFile(dir, file);
    const diff = await git(dir, [...literal, 'diff', '--no-ext-diff', '--no-textconv', '--', file]);
    const patch = buildPatch(diff, new Set(pick));
    if (!patch) continue;
    await git(dir, ['apply', '--cached', '--recount', '--whitespace=nowarn', '-'], { input: patch });
  }
  return git(dir, ['commit', '-F', '-', ...flags], { input: message });
}

async function discard(dir, list) {
  const state = await repo.status(dir);
  for (const file of files(dir, list)) {
    const entry = state.files.find((f) => f.path === file);
    if (!entry) continue;
    if (entry.status === '?') {
      fs.rmSync(path.join(dir, file), { force: true });
    } else if (entry.status === 'A' || state.unborn) {
      await git(dir, [...literal, 'rm', '-q', '-f', '--', file]);
    } else if (entry.from) {
      await git(dir, [...literal, 'reset', '-q', 'HEAD', '--', entry.from, file]);
      await git(dir, [...literal, 'checkout', '-q', 'HEAD', '--', entry.from]);
      fs.rmSync(path.join(dir, file), { force: true });
    } else {
      await git(dir, [...literal, 'checkout', '-q', 'HEAD', '--', file]);
    }
  }
}

async function history(dir, a) {
  if (!(await hasHead(dir))) return [];
  const args = ['log', '--max-count=100', `--skip=${Number(a.skip) || 0}`, '--date=iso-strict',
    '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%D%x1f%s%x1e'];
  if (a.search) args.push('-i', '--fixed-strings', `--grep=${a.search}`);
  if (a.range) args.push(safeName(a.range, 'range'));
  args.push('--');
  return (await git(dir, args)).split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [hash, short, author, email, date, refs, subject] = r.split('\x1f');
    return { hash, short, author, email, date, refs: refs ? refs.split(', ') : [], subject };
  });
}

const showArgs = ['show', '--format=', '--no-ext-diff', '--no-textconv', '-M', '--diff-merges=first-parent'];

async function show(dir, hash) {
  safeName(hash, 'commit');
  const body = (await git(dir, ['show', '-s', '--format=%B', hash, '--'])).trim();
  const parts = (await git(dir, [...showArgs, '--name-status', '-z', hash, '--'])).split('\0').filter(Boolean);
  const list = [];
  for (let i = 0; i < parts.length;) {
    const status = parts[i++][0];
    const from = status === 'R' || status === 'C' ? parts[i++] : undefined;
    list.push({ status, from, path: parts[i++] });
  }
  let added = 0;
  let deleted = 0;
  for (const line of (await git(dir, [...showArgs, '--numstat', hash, '--'])).split('\n')) {
    const [a, d] = line.split('\t');
    added += Number(a) || 0;
    deleted += Number(d) || 0;
  }
  return { body, files: list, added, deleted };
}

async function commitDiff(dir, { hash, file, from, ignoreSpace }) {
  safeName(hash, 'commit');
  const paths = [from, file].filter(Boolean).map((f) => safeFile(dir, f));
  if (!paths.length) throw new Error('Invalid path');
  return clip(await git(dir, [...literal, ...showArgs, ...(ignoreSpace ? ['-w'] : []), hash, '--', ...paths]));
}

async function branches(dir) {
  const out = await git(dir, ['for-each-ref', '--sort=-committerdate',
    '--format=%(refname)%1f%(HEAD)%1f%(upstream:short)%1f%(committerdate:iso-strict)', 'refs/heads', 'refs/remotes']);
  const list = out.split('\n').filter(Boolean).map((line) => {
    const [ref, head, upstream, date] = line.split('\x1f');
    const remote = ref.startsWith('refs/remotes/');
    return { name: ref.replace(/^refs\/(heads|remotes)\//, ''), current: head === '*', remote, upstream, date };
  }).filter((b) => !(b.remote && b.name.endsWith('/HEAD')));
  const tags = (await git(dir, ['tag', '--sort=-creatordate'])).split('\n').filter(Boolean);
  return { list, tags };
}

async function stashes(dir) {
  const out = await git(dir, ['stash', 'list', '--format=%gd%x1f%s%x1f%cI']);
  return out.split('\n').filter(Boolean).map((l) => {
    const [ref, subject, date] = l.split('\x1f');
    return { ref, subject, date };
  });
}
const stashRef = (ref) => {
  if (!/^stash@\{\d+\}$/.test(ref)) throw new Error('Invalid stash');
  return ref;
};

async function push(dir, force, flags = [], opts = {}, auth = []) {
  const s = await repo.status(dir);
  if (s.detached) throw new Error('Check out a branch before pushing');
  const args = ['push', ...flags, '--follow-tags'];
  if (force) args.push('--force-with-lease');
  if (!s.upstream) {
    const remote = s.remotes.includes('origin') ? 'origin' : s.remotes[0];
    if (!remote) throw new Error('Add a remote or publish to GitHub first');
    args.push('-u', remote, s.branch);
  }
  await git(dir, [...auth, ...args], opts);
}

// Opens a link or a folder in the desktop the person is sitting at.
async function openExternal(target) {
  if (process.platform === 'darwin') return start('open', [target]);
  if (!isWsl()) return start('xdg-open', [target]);
  // Under WSL the desktop is Windows. A service there may lack the Windows PATH.
  const explorer = fs.existsSync('/mnt/c/Windows/explorer.exe') ? '/mnt/c/Windows/explorer.exe' : 'explorer.exe';
  const windows = /^https:/.test(target) ? target : (await run('wslpath', ['-w', target])).trim();
  // explorer.exe answers with 1 even when it worked.
  return start(explorer, [windows], true);
}

const cloneUrl = (url) => {
  safeName(url, 'URL');
  if (!/^(https:\/\/|ssh:\/\/|git@[\w.-]+:|file:\/\/)/.test(url)) {
    throw new Error('Use an https://, ssh:// or git@host: address');
  }
  return url;
};

function webUrl(remote) {
  let m = remote.match(/^git@([\w.-]+):(.+?)(\.git)?$/);
  if (m) return `https://${m[1]}/${m[2]}`;
  m = remote.match(/^(?:https|ssh):\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)(\.git)?\/?$/);
  return m ? `https://${m[1]}/${m[2]}` : '';
}

// A browser or file manager started this way may stay open for hours, so the
// request only waits long enough to hear that it could not be started.
const isWsl = () => process.platform === 'linux' && /microsoft/i.test(os.release());

function start(cmd, args, anyExit) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    const settled = (error) => {
      clearTimeout(timer);
      child.unref();
      if (error) reject(new Error(error));
      else resolve();
    };
    const timer = setTimeout(() => settled(), 3000);
    child.on('error', () => settled(`${cmd} is not installed`));
    child.on('exit', (code) => settled(code && !anyExit ? `${cmd} could not open ${args[0]}` : ''));
  });
}


module.exports = {
  diffFile, buildPatch, commit, discard, history, show, commitDiff, branches, stashes, stashRef, push,
  cloneUrl, webUrl, openExternal, start, isWsl, hasHead, files, projects, branchName,
};
