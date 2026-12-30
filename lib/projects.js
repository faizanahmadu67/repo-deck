'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./git');
const repo = require('./repo');

const dataDir = () => {
  const dir = process.env.LERD_PLUGIN_DATA;
  if (!dir) throw new Error('LERD_PLUGIN_DATA is not set');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const storeFile = () => path.join(dataDir(), 'projects.json');

function extra() {
  try { return JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch { return []; }
}
function save(list) {
  fs.writeFileSync(storeFile(), JSON.stringify(list, null, 2), { mode: 0o600 });
}

async function lerdSites() {
  const { LERD_API_URL: url, LERD_API_TOKEN: token } = process.env;
  if (!url || !token) return [];
  const res = await fetch(`${url}/api/sites`, { headers: { 'X-Lerd-Plugin-Token': token } });
  if (!res.ok) throw new Error(`Lerd answered ${res.status} for the site list`);
  const body = await res.json();
  return (Array.isArray(body) ? body : body.sites || [])
    .flatMap((s) => [
      { name: s.name, path: s.path, domain: s.domain || '', lerd: true },
      // Each git worktree is its own checkout, with its own branch and changes.
      ...(s.worktrees || []).map((w) => ({ name: `${s.name} (${w.branch})`, path: w.path, domain: w.domain || '', lerd: true })),
    ])
    .filter((s) => s.path);
}

async function all() {
  const seen = new Set();
  const out = [];
  for (const p of [...(await lerdSites()), ...extra().map((e) => ({ ...e, lerd: false }))]) {
    const key = path.resolve(p.path);
    if (seen.has(key) || !fs.existsSync(key)) continue;
    seen.add(key);
    out.push({ ...p, path: key });
  }
  return out;
}

// Only folders Lerd knows or the user added are ever operated on.
async function resolve(id) {
  const list = await all();
  const found = list.find((p) => p.path === id) || list.find((p) => p.name === id);
  if (!found) throw new Error('Unknown project');
  return found;
}

function add(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('Give the full path of a folder');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('That folder does not exist');
  const full = path.resolve(dir);
  const list = extra();
  if (!list.some((p) => p.path === full)) save([...list, { name: path.basename(full), path: full, domain: '' }]);
  return full;
}

const remove = (dir) => save(extra().filter((p) => p.path !== dir));

async function summary(p) {
  const base = { ...p, repo: false };
  try {
    if (!(await repo.isRepo(p.path))) return base;
    const s = await repo.status(p.path);
    let last = null;
    if (!s.unborn) {
      const [subject, when] = (await git(p.path, ['log', '-1', '--format=%s%x00%ct'])).trim().split('\0');
      last = { subject, when: Number(when) * 1000 };
    }
    return {
      ...base, repo: true, branch: s.branch, upstream: s.upstream, ahead: s.ahead, behind: s.behind,
      changes: s.files.length, remote: s.remotes.length > 0, operation: s.operation, last,
    };
  } catch (e) {
    return { ...base, repo: true, error: e.message };
  }
}

module.exports = { all, resolve, add, remove, summary, dataDir };
