# Changelog

## 0.3.0

New look
- Sidebar with filters and projects, projects grouped into "Needs attention" and "Up to date", and recent activity.
- Click a project for a side panel with Changes and History tabs, and commit, push or pull from it.
- Bigger buttons in your theme's accent colour.

Open in editor
- Choose from the applications installed on your computer (Linux, macOS, Windows under WSL) and set a default.

Fixed
- Long file paths hid the file name.
- The full view did not fit narrow windows.
- A long branch name cut off the commit button.
- Rows, menus and the panel now work from the keyboard.
- Status colours are easier to read in the light theme.

## 0.2.2
- Step by step instructions when the GitHub CLI is missing, also on the GitHub tab and on Publish.
- Errors for a missing git or gh, no sign in, no network and an untrusted folder now say what to do.
- Fixed: signing in failed on older GitHub CLI releases with "unknown flag: --skip-ssh-key".
- A missing or old GitHub CLI is pointed out, with the command that installs or updates it.
- Fixed: push and pull could fail to sign in on a machine that had only just added an account.
- Asks for your git name and email when a commit fails because none are set.
- Clearer message when GitHub refuses the sign in or an SSH key.
- Windows (WSL): links and folders open in Windows.

## 0.2.1
- The progress window is wider and keeps git's progress on one line.
- Fixed: Add and the other menus inside the project and branch lists closed the list.
- A back button returns from a project to All projects.
- Create a new folder from the folder chooser.
- Fixed: the button for signing in to GitHub copied the link and did not open it. It now copies the code and opens GitHub.
- Fixed: messages and Copy did not work while a window was open.

## 0.2.0
- New layout in the style of a desktop Git client: repository, branch and sync in a top toolbar; Changes, History and GitHub beside the diff.
- Commit single lines, not only whole files or hunks.
- Split diff view, changed words highlighted, hide whitespace, before and after for images.
- History lists the files of a commit, with right-click actions.
- Progress window for clone, fetch, pull, push and other slow actions.
- Clone from a list of your GitHub repositories, choose folders without typing paths, and open a project in your file manager.
- Add, switch and remove several GitHub accounts, and pick one per project.
- Fixed: Continue could commit unresolved conflicts or unrelated new files.
- Fixed: a failed branch switch left your changes in the stash.
- Fixed: switching to a remote branch that already had a local copy failed.
- Fixed: coming back to the page lost the selected commit, and quick clicks could show another file's diff.

## 0.1.0
- First release: project overview, changes, history, branches, stash, remotes and GitHub.
