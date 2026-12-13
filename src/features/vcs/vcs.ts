import type * as Native from "#contracts/native.js";
import type { VcsError, VcsFeature } from "#contracts/vcs.js";
import { $ } from "bun";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadNative } from "#client";

let native: typeof Native | undefined;
function api(): typeof Native {
	native ??= loadNative() as typeof Native;
	return native;
}
function vcsError(code: VcsError["code"], message: string): VcsError {
	const error = new Error(message) as VcsError;
	error.name = "VcsError";
	error.code = code;
	error.exitCode = 1;
	error.stdout = "";
	error.stderr = message;
	return error;
}

/**
 * True when `error` is a native VCS failure. The native layer constructs these
 * on the JS thread as real `Error` objects with `name: "VcsError"`, a
 * machine-readable `code`, and `exitCode`/`stdout`/`stderr` properties — an
 * `instanceof` check is impossible for foreign-constructed errors, so identity
 * rides on `name`.
 */
export function isVcsError(error: unknown): error is VcsError {
	return error instanceof Error && error.name === "VcsError";
}

/** True when a cherry-pick failed because the commit is already applied. */
export function isEmptyCherryPick(error: unknown): error is VcsError & { code: "EmptyCherryPick" } {
	return isVcsError(error) && error.code === "EmptyCherryPick";
}

/** Discover the git repository containing `dir`; `null` outside any checkout. */
export function git(dir: string, options?: Native.VcsGitDiscoverOptions): Native.VcsGitRepo | null {
	return api().vcsGitDiscover(dir, options);
}
/** Discover the repository owning `dir`; `null` outside any repository. */
export function repo(dir: string): Native.VcsRepo | null {
	return api().vcsDiscover(dir);
}

/** Like {@link repo}, but equal-root jj+git ties prefer Jujutsu for display. Git-safe automation must keep using {@link repo}. */
export function repoForDisplay(dir: string): Native.VcsRepo | null {
	return api().vcsDiscoverForDisplay(dir);
}

/** Like {@link repo}, asserting any requested backend capabilities. */
export function require(dir: string, ...features: VcsFeature[]): Native.VcsRepo {
	const discovered = repo(dir);
	if (!discovered) throw vcsError("NotARepository", `not a repository: ${dir}`);
	for (const feature of features) {
		if (!discovered.supports(feature)) {
			throw vcsError("Unsupported", `\`${feature}\` is not supported on a ${discovered.kind()} repository`);
		}
	}
	return discovered;
}

/** Like {@link git}, but throws a `NotARepository` VcsError. */
export function requireGit(dir: string, options?: Native.VcsGitDiscoverOptions): Native.VcsGitRepo {
	const repo = git(dir, options);
	if (!repo) {
		throw vcsError("NotARepository", `not a repository: ${dir}`);
	}
	return repo;
}

/** Repository metadata only (cheap fs walk) — for synchronous render paths. */
export function gitInfo(dir: string): Native.VcsGitRepoInfo | null {
	return api().vcsGitRepoInfo(dir);
}

/** Discover the Jujutsu workspace containing `dir`; `null` when absent. */
export function jj(dir: string): Native.VcsJjWorkspace | null {
	return api().vcsJjDiscover(dir);
}

/** Whether jj is the nearest VCS ancestor, making git automation unsafe. */
export function isPureJj(dir: string): boolean {
	return api().vcsIsPureJj(dir);
}

/** Clone a repository (git CLI under the hood for credential parity). */
export function clone(
	url: string,
	target: string,
	options: Native.VcsCloneOptions = {},
	signal?: AbortSignal,
): Promise<void> {
	return api().vcsGitClone(url, target, options, signal);
}

/** Sever a copied working tree from shared git metadata. */
export function detachGitDir(
	worktreeRoot: string,
	sourceCommonDir: string,
	signal?: AbortSignal,
): Promise<"no-git" | "independent" | "detached"> {
	return api().vcsDetachGitDir(worktreeRoot, sourceCommonDir, signal) as Promise<
		"no-git" | "independent" | "detached"
	>;
}

/**
 * Publish `from` at `to` only once fully written: copy to a sibling temp name,
 * then hard-link it into place (Git's own `finalize_object_file` strategy) so
 * readers never see a partial file and an interrupted copy leaves only a
 * `tmp_` file that `git gc` prunes. An existing `to` was itself published
 * whole and holds the same content-addressed bytes, so it is kept.
 */
async function publishGitObjectFile(from: string, to: string): Promise<void> {
	const tmp = path.join(path.dirname(to), `tmp_obj_omp_${crypto.randomUUID()}`);
	try {
		await fs.promises.copyFile(from, tmp, fs.constants.COPYFILE_EXCL);
		try {
			await fs.promises.link(tmp, to);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "EEXIST") return;
			// Filesystems without hard links: rename is still atomic, and any
			// file it replaces holds identical content-addressed bytes.
			if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EXDEV") throw error;
			await fs.promises.rename(tmp, to);
		}
	} finally {
		await fs.promises.rm(tmp, { force: true });
	}
}

