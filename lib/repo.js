'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./git');

// Names and revisions that reach git must never be read as options.
function safeName(value, what = 'name') {
  if (typeof value !== 'string' || !value || value.startsWith('-') || /[\0\n\r]/.test(value)) {
    throw new Error(`Invalid ${what}`);
  }
  return value;
}

async function branchName(dir, value) {
  safeName(value, 'branch name');
  await git(dir, ['check-ref-format', '--branch', value]).catch(() => {
    throw new Error(`"${value}" is not a valid branch name`);
  });
  return value;
}

// A file path from the page must stay inside the repository.
function safeFile(dir, file) {
  if (typeof file !== 'string' || !file || file.includes('\0')) throw new Error('Invalid path');
  const full = path.resolve(dir, file);
  if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('Path is outside the project');
  return file;
}

async function isRepo(dir) {
  try {
    const top = (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
    return fs.realpathSync(top) === fs.realpathSync(dir);
  } catch (e) {
    if (/dubious ownership|not installed/.test(e.message)) throw e;
    return false;
  }
}

async function gitPath(dir, name) {
  return path.resolve(dir, (await git(dir, ['rev-parse', '--git-path', name])).trim());
}

async function operation(dir) {
  const marks = [
    ['merge', 'MERGE_HEAD'], ['rebase', 'rebase-merge'], ['rebase', 'rebase-apply'],
    ['cherry-pick', 'CHERRY_PICK_HEAD'], ['revert', 'REVERT_HEAD'],
  ];
  for (const [name, mark] of marks) if (fs.existsSync(await gitPath(dir, mark))) return name;
  return '';
}

function parseStatus(out) {
  const s = { branch: '', upstream: '', ahead: 0, behind: 0, unborn: false, detached: false, files: [] };
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith('# branch.oid ')) s.unborn = line.endsWith('(initial)');
    else if (line.startsWith('# branch.head ')) {
      s.branch = line.slice(14);
      s.detached = s.branch === '(detached)';
    } else if (line.startsWith('# branch.upstream ')) s.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/);
      s.ahead = Number(m[1]);
      s.behind = Number(m[2]);
    } else if (line[0] === '1' || line[0] === '2') {
      const fields = line.split(' ');
      const xy = fields[1];
      const file = fields.slice(line[0] === '1' ? 8 : 9).join(' ');
      const entry = { path: file, status: (xy[0] !== '.' ? xy[0] : xy[1]), staged: xy[0] !== '.' };
      if (line[0] === '2') entry.from = parts[++i];
      s.files.push(entry);
    } else if (line[0] === 'u') {
      s.files.push({ path: line.split(' ').slice(10).join(' '), status: 'U', staged: false });
    } else if (line[0] === '?') {
      s.files.push({ path: line.slice(2), status: '?', staged: false });
    }
  }
  return s;
}

async function status(dir) {
  const out = await git(dir, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  const s = parseStatus(out);
  s.operation = await operation(dir);
  s.remotes = (await git(dir, ['remote'])).split('\n').filter(Boolean);
  s.lastFetch = 0;
  try { s.lastFetch = fs.statSync(await gitPath(dir, 'FETCH_HEAD')).mtimeMs; } catch {}
  return s;
}

module.exports = { safeName, branchName, safeFile, isRepo, status, parseStatus, operation };
