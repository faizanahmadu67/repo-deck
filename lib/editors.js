'use strict';
// The applications installed on this computer, for "Open in editor".
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('./git');
const projects = require('./projects');
const { start, isWsl } = require('./actions');

// Names that mean a code editor. These are listed first.
const EDITOR = /\b(code|vscodium|codium|cursor|windsurf|zed|sublime|phpstorm|webstorm|pycharm|intellij|rider|goland|clion|rubymine|datagrip|android studio|visual studio|xcode|fleet|atom|notepad\+\+|nova|textmate|bbedit|antigravity|kate|gedit|geany|text editor|neovide|lapce|emacs)\b/i;
const NOT_APPS = /uninstall|\bhelp\b|read ?me|documentation|website|release notes|license/i;

const entries = (dir) => {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
};
const sorted = (apps) => {
  const seen = new Set();
  return apps.filter((a) => !seen.has(a.name.toLowerCase()) && seen.add(a.name.toLowerCase()))
    .sort((a, b) => Number(b.editor) - Number(a.editor) || a.name.localeCompare(b.name));
};

/* ---------- Linux: .desktop files ---------- */

function parseDesktop(text) {
  const out = {};
  let inside = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('[')) inside = line.trim() === '[Desktop Entry]';
    else if (inside) {
      const at = line.indexOf('=');
      if (at > 0) out[line.slice(0, at).trim()] ??= line.slice(at + 1).trim();
    }
  }
  return out;
}

// An Exec line as a program and its arguments, with the folder where a file would go.
function execArgs(exec, folder) {
  const words = [];
  let word = '';
  let quoted = false;
  let any = false;
  for (let i = 0; i < exec.length; i++) {
    const c = exec[i];
    if (c === '\\' && quoted && i + 1 < exec.length) word += exec[++i];
    else if (c === '"') { quoted = !quoted; any = true; }
    else if (c === ' ' && !quoted) {
      if (word || any) words.push(word);
      word = '';
      any = false;
    } else word += c;
  }
  if (word || any) words.push(word);
  let placed = false;
  const args = words.flatMap((w) => {
    if (/^%[fFuU]$/.test(w)) { placed = true; return [folder]; }
    if (/^%[a-zA-Z]$/.test(w)) return [];
    return [w.replace(/%%/g, '%')];
  });
  return placed ? args : [...args, folder];
}

function linuxDirs() {
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
  const shared = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':');
  return [...new Set([data, ...shared, '/usr/share', '/var/lib/snapd/desktop', '/var/lib/flatpak/exports/share',
    path.join(data, 'flatpak/exports/share')].filter(Boolean).map((d) => path.join(d, 'applications')))];
}

function listLinux(dirs = linuxDirs()) {
  const ids = new Set();
  const apps = [];
  for (const dir of dirs) {
    for (const e of entries(dir)) {
      // The first folder wins, which is how a person's own entry replaces the system one.
      if (!e.name.endsWith('.desktop') || ids.has(e.name)) continue;
      ids.add(e.name);
      let d;
      try { d = parseDesktop(fs.readFileSync(path.join(dir, e.name), 'utf8')); } catch { continue; }
      if (d.Type !== 'Application' || !d.Name || !d.Exec || d.NoDisplay === 'true' || d.Hidden === 'true' || d.Terminal === 'true') continue;
      apps.push({ id: path.join(dir, e.name), name: d.Name, exec: d.Exec,
        editor: EDITOR.test(d.Name) || /(^|;)(IDE|TextEditor)(;|$)/.test(d.Categories || '') });
    }
  }
  return sorted(apps);
}

/* ---------- macOS: .app folders ---------- */

function listMac(dirs = ['/Applications', path.join(os.homedir(), 'Applications'), '/System/Applications']) {
  const apps = [];
  const look = (dir, depth) => {
    for (const e of entries(dir)) {
      const full = path.join(dir, e.name);
      if (e.name.endsWith('.app')) {
        const name = e.name.slice(0, -4);
        apps.push({ id: full, name, editor: EDITOR.test(name) });
      } else if (depth && e.isDirectory()) look(full, depth - 1);
    }
  };
  for (const dir of dirs) look(dir, 1);
  return sorted(apps);
}

