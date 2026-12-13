import type {
	EmbeddedAddonFile,
	ExtractEmbeddedAddonInput,
	NativeLoaderContext,
	PruneStaleEmbeddedAddonsInput,
	ResolveRuntimeCandidatesInput,
} from "#contracts/loader.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { nativeCacheInUse, prepareNativeVersionDir, removeIdleNativeCache } from "./cache.js";
import { EMBEDDED_ADDON_DIR_PREFIX } from "./constants.js";
import { embeddedAddon } from "./embedded-addon.js";
import { startupMarker } from "./startup.js";
/** Manage the embedded build's hash-path and Windows-safe staged addon copy. */

function isSafeEmbeddedAddonFilename(filename: string): boolean {
	return (
		filename.length > 0 && path.basename(filename) === filename && !filename.includes("/") && !filename.includes("\\")
	);
}

/**
 * Embedded addons extract to `<targetDir>/embedded-<hash>/<filename>`, where
 * `hash` is the manifest's build-time content hash. A path only ever receives
 * the bytes of its own build, and a file appears there only through an atomic
 * rename, so its presence at the expected size identifies it. Two builds of
 * one version never share a path, so a rebuild with a same-size addon, an
 * interrupted extraction, or two builds extracting at once cannot leave one
 * build loading the other's addon. Hashing the 100+ MB file at startup is
 * never needed.
 */

export function embeddedAddonPath(targetDir: string, file: EmbeddedAddonFile): string {
	return path.join(targetDir, `${EMBEDDED_ADDON_DIR_PREFIX}${file.hash}`, file.filename);
}

function isEmbeddedAddonFileCurrent(targetPath: string, file: EmbeddedAddonFile): boolean {
	try {
		const stat = fs.statSync(targetPath);
		return stat.isFile() && stat.size === file.size;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw err;
	}
}

function writeEmbeddedAddonFile(targetPath: string, content: Uint8Array): void {
	const tempPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
	try {
		fs.writeFileSync(tempPath, content, { mode: 0o755 });
		fs.renameSync(tempPath, targetPath);
	} catch (err) {
		try {
			fs.unlinkSync(tempPath);
		} catch {
			// Best-effort cleanup only.
		}
		throw err;
	}
}

/**
 * Refreshes the activity time of `targetDir` and of the file's
 * `embedded-<hash>` directory before probing, so neither a concurrently
 * starting newer build's `cleanupStaleNativeVersions` nor another build's
 * `pruneStaleEmbeddedAddons` removes them until this process loads the addon.
 * A directory this process cannot create or touch (read-only mount, another
 * owner) is fatal only when the file must be written: an addon already at its
 * build's hash path is used as-is. Returns the path written, or null when this
 * build's addon was already there.
 */
export function extractEmbeddedAddon({ file, targetDir }: ExtractEmbeddedAddonInput): string | null {
	if (!isSafeEmbeddedAddonFilename(file.filename)) {
		throw new Error(`Unsafe embedded addon filename: ${file.filename}`);
	}
	if (!/^[0-9a-f]+$/.test(file.hash)) {
		throw new Error(`Unsafe embedded addon hash for ${file.filename}: ${file.hash}`);
	}
	const targetPath = embeddedAddonPath(targetDir, file);
	let prepareError = null;
	try {
		prepareNativeVersionDir(targetDir);
		prepareNativeVersionDir(path.dirname(targetPath));
	} catch (err) {
		prepareError = err;
	}
	if (isEmbeddedAddonFileCurrent(targetPath, file)) return null;
	if (prepareError) throw prepareError;
	const content = Bun.zstdDecompressSync(fs.readFileSync(file.zstdPath));
	if (content.length !== file.size) {
		throw new Error(
			`Embedded addon size mismatch for ${file.filename}: expected ${file.size}, got ${content.length}`,
		);
	}
	try {
		writeEmbeddedAddonFile(targetPath, content);
	} catch (err) {
		// Another process published the same build first; on Windows the
		// rename then fails because that process has the file loaded.
		if (isEmbeddedAddonFileCurrent(targetPath, file)) return null;
		throw err;
	}
	return targetPath;
}

