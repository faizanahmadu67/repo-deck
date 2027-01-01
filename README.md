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

For the GitHub features, install the [GitHub CLI](https://cli.github.com), then add your account with **Accounts** inside RepoDeck. If `gh` is missing or older than 2.40 (needed for several accounts), RepoDeck says so and shows the command to run. It never installs anything itself.

## Features

| Area | What you can do |
|---|---|
| **Overview** | Sidebar with filters, projects grouped by what needs attention, recent activity, search, fetch all, pull the clean ones |
| **Side panel** | Click a project for its changes and history without leaving the overview. Commit, push and pull from there |
| **Open in editor** | Pick any installed application and make it the default |
| **Changes** | Commit whole files, blocks or single lines, amend, undo, discard, ignore, stash, resolve conflicts |
| **Diffs** | Unified or split, changed words highlighted, hide whitespace, before and after for images |
| **History** | Search, files per commit, branch, tag, cherry-pick, revert, check out, reset |
| **Branches** | Create, switch, rename, delete, compare, merge, squash merge, rebase |
| **Remotes** | Initialise, clone, add a folder, connect a remote, fetch, pull, push, force push with lease |
| **GitHub** | Clone from your repository list, publish, list, create and check out pull requests, see issues and Actions runs |
| **Accounts** | Sign in to several GitHub accounts, set the default, or give a project its own |

The page follows your Lerd theme, light or dark, works from a phone-narrow window to a wide monitor, and can be used from the keyboard.

## Screenshots

**Every project on one screen**

![Overview with projects that need attention](docs/overview.png)

**Changes and history in a side panel**

![Side panel with changes and a commit box](docs/panel.png)

**Changes with line picking**

![Changed files and a diff](docs/changes.png)

**History with per-commit actions**

![History](docs/history.png)

**Branches**

![Branches](docs/branches.png)

**Clone from your GitHub repositories**

![Clone a repository](docs/clone.png)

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

- **Reads** the site list from Lerd's API, and the git data of those projects and the folders you add. The folder chooser lists folder names on your computer, not file contents.
- **Changes** only those projects, and only when you press a button. `git init` also writes a starter `.gitignore` if there is none. Clone writes to the folder you choose, and the folder chooser can create a new one. Saving in the Git identity dialog sets `user.name` and `user.email` in your global git config, or in the project's own config if you tick "Only for this project". Choosing an account for a project writes `repodeck.account` in that project's git config.
- **Accounts** are handled by `gh`. Adding one uses GitHub's one-time code: you authorise in your own browser, and `gh` stores the token. **Make default** and **Sign out** change `gh` for your terminal too. For a project with its own account, RepoDeck asks `gh` for that account's token and hands it only to `gh` or `git` for github.com. It never stores a token or shows it in the page.
- **Signing in to git:** for https GitHub remotes RepoDeck offers `gh` to git as a fallback credential helper, for that one command only. Your git config is not changed.
- **Open in editor** lists the applications installed on your computer (desktop entries on Linux, the Applications folders on macOS, the Start menu on Windows under WSL) and starts only the one you pick. On Windows it asks PowerShell where a shortcut points.
- **Stores** the list of folders you added, and your default application, in the plugin's data folder.
- **Sends** data over the network only when you press fetch, pull, push, clone or publish, or open the GitHub tab, the clone window or Accounts. It goes to your git remote, or to GitHub through `gh`.
- No analytics, no third party assets, no npm dependencies.

## Not included yet

Interactive rebase, pull request review, syntax colouring and GitHub Enterprise.

## Development

```bash
node --test test/*.test.js
```

## Author

RepoDeck is designed and built by **[Faizan Ahmad](https://github.com/faizanahmadu67)**, and was first released on 30 December 2026. This repository is its official home.

## License

Copyright © 2026-2027 Faizan Ahmad. Released under the [MIT License](LICENSE).

You are free to use, change and share RepoDeck, including commercially. Every copy or substantial part of it must keep the copyright notice and the license text, so the credit to the original author stays with the code.
