'use strict';
// GitHub accounts, through the gh CLI. gh keeps the tokens; the plugin never
// stores one and never sends one to the page.
const { execFile } = require('node:child_process');
const { git, run } = require('./git');

const HOST = 'github.com';
const host = ['--hostname', HOST];

// Goes into a shell snippet below, so nothing but a GitHub login is accepted.
function accountName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(name)) throw new Error('Invalid account');
  return name;
}

function parseAccounts(text) {
  const list = [];
  let last = null;
  for (const line of text.split('\n')) {
    const found = line.match(/Logged in to github\.com (?:account|as) (\S+)/);
    if (found) list.push((last = { name: found[1], active: false }));
    else if (/Failed to log in|Timeout trying to log in/.test(line)) last = null;
    else if (last && /Active account: true/.test(line)) last.active = true;
  }
  if (list.length === 1) list[0].active = true;
  return list;
}

async function accounts() {
  try {
    const out = await run('gh', ['auth', 'status', ...host], { ok: [0, 1] });
    return { installed: true, accounts: parseAccounts(out) };
  } catch (e) {
    if (e.message.endsWith('not installed')) return { installed: false, accounts: [] };
    throw e;
  }
}

// The environment that makes gh act as one account without changing which one is active.
async function env(account) {
  if (!account) return undefined;
  const token = (await run('gh', ['auth', 'token', ...host, '--user', accountName(account)])).trim();
  return { GH_TOKEN: token };
}

const gh = async (args, { cwd, account } = {}) => run('gh', args, { cwd, env: await env(account) });

// git arguments that make https access to GitHub use one account. git asks gh
// for the token at the moment it needs it.
function gitAuth(account) {
  if (!account) return [];
  const name = accountName(account);
  const key = `credential.https://${HOST}.helper`;
  const helper = `!f() { test "$1" = get && echo username=x-access-token && echo "password=$(gh auth token --hostname ${HOST} --user ${name})"; }; f`;
  return ['-c', `${key}=`, '-c', `${key}=${helper}`];
}

// The account chosen for one repository, kept in its own git config.
const KEY = 'repodeck.account';
async function projectAccount(dir) {
  const name = (await git(dir, ['config', '--local', '--get', KEY], { ok: [0, 1] })).trim();
  return name ? accountName(name) : '';
}
async function setProjectAccount(dir, name) {
  if (name) await git(dir, ['config', '--local', KEY, accountName(name)]);
  else await git(dir, ['config', '--local', '--unset-all', KEY], { ok: [0, 5] });
}

async function repositories(account) {
  const out = await gh(['api', '--paginate', 'user/repos?per_page=100&sort=full_name&affiliation=owner,collaborator,organization_member',
    '--jq', '.[] | [.full_name, .private, .clone_url] | @tsv'], { account });
  return out.split('\n').filter(Boolean).map((line) => {
    const [name, isPrivate, url] = line.split('\t');
    return { name, private: isPrivate === 'true', url };
  });
}

const use = (name) => run('gh', ['auth', 'switch', ...host, '--user', accountName(name)]);
const logout = (name) => run('gh', ['auth', 'logout', ...host, '--user', accountName(name)]);

// Signs one more account in with GitHub's device flow. onCode gets the one-time
// code to type at github.com; the person authorises in their own browser.
async function login({ onCode, cancelled }) {
  const before = (await accounts()).accounts.find((a) => a.active)?.name;
  await new Promise((resolve, reject) => {
    let output = '';
    let timer = null;
    const child = execFile('gh', ['auth', 'login', ...host, '--web', '--git-protocol', 'https', '--skip-ssh-key'], {
      // The page offers the link, so gh must not open a browser of its own.
      env: { ...process.env, GH_BROWSER: 'true', LC_ALL: 'C' },
      timeout: 9 * 60 * 1000,
    }, (err) => {
      clearInterval(timer);
      if (cancelled()) return reject(new Error('Sign in cancelled'));
      if (!err) return resolve();
      if (err.code === 'ENOENT') return reject(new Error('GitHub CLI (gh) is not installed'));
      reject(new Error(err.killed ? 'The sign in code expired. Try again.' : output.trim() || err.message));
    });
    const read = (chunk) => {
      output += chunk;
      const code = output.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);
      if (code) onCode(code[0]);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.stdin.end();
    timer = setInterval(() => { if (cancelled()) child.kill(); }, 300);
  });
  // gh makes the newest account active; a terminal should keep the one it had.
  if (before) await use(before);
}

module.exports = { accounts, parseAccounts, accountName, env, gh, gitAuth, projectAccount, setProjectAccount, repositories, use, logout, login };