/* ---------- Windows, seen from WSL: Start menu shortcuts ---------- */

function windowsMenus(drive = '/mnt/c') {
  const menu = 'Microsoft/Windows/Start Menu/Programs';
  return [...entries(path.join(drive, 'Users')).map((u) => path.join(drive, 'Users', u.name, 'AppData/Roaming', menu)),
    path.join(drive, 'ProgramData', menu)];
}

function listWindows(dirs = windowsMenus()) {
  const apps = [];
  const look = (dir, depth) => {
    for (const e of entries(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth) look(full, depth - 1); }
      else if (/\.lnk$/i.test(e.name)) {
        const name = e.name.slice(0, -4);
        if (!NOT_APPS.test(name)) apps.push({ id: full, name, editor: EDITOR.test(name) });
      }
    }
  };
  for (const dir of dirs) look(dir, 3);
  return sorted(apps);
}

// How each kind of Windows program is given a folder that lives inside WSL.
function windowsArgs(exe, { distro, folder, unc }) {
  const name = exe.split(/[\\/]/).pop().toLowerCase();
  // VS Code and its relatives work properly only through their WSL remote.
  if (/^(code|code - insiders|codium|vscodium|cursor|windsurf|antigravity)\.exe$/.test(name)) return ['--remote', `wsl+${distro}`, folder];
  return [unc];
}

const POWERSHELL = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';

// The program a shortcut points at. The path travels as base64 so no character in it is read as script.
async function shortcutTarget(lnk) {
  const win = (await run('wslpath', ['-w', lnk])).trim();
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(win, 'utf8').toString('base64')}'));(New-Object -ComObject WScript.Shell).CreateShortcut($p).TargetPath`;
  const shell = fs.existsSync(POWERSHELL) ? POWERSHELL : 'powershell.exe';
  return (await run(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')])).trim();
}

async function openWindows(app, folder) {
  const target = await shortcutTarget(app.id);
  if (!/\.exe$/i.test(target)) throw new Error(`${app.name} cannot be opened from here. Pick another application.`);
  const exe = (await run('wslpath', ['-u', target])).trim();
  const unc = (await run('wslpath', ['-w', folder])).trim();
  // \\wsl.localhost\Ubuntu\ names the distribution when the service has no WSL_DISTRO_NAME.
  const distro = process.env.WSL_DISTRO_NAME || (await run('wslpath', ['-w', '/'])).trim().split('\\').filter(Boolean)[1];
  await start(exe, windowsArgs(target, { distro, folder, unc }), true);
}

/* ---------- common ---------- */

const system = () => (process.platform === 'darwin' ? 'mac' : isWsl() ? 'windows' : 'linux');
const LISTS = { linux: listLinux, mac: listMac, windows: listWindows };
const list = () => LISTS[system()]();

const store = () => path.join(projects.dataDir(), 'editor.json');
// Lerd's own editor setting, used through `lerd code`.
const LERD = { id: 'lerd', name: 'Lerd’s editor' };

function preferred() {
  try {
    const saved = JSON.parse(fs.readFileSync(store(), 'utf8'));
    if (saved.id === LERD.id) return LERD;
    return list().find((a) => a.id === saved.id) || null;
  } catch {
    return null;
  }
}

// Only an application from the list can be started, whatever the page sends.
function find(id) {
  const app = id === LERD.id ? LERD : list().find((a) => a.id === id);
  if (!app) throw new Error('That application is no longer installed. Choose another.');
  return app;
}

const save = (id) => {
  if (!id) return fs.rmSync(store(), { force: true });
  fs.writeFileSync(store(), JSON.stringify({ id: find(id).id }));
};

async function open(id, folder) {
  const app = find(id);
  if (app.id === LERD.id) return run(process.env.LERD_BIN || 'lerd', ['code'], { cwd: folder });
  if (system() === 'mac') return start('open', ['-a', app.id, folder]);
  if (system() === 'windows') return openWindows(app, folder);
  const [cmd, ...args] = execArgs(app.exec, folder);
  return start(cmd, args, true);
}

module.exports = { list, open, save, preferred, parseDesktop, execArgs, listLinux, listMac, listWindows, windowsArgs };
