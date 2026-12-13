import * as path from "node:path";
import { isMainThread } from "node:worker_threads";
import { cleanupStaleNativeVersions } from "./cache.js";
import { SUPPORTED_PLATFORMS } from "./constants.js";
import { buildHelpMessage, initLoaderContext } from "./context.js";
import {
	matchingEmbeddedAddonFile,
	maybeExtractEmbeddedAddon,
	maybeStageNodeModulesAddon,
	pruneStaleEmbeddedAddons,
	resolveRuntimeCandidates,
} from "./embedded.js";
import { recordLoadedAddon, validateLoadedBindings } from "./release.js";
import { startupMarker } from "./startup.js";

/** Open the selected addon once and initialize its async runtime after dlopen. */

/**
 * Install the addon's bounded Tokio runtime now that `dlopen` has returned and
 * the dynamic-loader lock is released. The Rust `#[module_init]` deliberately
 * does NOT build the runtime — spawning worker threads under the loader lock
 * deadlocks on some hosts — so it exposes `__ompInstallTokioRuntime` for the
 * loader to call once, before any async native runs. Best-effort: older addons
 * predating this export simply fall back to napi-rs's default runtime.
 */
function installNativeTokioRuntime(bindings: Record<string, unknown>): void {
	const install = bindings.__ompInstallTokioRuntime;
	if (typeof install !== "function") return;
	try {
		install();
		startupMarker("native:tokioRuntime:installed");
	} catch (err) {
		startupMarker(`native:tokioRuntime:failed:${err instanceof Error ? err.message : String(err)}`);
	}
}

/**
 * Point the addon at `<nativesDir>/grammars`, where the agent downloads the
 * tree-sitter grammars that load as WebAssembly on demand (pi-utils
 * `getNativeGrammarsDir()` resolves the same path). Version cleanup never
 * touches it: only release-version directories are removed. Older addons
 * predating the export link every grammar and need no directory.
 */
function configureGrammarDir(bindings: Record<string, unknown>, nativesDir: string): void {
	const setGrammarDir = bindings.__ompSetGrammarDir;
	if (typeof setGrammarDir === "function") setGrammarDir(path.join(nativesDir, "grammars"));
}

/**
 * Exports of each `.node` file this copy of the loader opened, by the path it
 * was opened at.
 * @type {Map<string, Record<string, unknown>>}
 */
const openedAddons = new Map<string, Record<string, unknown>>();

/**
 * Open one `.node` addon and return its exports, as `require` does for a
 * `.node` file. `process.dlopen` rather than `require`: Bun's `require` cannot
 * load any module from a path that contains `?` (it reads the path cut at the
 * `?`), and the addon's directory follows `HOME`, `PI_NATIVES_DIR` or the
 * install location, so it can hold one. `dlopen` takes the path as it is.
 *
 * Like `require`, it opens a file once and then returns the same exports:
 * `loadNative()` runs again on every call of the lazy entrypoints
 * (`clipboard.js`, `desktop.js`, …), and a second `dlopen` of the file runs the
 * addon's init again, which makes new classes that `instanceof` against the
 * first ones fails.
 * @param {string} candidate
 * @returns {Record<string, unknown>}
 */
export function openNativeAddon(candidate: string): Record<string, unknown> {
	const opened = openedAddons.get(candidate);
	if (opened) return opened;
	const addonModule = { exports: {} };
	process.dlopen(addonModule, candidate);
	openedAddons.set(candidate, addonModule.exports);
	return addonModule.exports;
}

export function loadNative(): Record<string, unknown> {
	startupMarker("native:loadNative:start");
	const ctx = initLoaderContext();

	const errors: string[] = [];
	const embeddedFile = matchingEmbeddedAddonFile(ctx);
	const embeddedCandidate = maybeExtractEmbeddedAddon(ctx, embeddedFile, errors);
	const stagedCandidate = embeddedCandidate ? null : maybeStageNodeModulesAddon(ctx, errors);
	const runtimeCandidates = resolveRuntimeCandidates({
		candidates: ctx.candidates,
		versionedDir: ctx.versionedDir,
		hasEmbedded: !!embeddedFile,
		embedded: embeddedCandidate,
		staged: stagedCandidate,
	});

	for (const candidate of runtimeCandidates) {
		try {
			startupMarker(`native:require:${path.basename(candidate)}`);
			const bindings = openNativeAddon(candidate);
			validateLoadedBindings(ctx, bindings, candidate);
			installNativeTokioRuntime(bindings);
			configureGrammarDir(bindings, ctx.nativesDir);
			recordLoadedAddon(bindings, candidate, ctx);
			// Only the launched binary prunes: after a rebuild, a worker of a
			// still-running session re-enters the older build's loader, whose
			// "other builds" include the binary now on disk. Workers would also
			// repeat the in-use probes (an `lsof` spawn per stale version on macOS).
			if (isMainThread) {
				cleanupStaleNativeVersions({ nativesDir: ctx.nativesDir, currentVersion: ctx.packageVersion });
				if (embeddedFile) pruneStaleEmbeddedAddons({ targetDir: ctx.versionedDir, keepHash: embeddedFile.hash });
			}
			startupMarker("native:loadNative:done");
			return bindings;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			errors.push(`${candidate}: ${message}`);
		}
	}

	if (!SUPPORTED_PLATFORMS.includes(ctx.platformTag)) {
		throw new Error(
			`Unsupported platform: ${ctx.platformTag}\n` +
				`Supported platforms: ${SUPPORTED_PLATFORMS.join(", ")}\n` +
				"If you need support for this platform, please open an issue.",
		);
	}
	const details = errors.map(error => `- ${error}`).join("\n");
	throw new Error(
		`Failed to load pi_natives native addon for ${ctx.platformTag}.\n\nTried:\n${details}\n\n${buildHelpMessage(ctx)}`,
	);
}
