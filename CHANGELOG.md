# Changelog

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
