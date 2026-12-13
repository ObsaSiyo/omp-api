import type {
	DetectCompiledBinaryInput,
	InitLoaderContextOverrides,
	NativeLoaderContext,
	ResolveLoaderCandidatesInput,
	ShouldStageNodeModulesAddonInput,
} from "#contracts/loader.js";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { embeddedAddon } from "./embedded-addon.js";
import { embeddedAddonPath, matchingEmbeddedAddonFile } from "./embedded.js";

const packageJson = createRequire(import.meta.url)("../../../package.json") as typeof import("../../../package.json");

function getNativesDir(): string {
	// Match pi-utils directory overrides without depending on pi-utils.
	const override = process.env.PI_NATIVES_DIR?.trim();
	if (override) {
		let dir = override;
		if (dir === "~") dir = os.homedir();
		else if (dir.startsWith("~/") || dir.startsWith("~\\")) dir = os.homedir() + dir.slice(1);
		if (path.isAbsolute(dir)) return path.normalize(dir);
	}
	const xdgDataHome = process.env.XDG_DATA_HOME;
	if (xdgDataHome && fs.existsSync(path.join(xdgDataHome, "omp"))) {
		return path.join(xdgDataHome, "omp", "natives");
	}
	return path.join(os.homedir(), ".omp", "natives");
}

/**
 * Bun's install cache has no `node_modules` around a release copy, so
 * `require.resolve` cannot reach the platform leaf beside it: a version-pinned
 * sibling (`pi-natives-<tag>@<version>@@@N`) of the core package. Scan the core
 * package's scope directory for the leaf that holds the addon, matching the
 * running version (issue #8901).
 */
function findScopedLeafPackageDir(platformTag: string, addonFilename: string): string | null {
	const scopeDir = path.join(import.meta.dir, "..", "..", "..", "..");
	let names;
	try {
		names = fs.readdirSync(scopeDir);
	} catch {
		return null;
	}
	const leafName = `pi-natives-${platformTag}`;
	const leaves = names.filter(name => name === leafName || name.startsWith(`${leafName}@${packageJson.version}@`));
	for (const name of leaves) {
		const dir = path.join(scopeDir, name);
		if (fs.existsSync(path.join(dir, addonFilename))) return dir;
	}
	return null;
}

function resolveLeafPackageDir(platformTag: string, addonFilename: string): string | null {
	try {
		const require_ = createRequire(import.meta.url);
		return path.dirname(require_.resolve(`@oh-my-pi/pi-natives-${platformTag}/package.json`));
	} catch {
		return findScopedLeafPackageDir(platformTag, addonFilename);
	}
}

// =========================================================================
// Pure helpers — re-exported for unit tests in `test/`.
// =========================================================================

/**
 * @param {{
 *   embeddedAddon: { platformTag: string; version: string; file: unknown } | null | undefined;
 *   env: Record<string, string | undefined>;
 *   importMetaUrl: string | null | undefined;
 * }} input
 * @returns {boolean}
 */
export function detectCompiledBinary({ embeddedAddon, env, importMetaUrl }: DetectCompiledBinaryInput): boolean {
	if (embeddedAddon) return true;
	if (env && env.PI_COMPILED) return true;
	if (typeof importMetaUrl === "string") {
		if (importMetaUrl.includes("$bunfs")) return true;
		if (importMetaUrl.includes("~BUN")) return true;
		if (importMetaUrl.includes("%7EBUN")) return true;
	}
	return false;
}
/**
 * Decide whether the loader should mirror the package's `artifacts/<filename>.node`
 * into the per-version cache directory (`~/.omp/natives/<version>/`) before loading.
 *
 * Windows-only safety net for `bun install -g` updates: when a previous `omp`
 * process is running, bun cannot overwrite the locked `.node` inside
 * `node_modules/@oh-my-pi/pi-natives/artifacts/`, leaving an old binary next to a
 * newer `index.js` and producing `<sym> is not a function` crashes on the next
 * launch. Staging into the version-pinned cache:
 *   1. Gives every package version its own filesystem path, so concurrent omp
 *      processes never collide on the same file.
 *   2. Makes the running process keep its handle on the cache copy, freeing bun
 *      to overwrite the `node_modules` copy on subsequent updates.
 * Disabled on non-Windows (no file-lock problem), in workspace dev (`nativeDir`
 * is not inside a `node_modules` segment), and for compiled binaries (handled
 * by `maybeExtractEmbeddedAddon`).
 *
 * @param {{ platform: NodeJS.Platform | string; isCompiledBinary: boolean; nativeDir: string }} input
 * @returns {boolean}
 */
export function shouldStageNodeModulesAddon({
	platform,
	isCompiledBinary,
	nativeDir,
}: ShouldStageNodeModulesAddonInput): boolean {
	if (platform !== "win32") return false;
	if (isCompiledBinary) return false;
	// Check both separators independently of the host's `path.sep`: this helper
	// is shared by the loader (running on Windows with `\`) and the test suite
	// (typically running on POSIX hosts when CI executes the regression test).
	const normalizedNativeDir = nativeDir.toLowerCase();
	return normalizedNativeDir.includes("\\node_modules\\") || normalizedNativeDir.includes("/node_modules/");
}

