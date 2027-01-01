'use strict';
const { execFile } = require('node:child_process');

// Arguments are always passed as an array: no shell, so nothing is interpreted.
function run(cmd, args, { cwd, input, ok = [0], env, encoding = 'utf8', onStderr, both } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, {
      cwd,
      maxBuffer: 32 * 1024 * 1024,
      encoding,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_EDITOR: 'true',
        GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh',
        GH_PROMPT_DISABLED: '1',
        LC_ALL: 'C',
        ...env,
      },
    }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : -1) : 0;
      if (ok.includes(code)) return resolve(both ? `${stdout}\n${stderr}` : stdout);
      if (err && err.code === 'ENOENT') return reject(new Error(`${cmd} is not installed`));
      reject(new Error(String(stderr.length ? stderr : stdout.length ? stdout : err.message).trim()));
    });
    if (onStderr) child.stderr.on('data', (d) => onStderr(String(d)));
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

const git = (cwd, args, opts = {}) =>
  run('git', ['-c', 'core.quotePath=false', '-c', 'color.ui=false', ...args], { cwd, ...opts });

module.exports = { run, git };
