<p align="center"><img src="docs/logo.png" width="104" alt="RepoDeck logo"></p>

<h1 align="center">RepoDeck</h1>

<p align="center"><strong>A Git desktop for every project in <a href="https://lerd.sh">Lerd</a>.</strong><br>
See what changed across all your sites, then commit, branch, sync and open pull requests without leaving the dashboard.</p>

<p align="center">
  <a href="https://github.com/faizanahmadu67/repo-deck/releases"><img src="https://img.shields.io/github/v/release/faizanahmadu67/repo-deck?color=ff2d20" alt="Latest release"></a>
  <a href="https://github.com/faizanahmadu67/repo-deck/stargazers"><img src="https://img.shields.io/github/stars/faizanahmadu67/repo-deck?logo=github" alt="Stars"></a>
  <a href="https://github.com/faizanahmadu67/repo-deck/forks"><img src="https://img.shields.io/github/forks/faizanahmadu67/repo-deck?logo=github" alt="Forks"></a>
  <a href="https://github.com/faizanahmadu67/repo-deck/watchers"><img src="https://img.shields.io/github/watchers/faizanahmadu67/repo-deck?logo=github" alt="Watchers"></a>
  <a href="https://github.com/faizanahmadu67/repo-deck/commits/main"><img src="https://img.shields.io/github/last-commit/faizanahmadu67/repo-deck" alt="Last commit"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Lerd-1.38%2B-ff2d20" alt="Lerd 1.38 or newer">
  <img src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS-555" alt="Linux and macOS">
  <img src="https://img.shields.io/badge/npm%20dependencies-0-2ea44f" alt="No npm dependencies">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#privacy-and-permissions">Privacy</a> ·
  <a href="#development">Development</a>
</p>

![RepoDeck showing changed files and a diff](docs/hero.png)

## Install

```bash
lerd plugin install https://github.com/faizanahmadu67/repo-deck.git
```

Reload the dashboard. **RepoDeck** appears on the rail, and every site gets a **Git** tab.

For the GitHub features, sign in once with the [GitHub CLI](https://cli.github.com):

```bash
gh auth login
```

## Features

| Area | What you can do |
|---|---|
| **All projects** | Branch, changes, ahead / behind and last commit for every site and worktree. Filter them, fetch all, pull the clean ones |
| **Changes** | Commit whole files or single hunks, amend, undo, discard, ignore, stash, resolve conflicts |
| **History** | Search, view diffs, branch, tag, cherry-pick, revert, check out, reset |
| **Branches** | Create, switch, rename, delete, compare, merge, squash merge, rebase |
| **Remotes** | Initialise, clone, add a folder, connect a remote, fetch, pull, push, force push with lease |
| **GitHub** | Publish a repository, list, create and check out pull requests, see issues and Actions runs |

The page follows your Lerd theme, light or dark.

## Screenshots

**Every project on one screen**

![All projects](docs/overview.png)

**History with per-commit actions**

![History](docs/history.png)

**Branches and tags**

![Branches](docs/branches.png)

**Git tab on a site, light theme**

![Git tab in light mode](docs/site-light.png)

## Requirements

- Lerd 1.38 or newer, on Linux or macOS
- `git`, and Node.js 18 or newer
- `gh` (optional, only for GitHub features)

## What it adds to Lerd

- A rail page, **RepoDeck**, and a **Git** site tab
- One API endpoint, `POST /api/plugins/repo-deck/rpc`, restricted to the machine Lerd runs on
- One command, `lerd repo-deck:status`

## Privacy and permissions

- **Reads** the site list from Lerd's API, and the git data of those projects and the folders you add.
- **Changes** only those projects, and only when you press a button. `git init` also writes a starter `.gitignore` if there is none. Clone writes to the folder you choose. Saving in the Git identity dialog sets `user.name` and `user.email` in your global git config, or in the project's own config if you tick "Only for this project".
- **Stores** the list of folders you added in the plugin's data folder.
- **Sends** data over the network only when you press fetch, pull, push, clone, publish, open the GitHub tab or open the Git identity dialog (which asks `gh` who is signed in). It goes to your git remote, or to GitHub through `gh`, using your own credentials. RepoDeck never reads or stores your keys or tokens.
- No analytics, no third party assets, no npm dependencies.

## Not included yet

Line by line staging, interactive rebase, image diffs and pull request review.

## Development

```bash
node --test test/*.test.js
```

## License

[MIT](LICENSE)