/**
 * Best-effort removal of idle `embedded-<hash>` directories left by other
 * builds of this version. Fresh or in-use directories are kept for a later start.
 */
export function pruneStaleEmbeddedAddons({
	targetDir,
	keepHash,
	inUse = nativeCacheInUse,
}: PruneStaleEmbeddedAddonsInput): string[] {
	const keep = `${EMBEDDED_ADDON_DIR_PREFIX}${keepHash}`;
	const removed: string[] = [];
	let entries;
	try {
		entries = fs.readdirSync(targetDir, { withFileTypes: true });
	} catch {
		return removed;
	}
	for (const entry of entries) {
		if (!entry.isDirectory() || !entry.name.startsWith(EMBEDDED_ADDON_DIR_PREFIX) || entry.name === keep) continue;
		const dir = path.join(targetDir, entry.name);
		try {
			if (removeIdleNativeCache(dir, inUse)) removed.push(dir);
		} catch {
			// Cache cleanup must not prevent startup.
		}
	}
	return removed;
}

/** This build's embedded addon when it targets this platform and version, else null. */
export function matchingEmbeddedAddonFile(ctx: NativeLoaderContext): EmbeddedAddonFile | null {
	if (
		!ctx.isCompiledBinary ||
		!embeddedAddon ||
		embeddedAddon.platformTag !== ctx.platformTag ||
		embeddedAddon.version !== ctx.packageVersion
	) {
		return null;
	}
	return embeddedAddon.file;
}

export function maybeExtractEmbeddedAddon(
	ctx: NativeLoaderContext,
	file: EmbeddedAddonFile | null,
	errors: string[],
): string | null {
	if (!file) return null;

	startupMarker("native:extractEmbeddedAddon:start");
	try {
		extractEmbeddedAddon({ file, targetDir: ctx.versionedDir });
		return embeddedAddonPath(ctx.versionedDir, file);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		errors.push(`embedded addon extraction (${file.filename}): ${message}`);
		return null;
	}
}

/**
 * Final probe order for `loadNative`. When the binary carries an addon for
 * this platform and version, the unhashed `versionedDir/<filename>` paths are
 * dropped: older builds of this version extracted there, so a file at that
 * path may belong to any of them and would pass the release-version check.
 * The embedded addon is reachable only through its own hash path, which the
 * caller probes after (re-)extracting it.
 *
 * @param {{ candidates: string[]; versionedDir: string; hasEmbedded: boolean; embedded: string | null; staged: string | null }} input
 */
export function resolveRuntimeCandidates({
	candidates,
	versionedDir,
	hasEmbedded,
	embedded,
	staged,
}: ResolveRuntimeCandidatesInput): string[] {
	const shared = hasEmbedded ? candidates.filter(candidate => path.dirname(candidate) !== versionedDir) : candidates;
	return [...new Set([...(embedded ? [embedded] : []), ...(staged ? [staged] : []), ...shared])];
}

/**
 * Mirror the `leafPackageDir ?? nativeDir` addon to `versionedDir/<filename>`
 * on Windows installs so the running process holds its lock on the cache
 * path, never on the `node_modules` copy that bun must overwrite on update.
 * No-op on non-Windows, in workspace dev, and for compiled binaries — see
 * `shouldStageNodeModulesAddon` for the gating rules.
 */
export function maybeStageNodeModulesAddon(ctx: NativeLoaderContext, errors: string[]): string | null {
	if (!ctx.stageFromNodeModules) return null;

	const sourcePath = path.join(ctx.leafPackageDir ?? ctx.nativeDir, ctx.addonFilename);
	const targetPath = path.join(ctx.versionedDir, ctx.addonFilename);
	if (fs.existsSync(targetPath)) return targetPath;
	if (!fs.existsSync(sourcePath)) return null;

	try {
		prepareNativeVersionDir(ctx.versionedDir);
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		errors.push(`staged addon dir: ${message}`);
		return null;
	}

	try {
		// `copyFileSync` is atomic on Windows (CopyFileW) and avoids holding
		// two large buffers in JS for the read/write dance.
		fs.copyFileSync(sourcePath, targetPath);
		return targetPath;
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		errors.push(`staged addon copy (${ctx.addonFilename}): ${message}`);
		return null;
	}
}
