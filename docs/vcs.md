# VCS

Import `@oh-my-pi/pi-natives/vcs` for repository discovery, Git/Jujutsu wrappers, clone, detach, post-checkout hooks, and hunk validation. Public types and the `VcsError` contract live in `src/contracts/vcs.d.ts`.

Use `repo(dir)` for Git-safe automation; `repoForDisplay(dir)` prefers Jujutsu on equal-root ties. `requireGit` throws a typed `NotARepository` failure instead of returning `null`. `copyGitObjects` publishes each loose object atomically and a pack before its index, so readers never see a partial Git object.

The VCS module gets native bindings from the root client, not another feature. Tests: `test/vcs.test.ts` and `test/commit-git-config-global-child.ts`.