/**
 * Keep objects created in an isolated Git repository reachable after its
 * worktree is removed, without changing the destination's refs or index.
 * Every file is published atomically; a pack is published before its index.
 */
export async function copyGitObjects(isolationRoot: string, sourceRoot: string): Promise<void> {
	const from = path.join(requireGit(isolationRoot).info().commonDir, "objects");
	const to = path.join(requireGit(sourceRoot).info().commonDir, "objects");
	for (const entry of await fs.promises.readdir(from, { withFileTypes: true })) {
		if (!entry.isDirectory() || !/^[0-9a-f]{2}$/.test(entry.name)) continue;
		await fs.promises.mkdir(path.join(to, entry.name), { recursive: true });
		for (const name of await fs.promises.readdir(path.join(from, entry.name))) {
			if (!/^[0-9a-f]{38,62}$/.test(name)) continue;
			await publishGitObjectFile(path.join(from, entry.name, name), path.join(to, entry.name, name));
		}
	}
	const packs = (await fs.promises.readdir(path.join(from, "pack"))).filter(name => name.startsWith("pack-"));
	await fs.promises.mkdir(path.join(to, "pack"), { recursive: true });
	// The index must only become visible after the pack it describes.
	for (const name of packs.filter(name => name.endsWith(".pack"))) {
		await publishGitObjectFile(path.join(from, "pack", name), path.join(to, "pack", name));
	}
	for (const name of packs.filter(name => /\.(?:idx|rev|keep|promisor|mtimes)$/.test(name))) {
		await publishGitObjectFile(path.join(from, "pack", name), path.join(to, "pack", name));
	}
}

/**
 * Run Git's checkout hook in a newly created linked worktree, using the same
 * null old HEAD and branch-switch flag as `git worktree add`.
 */
export async function runPostCheckoutHook(
	worktreeRoot: string,
	head: string,
): Promise<{ exitCode: number; stdout: Uint8Array; stderr: Uint8Array }> {
	const nullOid = "0".repeat(head.length);
	if (await gitPredatesHookRun()) return runPostCheckoutHookFile(worktreeRoot, nullOid, head);
	const result = await $`git hook run --ignore-missing post-checkout -- ${nullOid} ${head} 1`
		.cwd(worktreeRoot)
		.quiet()
		.nothrow();
	return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
}

/** True when the `git` on PATH predates the `git hook run` subcommand (Git 2.36). */
async function gitPredatesHookRun(): Promise<boolean> {
	const match = /\d+\.\d+/.exec(await $`git --version`.quiet().nothrow().text());
	if (!match) return false;
	const [major, minor] = match[0].split(".").map(Number);
	return major < 2 || (major === 2 && minor < 36);
}

/**
 * Git before 2.36 has no `git hook run`, so a worktree add whose clone path
 * owes a post-checkout run would fail with "git: 'hook' is not a git command"
 * even though the worktree was created. Execute the hook file directly the way
 * Git would: resolve `core.hooksPath` with `--path` (expanding `~`/`~user` the
 * way git_config_pathname does), falling back to the common dir's `hooks/`,
 * treat an absent or non-executable hook as success like `--ignore-missing`
 * does, run it with Git's hook environment (GIT_EXEC_PATH, the exec path on
 * PATH, an empty GIT_PREFIX) and no stdin, and keep the hook's exit status
 * and output.
 */
async function runPostCheckoutHookFile(
	worktreeRoot: string,
	nullOid: string,
	head: string,
): Promise<{ exitCode: number; stdout: Uint8Array; stderr: Uint8Array }> {
	const configured = (
		await $`git config --path --get core.hooksPath`.cwd(worktreeRoot).quiet().nothrow().text()
	).trim();
	const commonDir = (await $`git rev-parse --git-common-dir`.cwd(worktreeRoot).quiet().nothrow().text()).trim();
	const hooksDir = configured || path.join(commonDir || ".git", "hooks");
	const file = path.resolve(worktreeRoot, hooksDir, "post-checkout");
	const executable = await fs.promises.access(file, fs.constants.X_OK).then(
		() => true,
		() => false,
	);
	if (!executable) return { exitCode: 0, stdout: new Uint8Array(), stderr: new Uint8Array() };
	const execPath = (await $`git --exec-path`.quiet().nothrow().text()).trim();
	const result = await $`${file} ${nullOid} ${head} 1 < /dev/null`
		.cwd(worktreeRoot)
		.env({
			...process.env,
			GIT_EXEC_PATH: execPath,
			GIT_PREFIX: "",
			PATH: execPath ? `${execPath}:${process.env.PATH}` : process.env.PATH,
		})
		.quiet()
		.nothrow();
	return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
}

/** Join patch fragments, preserving each part's trailing newline. */
export function joinPatches(parts: string[]): string {
	return api().vcsJoinPatches(parts);
}

/** Validate hunk selections against a raw diff. */
export function validateHunkSelections(
	rawDiff: string,
	selections: Native.VcsHunkSelection[],
): Native.VcsHunkSelectionError[] {
	return api().vcsValidateHunkSelections(rawDiff, selections);
}
