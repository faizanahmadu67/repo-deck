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

// Several accounts (auth token, switch and logout by user) arrived in this release.
const MINIMUM = '2.40';
const parseVersion = (text) => text.match(/gh version (\d+)\.(\d+)(?:\.(\d+))?/)?.slice(1).map((n) => Number(n || 0)) || [0, 0, 0];
const atLeast = ([major, minor], want) => {
  const [a, b] = want.split('.').map(Number);
  return major > a || (major === a && minor >= b);
};

// Which gh is here. The page offers setup help when it is missing or old.
async function tool() {
  try {
    const version = parseVersion(await run('gh', ['--version']));
    return { installed: true, version: version.join('.'), multi: atLeast(version, MINIMUM), minimum: MINIMUM };
  } catch (e) {
    if (e.message.endsWith('not installed')) return { installed: false, version: '', multi: false, minimum: MINIMUM };
    throw e;
  }
}

async function accounts() {
  const info = await tool();
  if (!info.installed) return { ...info, accounts: [] };
  // Older releases print the status on stderr.
  const out = await run('gh', ['auth', 'status', ...host], { ok: [0, 1], both: true });
  return { ...info, accounts: parseAccounts(out) };
}

// The environment that makes gh act as one account without changing which one is active.
async function env(account) {
  if (!account || !(await tool()).multi) return undefined;
  const token = (await run('gh', ['auth', 'token', ...host, '--user', accountName(account)])).trim();
  return { GH_TOKEN: token };
}

// Lets a git started by gh (publish, pr checkout) sign in to GitHub through gh.
const GIT_HELPER = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `credential.https://${HOST}.helper`, GIT_CONFIG_VALUE_0: '!gh auth git-credential' };

const gh = async (args, { cwd, account } = {}) => run('gh', args, { cwd, env: { ...GIT_HELPER, ...(await env(account)) } });

// git arguments that make https access to GitHub use one account. git asks gh
// for the token at the moment it needs it.
function gitAuth(account) {
  const key = `credential.https://${HOST}.helper`;
  // With no account chosen, gh is only a fallback: helpers already set up answer
  // first. Without it a machine that just signed in cannot push or pull.
  if (!account) return ['-c', `${key}=!f() { command -v gh >/dev/null && gh auth git-credential "$@"; }; f`];
  const name = accountName(account);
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
const logout = async (name) => {
  const user = (await tool()).multi ? ['--user', accountName(name)] : [];
  // Old releases ask for confirmation and take it from stdin.
  return run('gh', ['auth', 'logout', ...host, ...user], { input: 'y\n' });
};

// Signs one more account in with GitHub's device flow. onCode gets the one-time
// code to type at github.com; the person authorises in their own browser.
async function login({ onCode, cancelled }) {
  // Not every release knows this flag, and an unknown one stops the sign in.
  const help = await run('gh', ['auth', 'login', '--help'], { both: true }).catch(() => '');
  const skipKey = help.includes('--skip-ssh-key') ? ['--skip-ssh-key'] : [];
  const before = (await accounts()).accounts.find((a) => a.active)?.name;
  await new Promise((resolve, reject) => {
    let output = '';
    let timer = null;
    const child = execFile('gh', ['auth', 'login', ...host, '--web', '--git-protocol', 'https', ...skipKey], {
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
  if (before && (await tool()).multi) await use(before);
}

module.exports = { tool, parseVersion, atLeast, accounts, parseAccounts, accountName, env, gh, gitAuth, projectAccount, setProjectAccount, repositories, use, logout, login };
