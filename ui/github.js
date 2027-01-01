'use strict';
// The clone window and the GitHub accounts window.
window.github = (() => {
  const { h, btn, pill, icon, avatar, toast, copy, sure, folderInput } = window.ui;
  const dlg = document.getElementById('dlg');

  const head = (title, close) => h('div', { class: 'modal-head' }, h('strong', {}, title), btn('✕', close, 'ghost', { title: 'Close' }));
  const list = (rpc) => rpc('accounts', { project: undefined });
  const DEVICE = 'https://github.com/login/device';
  // The plugin cannot install anything itself (it never asks for root or downloads
  // code), so it shows what to run.
  const COMMANDS = {
    linux: ['(type -p wget >/dev/null || (sudo apt update && sudo apt install wget -y)) \\',
      '&& sudo mkdir -p -m 755 /etc/apt/keyrings \\',
      '&& out=$(mktemp) && wget -nv -O$out https://cli.github.com/packages/githubcli-archive-keyring.gpg \\',
      '&& cat $out | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg > /dev/null \\',
      '&& sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \\',
      '&& sudo mkdir -p -m 755 /etc/apt/sources.list.d \\',
      '&& echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null \\',
      '&& sudo apt update \\',
      '&& sudo apt install gh -y'].join('\n'),
    mac: 'brew install gh || brew upgrade gh',
  };
  const DOCS = 'https://github.com/cli/cli#installation';

  function setup(rpc, data, again) {
    const mac = /Mac/.test(navigator.platform) && !/Win/.test(navigator.userAgent);
    const command = mac ? COMMANDS.mac : COMMANDS.linux;
    const step = (n, title, ...more) => h('li', {}, h('div', {}, title), more);
    return h('div', { class: 'setup' },
      h('strong', {}, data.installed ? `Please update the GitHub CLI yourself (you have ${data.version})` : 'Please install the GitHub CLI (gh) yourself'),
      h('div', { class: 'muted small' }, data.installed
        ? `Signing in works, but several accounts need ${data.minimum} or newer. RepoDeck cannot update it for you.`
        : 'Cloning from your list, pull requests and accounts need it. RepoDeck cannot install it for you. Commit, branches and history work without it.'),
      h('ol', {},
        step(1, mac ? 'Open Terminal.' : 'Open a terminal. On Windows, open Ubuntu (WSL), not PowerShell.'),
        step(2, 'Copy this command, paste it in the terminal and press Enter. Type your password if it asks.',
          h('pre', { class: 'command lerd-mono' }, command),
          btn('Copy command', () => copy(command), 'primary')),
        step(3, 'Come back here and press Check again.', h('div', { class: 'tools' }, btn('Check again', again),
          btn('Other systems', () => rpc('openWeb', { url: DOCS, project: undefined }).catch(() => copy(DOCS)))))));
  }

  const loading = (text) => h('div', { class: 'pad muted' }, text);

  // Resolves with { url, parent, name, account }, or null.
  function cloneDialog({ rpc, disk, parent, manage }) {
    return new Promise((resolve) => {
      let tab = 'github';
      let account = '';
      let repos = null;
      let chosen = null;
      let query = '';
      let request = 0;
      const close = (value) => { dlg.close(); resolve(value); };

      const repoBox = h('div', { class: 'repos' }, loading('Loading accounts…'));
      const accountSelect = h('select', { 'aria-label': 'Account', onchange: (e) => { account = e.target.value; loadRepos(); } });
      const filter = h('input', { placeholder: 'Filter your repositories', oninput: (e) => { query = e.target.value.toLowerCase(); fill(); } });
      const url = h('input', { placeholder: 'https://github.com/owner/repo.git', oninput: () => check() });
      const name = h('input', { placeholder: 'Same as the repository' });
      const path = h('input', { value: parent || '', placeholder: '/home/you/code', oninput: () => check() });
      const go = h('button', { type: 'submit', class: 'primary' }, 'Clone');
      const check = () => { go.disabled = !path.value.trim() || !(tab === 'github' ? chosen : url.value.trim()); };

      function fill() {
        if (!repos) return;
        const hit = repos.filter((r) => r.name.toLowerCase().includes(query));
        repoBox.replaceChildren(...(hit.length ? hit.slice(0, 300).map((r) => h('button', {
          type: 'button', class: `folder ${chosen === r ? 'row on' : ''}`, title: r.url,
          onclick: () => { chosen = r; fill(); check(); },
        }, icon(r.private ? 'lock' : 'repo'), h('span', { class: 'path' }, r.name))) : [loading('No repositories match')]));
      }
      async function loadRepos() {
        const mine = ++request;
        repos = null;
        chosen = null;
        check();
        repoBox.replaceChildren(loading('Loading repositories…'));
        try {
          const out = await rpc('repos', { account, project: undefined });
          if (mine !== request) return;
          repos = out.repos;
          fill();
        } catch (e) {
          if (mine === request) repoBox.replaceChildren(loading(e.message));
        }
      }
      async function loadAccounts() {
        try {
          const data = await list(rpc);
          if (!data.installed) return repoBox.replaceChildren(setup(rpc, data, loadAccounts));
          if (!data.accounts.length) {
            return repoBox.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'muted' }, 'Sign in to see your repositories.'),
              btn('Add GitHub account', async () => { close(null); await manage(); }, 'primary')));
          }
          account = (data.accounts.find((a) => a.active) || data.accounts[0]).name;
          accountSelect.replaceChildren(...data.accounts.map((a) => h('option', { value: a.name }, a.name)));
          accountSelect.value = account;
          loadRepos();
        } catch (e) {
          repoBox.replaceChildren(loading(e.message));
        }
      }

      const body = h('div', { class: 'modal-body' });
      const tabs = h('nav', {});
      function show(next) {
        tab = next;
        tabs.replaceChildren(btn('GitHub.com', () => show('github'), tab === 'github' ? 'on' : ''), btn('URL', () => show('url'), tab === 'url' ? 'on' : ''));
        body.replaceChildren(...(tab === 'github'
          ? [h('div', { class: 'with-button' }, accountSelect, filter, btn(icon('sync'), loadRepos, '', { title: 'Refresh the list' })), repoBox]
          : [h('label', {}, 'Repository URL', url), h('label', {}, 'Folder name (optional)', name)]),
        h('label', {}, 'Local path', folderInput(path, disk)));
        check();
      }
      const submit = (e) => {
        e.preventDefault();
        if (go.disabled) return;
        close(tab === 'github' ? { url: chosen.url, parent: path.value.trim(), name: '', account }
          : { url: url.value.trim(), parent: path.value.trim(), name: name.value.trim(), account: '' });
      };
      dlg.replaceChildren(h('form', { class: 'modal', onsubmit: submit }, head('Clone a repository', () => close(null)), tabs, body,
        h('div', { class: 'modal-foot' }, go, btn('Cancel', () => close(null)))));
      dlg.oncancel = () => resolve(null);
      show('github');
      dlg.showModal();
      loadAccounts();
    });
  }

  // Resolves when the window is closed. project is { name, account } or null.
  function accountsDialog({ rpc, project }) {
    return new Promise((resolve) => {
      let chosen = project?.account || '';
      let cancel = null;
      const body = h('div', { class: 'modal-body' });
      const close = () => { cancel?.(); dlg.close(); resolve(); };

      async function show() {
        body.replaceChildren(loading('Checking accounts…'));
        let data;
        try { data = await list(rpc); } catch (e) { return body.replaceChildren(loading(e.message)); }
        if (!data.installed) return body.replaceChildren(setup(rpc, data, show));
        const run = async (action, args, done) => {
          try { await rpc(action, args); if (done) toast(done); } catch (e) { toast(e.message, true); }
          show();
        };
        const use = (name) => run('setAccount', { name }, name ? `${project.name} now uses ${name}` : `${project.name} follows the default account`).then(() => { chosen = name; show(); });
        const multi = data.multi;
        const row = (a) => h('div', { class: 'account' }, avatar(a.name), h('strong', {}, a.name),
          a.active ? pill('default', 'ok') : null, chosen === a.name ? pill('this project', 'ac') : null, h('span', { class: 'grow' }),
          multi && project && chosen !== a.name ? btn('Use for this project', () => use(a.name)) : null,
          multi && project && chosen === a.name ? btn('Stop using here', () => use('')) : null,
          a.active || !multi ? null : btn('Make default', () => run('useAccount', { name: a.name, project: undefined }, `${a.name} is now the default`)),
          btn('Sign out', async () => {
            close();
            if (await sure(`Sign out ${a.name}?`, 'This signs the account out of the gh CLI, in your terminal too.', 'Sign out')) {
              try { await rpc('logout', { name: a.name, project: undefined }); toast('Signed out'); } catch (e) { toast(e.message, true); }
            }
          }, 'danger'));
        body.replaceChildren(...[
          h('div', { class: 'accounts' }, data.accounts.length ? data.accounts.map(row) : h('div', { class: 'muted' }, 'No GitHub account is signed in yet.')),
          !multi ? null : h('div', { class: 'muted small' }, 'The default account is the one your terminal uses too. "Use for this project" affects only this repository in RepoDeck, for https remotes and GitHub actions.'),
          multi || !data.accounts.length ? h('div', {}, btn(data.accounts.length ? '+ Add GitHub account' : 'Sign in to GitHub', signIn, 'primary')) : null,
          multi ? null : setup(rpc, data, show)].filter(Boolean));
      }

      async function signIn() {
        const token = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
        let running = true;
        const code = h('div', { class: 'device-code lerd-mono' }, '····-····');
        cancel = () => {
          if (!running) return;
          running = false;
          rpc('cancelLogin', { token, project: undefined }).catch(() => {});
        };
        const openDevicePage = async () => {
          if (/^\w{4}-\w{4}$/.test(code.textContent)) copy(code.textContent);
          try {
            await rpc('openWeb', { url: DEVICE, project: undefined });
          } catch (e) {
            toast(`${e.message}. Open ${DEVICE} yourself.`, true);
          }
        };
        body.replaceChildren(
          h('div', {}, '1. Copy this one-time code'), code,
          h('div', { class: 'tools' }, btn('Copy code', () => copy(code.textContent))),
          h('div', {}, '2. Open GitHub, sign in with the account you want to add, and paste the code'),
          h('div', { class: 'tools' }, btn('Copy code and open GitHub', openDevicePage, 'primary')),
          h('div', { class: 'muted small' }, 'To add a second account, sign out of GitHub in the browser first, or use a private window. This window updates by itself.'),
          h('div', { class: 'progress unknown' }, h('i')),
          h('div', { class: 'tools' }, btn('Cancel', () => { cancel(); show(); })));
        (async () => {
          while (running) {
            await new Promise((r) => setTimeout(r, 600));
            if (!running) break;
            const res = await rpc('progress', { token, project: undefined }).catch(() => null);
            if (running && res?.line) code.textContent = res.line;
          }
        })();
        try {
          await rpc('login', { token, project: undefined });
          if (running) toast('GitHub account added');
        } catch (e) {
          if (running) toast(e.message, true);
        }
        if (!running) return;
        running = false;
        if (dlg.open) show();
      }

      dlg.replaceChildren(h('div', { class: 'modal' }, head('GitHub accounts', close), body, h('div', { class: 'modal-foot' }, btn('Done', close))));
      dlg.oncancel = () => { cancel?.(); resolve(); };
      dlg.showModal();
      show();
    });
  }

  return { cloneDialog, accountsDialog, setup };
})();
