<p align="center"><img src="docs/logo.png" width="112" alt="RepoDeck logo"></p>
<h1 align="center">RepoDeck</h1>
<p align="center">A Git desktop for every project in <a href="https://lerd.sh">Lerd</a>.</p>

RepoDeck puts all your Lerd sites and their git state on one screen, then gives each one the everyday Git workflow: review, commit, branch, sync and open pull requests.

![All projects](docs/overview.png)

## Features

**Across all projects**
- Branch, changed files, ahead / behind and last commit for every site and worktree
- Filters: with changes, to push, to pull, without Git
- Fetch all, and pull every project that has no local changes

**Changes**
- Commit whole files or single hunks
- Summary, description, co-authors, amend, undo last commit
- Discard, ignore, stash and restore
- Resolve conflicts with ours / theirs, then continue or abort

![Changes](docs/changes.png)

**History**
- Search, view diffs, branch from a commit, tag, cherry-pick, revert, check out, reset

![History](docs/history.png)

**Branches and remotes**
- Create, switch, rename, delete, compare
- Merge, squash merge, rebase
- Initialise, clone, add a local folder, connect a remote
- Fetch, pull, push, force push with lease

**GitHub** (needs the [GitHub CLI](https://cli.github.com))
- Publish a repository
- List, create and check out pull requests
- Issues and Actions runs

## Install

```bash
lerd plugin install https://github.com/faizanahmadu67/repo-deck.git
```

Reload the dashboard. **RepoDeck** appears on the rail, and every site gets a **Git** tab.

For GitHub features, sign in once:

```bash
gh auth login
```

## Requirements

- Lerd 1.38 or newer, Linux or macOS
- `git`, and Node.js 18 or newer
- `gh` (optional, only for GitHub features)

## What it adds to Lerd

- A rail page, **RepoDeck**, and a **Git** site tab
- One API endpoint, `POST /api/plugins/repo-deck/rpc`, restricted to the machine Lerd runs on
- One command, `lerd repo-deck:status`

## What it reads, changes and sends

- **Reads** the site list from Lerd's API, and the git data of those projects and the folders you add.
- **Changes** only those projects, and only when you press a button. `git init` also writes a starter `.gitignore` if there is none. Clone writes to the folder you choose. Saving in the Git identity dialog sets `user.name` and `user.email` in your global git config, or in the project's own config if you tick "Only for this project".
- **Stores** the list of folders you added in the plugin's data folder.
- **Sends** data over the network only when you press fetch, pull, push, clone, publish, open the GitHub tab or open the Git identity dialog (which asks `gh` who is signed in). It goes to your git remote, or to GitHub through `gh`, using your own credentials. RepoDeck never reads or stores your keys or tokens.
- No analytics, no third party assets, no npm dependencies.

## Not included yet

Line by line staging, interactive rebase (reorder / drag to squash), image diffs and pull request review.

## Development

```bash
node --test test/*.test.js
```

## License

MIT