/**
 * @param {{
 *   addonFilename: string;
 *   isCompiledBinary: boolean;
 *   stageFromNodeModules?: boolean;
 *   nativeDir: string;
 *   leafPackageDir?: string | null;
 *   execDir: string;
 *   versionedDir: string;
 *   userDataDir: string;
 * }} input
 * @returns {string[]}
 */
export function resolveLoaderCandidates({
	addonFilename,
	isCompiledBinary,
	stageFromNodeModules = false,
	nativeDir,
	leafPackageDir = null,
	execDir,
	versionedDir,
	userDataDir,
}: ResolveLoaderCandidatesInput): string[] {
	const dirs = isCompiledBinary
		? [versionedDir, userDataDir, nativeDir, execDir]
		: [
				...(stageFromNodeModules ? [versionedDir] : []),
				...(leafPackageDir ? [leafPackageDir] : []),
				nativeDir,
				execDir,
			];
	return [...new Set(dirs.map(dir => path.join(dir, addonFilename)))];
}
/**
 * Path a compiled binary loads its addon from: this build's `embedded-<hash>/`
 * path when it embeds an addon (the shared `versionedDir/<filename>` path is
 * never probed then), else the shared one.
 */
function compiledAddonPath(ctx: NativeLoaderContext): string {
	const file = matchingEmbeddedAddonFile(ctx);
	return file ? embeddedAddonPath(ctx.versionedDir, file) : path.join(ctx.versionedDir, ctx.addonFilename);
}

export function buildHelpMessage(ctx: NativeLoaderContext): string {
	if (ctx.isCompiledBinary) {
		const targetPath = compiledAddonPath(ctx);
		const downloadUrl = `https://github.com/ObsaSiyo/omp-engine/releases/latest/download/${ctx.addonFilename}`;
		return (
			`The compiled binary should extract:\n  ${targetPath}\n\n` +
			`If missing, delete ${ctx.versionedDir} and re-run, or download manually:\n` +
			`  curl -fsSL "${downloadUrl}" -o "${targetPath}"`
		);
	}
	return (
		"If installed via npm/bun, try reinstalling: bun install @oh-my-pi/pi-natives\n" +
		"If developing locally, run: bun run build\n" +
		"For a Rust engine artifact, see https://github.com/ObsaSiyo/omp-api#building"
	);
}

/**
 * Initialize the loader context: resolves every path and policy decision once
 * so the inner load loop stays a pure require/validate pipeline. Called from
 * `loadNative()` rather than at module scope so importing pure helpers from
 * this file doesn't trigger filesystem probes.
 */
/**
 * @param {{ nativeDir?: string; platform?: NodeJS.Platform | string; isCompiledBinary?: boolean; leafPackageDir?: string | null }} [overrides]
 */
export function initLoaderContext(overrides: InitLoaderContextOverrides = {}): NativeLoaderContext {
	const platform = overrides.platform ?? process.platform;
	const platformTag = `${platform}-${process.arch}`;
	const packageVersion = packageJson.version;
	const nativeDir = overrides.nativeDir ?? path.join(import.meta.dir, "..", "..", "..", "artifacts");
	const execDir = path.dirname(process.execPath);
	const nativesDir = getNativesDir();
	const versionedDir = path.join(nativesDir, packageVersion);
	const userDataDir =
		platform === "win32"
			? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "omp")
			: path.join(os.homedir(), ".local", "bin");

	const isCompiledBinary =
		overrides.isCompiledBinary ??
		detectCompiledBinary({
			embeddedAddon,
			env: process.env,
			importMetaUrl: import.meta.url,
		});
	const normalizedNativeDir = platform === "win32" ? nativeDir.toLowerCase() : nativeDir;
	// Legacy checkouts without optional platform dependencies can have an older
	// local addon while rebuilding; current packages declare pinned leaves and
	// validate all addon versions, including in this standalone source checkout.
	const isWorkspaceLoad =
		!isCompiledBinary &&
		!Object.hasOwn(packageJson.optionalDependencies ?? {}, `@oh-my-pi/pi-natives-${platformTag}`) &&
		!normalizedNativeDir.includes("\\node_modules\\") &&
		!normalizedNativeDir.includes("/node_modules/");
	const addonFilename = `pi_natives.${platformTag}.node`;
	const leafPackageDir =
		isCompiledBinary || isWorkspaceLoad
			? null
			: overrides.leafPackageDir === undefined
				? resolveLeafPackageDir(platformTag, addonFilename)
				: overrides.leafPackageDir;
	const stageFromNodeModules = shouldStageNodeModulesAddon({
		platform,
		isCompiledBinary,
		nativeDir: normalizedNativeDir,
	});

	const candidates = resolveLoaderCandidates({
		addonFilename,
		isCompiledBinary,
		stageFromNodeModules,
		nativeDir,
		leafPackageDir,
		execDir,
		versionedDir,
		userDataDir,
	});

	// Release validation compares `__piNativesBuildVersion()` — the version the
	// build pipeline stamps into the addon after linking
	// (`scripts/stamp-native-version.ts`) — with `package.json#version`, so a
	// `.node` from a different release is rejected at load time instead of
	// surfacing later as a silent `<sym> is not a function` crash from a
	// Windows locked-file update.

	return {
		platformTag,
		packageVersion,
		nativeDir,
		leafPackageDir,
		versionedDir,
		isCompiledBinary,
		stageFromNodeModules,
		addonFilename,
		candidates,
		isWorkspaceLoad,
		nativesDir,
	};
}
