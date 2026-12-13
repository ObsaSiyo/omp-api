import type { CleanupStaleNativeVersionsInput, NativeCacheHolders, NativeCacheInUse } from "#contracts/loader.js";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { NATIVE_CACHE_CLEANUP_GRACE_MS } from "./constants.js";
function parseReleaseVersion(version: string): number[] | null {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function isOlderReleaseVersion(candidate: string, current: string): boolean {
	const candidateParts = parseReleaseVersion(candidate);
	// A prerelease (`19.4.11-canary.1`) counts as its release here: every release below
	// 19.4.11 is older, 19.4.11 itself and anything above stays.
	const currentParts = parseReleaseVersion(current.replace(/-[0-9A-Za-z.-]+$/, ""));
	if (!candidateParts || !currentParts) return false;
	for (let index = 0; index < candidateParts.length; index++) {
		if (candidateParts[index] !== currentParts[index]) {
			return candidateParts[index] < currentParts[index];
		}
	}
	return false;
}

/**
 * Create a version cache directory and refresh its activity timestamp before
 * extraction or staging begins. Recursive mkdir does not update the mtime of
 * an existing directory, so the explicit touch is what protects interrupted
 * or partially populated caches from concurrent cleanup.
 *
 * @param {string} versionedDir
 */
export function prepareNativeVersionDir(versionedDir: string): void {
	fs.mkdirSync(versionedDir, { recursive: true });
	const now = new Date();
	fs.utimesSync(versionedDir, now, now);
}

/**
 * Processes holding a file under `dir` mapped (Linux) or open (macOS), and
 * whether the probe could inspect every process. Windows refuses to unlink a
 * loaded DLL, so nothing there needs a probe.
 *
 * @param {string} dir
 * @returns {{ holders: number[]; complete: boolean }}
 */
export function nativeCacheHolders(dir: string): NativeCacheHolders {
	const holders = [];
	if (process.platform === "darwin") {
		const result = spawnSync("/usr/sbin/lsof", ["-nP", "-Fp", "+D", dir], { timeout: 1_000 });
		for (const line of result.stdout.toString().split("\n")) {
			if (line.startsWith("p")) holders.push(Number(line.slice(1)));
		}
		// lsof exits 1 with no output when no process holds a file in the tree.
		// Failed, killed, or warning probes are incomplete.
		const complete =
			!result.error &&
			result.stderr.length === 0 &&
			(result.status === 0 || (result.status === 1 && holders.length === 0));
		return { holders, complete };
	}
	if (process.platform === "linux") {
		// dlopen closes its descriptor, but the file remains in the process's
		// memory map until it exits. /proc escapes newline in mapped paths.
		const prefix = `${fs.realpathSync(dir)}/`.replaceAll("\n", "\\012");
		for (const pid of fs.readdirSync("/proc")) {
			if (!/^\d+$/.test(pid)) continue;
			const procDir = `/proc/${pid}`;
			try {
				if (fs.readFileSync(`${procDir}/maps`, "utf8").includes(prefix)) holders.push(Number(pid));
			} catch (err) {
				// Exited, or unreadable: another user's process, PID 1 and system
				// daemons, and same-uid processes holding capabilities we lack
				// (`systemd --user`) all refuse an unprivileged reader. Counting
				// those as holders would disable cleanup on every host, so a cache
				// is reclaimed under sessions this process cannot inspect.
				const code = (err as NodeJS.ErrnoException).code;
				if (code === "ENOENT" || code === "ESRCH" || code === "EACCES" || code === "EPERM") continue;
				throw err;
			}
		}
	}
	return { holders, complete: true };
}

// Check the kernel rather than a loader-written lease: already running releases
// do not know about the new cleanup policy. An incomplete probe must not
// authorize deletion.
export function nativeCacheInUse(dir: string): boolean {
	const { holders, complete } = nativeCacheHolders(dir);
	return holders.length > 0 || !complete;
}

export function removeIdleNativeCache(dir: string, inUseProbe: NativeCacheInUse): boolean {
	const stat = fs.lstatSync(dir);
	if (!stat.isDirectory() || Date.now() - stat.mtimeMs < NATIVE_CACHE_CLEANUP_GRACE_MS) return false;
	const inUse = inUseProbe(dir);
	// Startup may have touched or recreated the directory during the probe.
	const after = fs.lstatSync(dir);
	if (!after.isDirectory() || after.ino !== stat.ino || after.dev !== stat.dev || after.mtimeMs !== stat.mtimeMs)
		return false;
	if (inUse) {
		// Avoid repeating the process scan on each launch while a session holds it.
		const now = new Date();
		fs.utimesSync(dir, now, now);
		return false;
	}
	fs.rmSync(dir, { recursive: true, force: true });
	return true;
}

/**
 * Remove idle older release caches; a fresh or in-use directory is kept.
 * Filesystem and process-probe failures cannot abort startup.
 *
 * @param {{ nativesDir: string; currentVersion: string; inUse?: (dir: string) => boolean }} input
 * @returns {string[]}
 */
export function cleanupStaleNativeVersions({
	nativesDir,
	currentVersion,
	inUse = nativeCacheInUse,
}: CleanupStaleNativeVersionsInput): string[] {
	const removed: string[] = [];
	let entries;
	try {
		entries = fs.readdirSync(nativesDir, { withFileTypes: true });
	} catch {
		return removed;
	}

	for (const entry of entries) {
		if (!entry.isDirectory() || !isOlderReleaseVersion(entry.name, currentVersion)) continue;
		const targetPath = path.join(nativesDir, entry.name);
		try {
			if (removeIdleNativeCache(targetPath, inUse)) removed.push(targetPath);
		} catch {
			// Stale caches are opportunistic cleanup only.
		}
	}
	return removed;
}
