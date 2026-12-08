# 1Chord

## Git workflow: twgit

This repo uses twgit. The full workflow is in the twgit playbook at
`/home/sacha/dev/1ps/playbooks/twgit-playbook.md`. **Read it before running any twgit command or touching `stable`/`release-*`.** The rules below are a summary plus 1Chord specifics; if they disagree with the playbook, the playbook wins.

Branches (twgit adds the prefixes; pass bare names like `sticky-wheel-mobile`): `stable` (released, tagged `vX.Y.Z`), `release-X.Y.Z` (the release being assembled), and `feature-<name>` (one per change, fixes included).

The normal flow for a change:
1. `twgit feature start <name>` branches off the last tag. Add `from-release` when the change needs code that is only in the open release.
2. Commit on the feature branch and push it.
3. `twgit feature merge-into-release <name>`, **only when the user asks for it**.

Rules:
- **There is no `twgit feature finish`.** A feature is done once it has been merged into the release. Don't mention, suggest or try a "finish" step for features, and leave feature branches in place.
- **Never bring up finishing the release.** `twgit release finish` (and `hotfix finish`) is the user's call alone. Don't ask, offer or remind the user about it after merging a feature or at the end of a task. Adding a feature doesn't mean the release is ready.
- Never commit directly to `stable` or `release-*`.

### Merging from a worktree

The main checkout (`/home/sacha/dev/1ps/1chord`) usually has the release branch checked out, so `merge-into-release` fails from a worktree ("already checked out"). Once the user has asked for the merge:
1. Make sure the main checkout is clean and on the release branch.
2. In the worktree, free the feature branch: `git checkout --detach`.
3. Run `twgit feature merge-into-release <name>` from `/home/sacha/dev/1ps/1chord`.
4. Check the feature branch back out in the worktree.

## Dev setup

- `npm start` runs the Node server (`server/index.js`). `npm test` runs the test suite.
