import type { NativeAddonStatus, ValidateLoadedBindingsContext } from "#contracts/loader.js";
import type { VersionProtocol } from "#contracts/version.js";
import * as fs from "node:fs";
import { CLASS_STUB_PLAIN_STATICS } from "./constants.js";
let versionProtocol: VersionProtocol;

/** Called by the root client once to provide release validation without coupling features. */
export function installVersionProtocol(protocol: VersionProtocol): void {
	if (versionProtocol && versionProtocol !== protocol) throw new Error("Native version protocol already configured");
	versionProtocol = protocol;
}
/**
 * Before release identities existed, published native addons still shared
 * this stable core ABI. Let those on-disk addons bridge a package-version bump
 * when they expose the signature; keep every identified addon and a current
 * on-disk file paired with resident old exports on the strict path below.
 */
function isCompatiblePreSentinelNativeAddon(bindings: Record<string, unknown>, diskHasExpectedStamp: boolean): boolean {
	if (diskHasExpectedStamp) return false;
	if (versionProtocol.bindingsHaveReleaseIdentity(bindings)) return false;
	return (
		typeof bindings.countTokens === "function" &&
		typeof bindings.executeShell === "function" &&
		typeof bindings.visibleWidth === "function" &&
		typeof bindings.DesktopSession === "function" &&
		typeof bindings.DesktopSession.prototype?.capture === "function" &&
		typeof bindings.DesktopSession.prototype?.execute === "function" &&
		typeof bindings.DesktopSession.prototype?.close === "function"
	);
}

export function validateLoadedBindings(
	ctx: ValidateLoadedBindingsContext,
	bindings: Record<string, unknown>,
	candidate: string,
): void {
	// Legacy source checkouts without pinned optional platform leaves may still
	// run an older local addon while rebuilding it. A published package or this
	// standalone project declares optionalDependencies and validates its addon
	// version strictly, including during local development.
	if (ctx.isWorkspaceLoad) return;
	const residentVersion = versionProtocol.bindingsReleaseVersion(bindings);
	if (residentVersion === ctx.packageVersion) return;

	// The bindings report another release (or none). Distinguish two failure
	// modes by what the file on disk carries:
	//   - disk stale: the `.node` on disk predates this loader (its own build);
	//     reinstalling re-syncs the file.
	//   - process stale: an in-place upgrade landed a new release on disk while
	//     this process still holds the previous addon generation resident in the
	//     dynamic-loader's native-module cache. `require` returns those old
	//     exports, which report the PRIOR release — disk is already consistent,
	//     so reinstall is a no-op and only restarting the process re-syncs.
	// Resident exports alone cannot tell these apart: `require` returns the
	// same exports in both cases. The restart diagnosis is valid only when the
	// selected file itself carries the current stamp; otherwise a restart would
	// simply reload stale disk.
	let diskHasExpectedStamp = false;
	try {
		diskHasExpectedStamp = versionProtocol.containsVersionStamp(fs.readFileSync(candidate), ctx.packageVersion);
	} catch {
		// The successful require above normally guarantees readability. If the
		// file disappears concurrently, retain the safe reinstall diagnosis.
	}
	if (isCompatiblePreSentinelNativeAddon(bindings, diskHasExpectedStamp)) return;
	if (residentVersion && diskHasExpectedStamp) {
		throw new Error(
			`Loaded ${candidate}, which reports @oh-my-pi/pi-natives@${residentVersion}, but this loader is ` +
				`@${ctx.packageVersion}. omp was upgraded to ${ctx.packageVersion} while this session was running; ` +
				`the ${residentVersion} addon is still resident in this process. Disk is already consistent — ` +
				`restart omp to pick up ${ctx.packageVersion} (reinstalling changes nothing).`,
		);
	}
	throw new Error(
		`Loaded ${candidate} but it reports ${residentVersion ? `@oh-my-pi/pi-natives@${residentVersion}` : "no release version"}, ` +
			`not the @${ctx.packageVersion} this loader expects. The .node file on disk is from a different ` +
			"release than this loader — reinstall to re-sync.",
	);
}

/**
 * Identity of the addon `loadNative()` returned, in the shape the
 * missing-export diagnostic reports. Null until a load succeeds.
 * @type {{ path: string; version: string | null; packageVersion: string; stale: boolean } | null}
 */
let loadedAddon: NativeAddonStatus | null = null;

/**
 * Describe a loaded addon so a symbol it predates can name the file, the
 * release the file came from, and the release this tree expects.
 * @param {Record<string, unknown>} bindings
 * @param {string} candidate
 * @param {{ packageVersion: string }} ctx
 */
function describeLoadedAddon(
	bindings: Record<string, unknown>,
	candidate: string,
	ctx: ValidateLoadedBindingsContext,
): NativeAddonStatus {
	const version = versionProtocol.bindingsReleaseVersion(bindings);
	return {
		path: candidate,
		version,
		packageVersion: ctx.packageVersion,
		stale: version !== ctx.packageVersion,
	};
}

export function recordLoadedAddon(
	bindings: Record<string, unknown>,
	candidate: string,
	ctx: ValidateLoadedBindingsContext,
): void {
	loadedAddon = describeLoadedAddon(bindings, candidate, ctx);
}

/**
 * The addon behind this process's `@oh-my-pi/pi-natives` exports.
 * @returns {{ path: string; version: string | null; packageVersion: string; stale: boolean } | null}
 */
export function nativeAddonStatus(): NativeAddonStatus | null {
	return loadedAddon;
}

/**
 * Stand-in for an export the loaded addon does not provide.
 *
 * A workspace tree tolerates a release mismatch on purpose: a checkout that
 * pulled a new release keeps running until a matching addon can be installed
 * (see `validateLoadedBindings`), and PR CI loads release addons under a newer
 * checkout the same way. Such an addon has no value for any symbol added after
 * its build, so a bare `undefined` export surfaced as `<symbol> is not a
 * function` — every `write` call in a tree that pulled the read-projection
 * guard, for one — with nothing naming the stale addon.
 *
 * Only a stale addon gets the stub. On a current addon an absent export is not
 * version drift but a symbol this build does not implement, and callers probe
 * for exactly that (`typeof native.x === "function"`); they must keep seeing
 * `undefined`.
 * @param {string} symbolName
 * @param {ReturnType<typeof nativeAddonStatus>} [addon]
 * @returns {((...args: unknown[]) => never) | undefined}
 */
export function missingNativeExport(
	symbolName: string,
	addon: NativeAddonStatus | null = loadedAddon,
): ((...args: unknown[]) => never) | undefined {
	if (!addon?.stale) return undefined;
	return () => {
		throw new Error(missingNativeExportMessage(symbolName, addon));
	};
}

/**
 * Class counterpart of {@link missingNativeExport}: a stand-in that fails with
 * the addon's identity attached instead of as a bare `undefined` export, which
 * surfaces as `undefined is not a constructor` at the callsite and names
 * nothing.
 *
 * Same staleness rule as the function stub: only a stale addon gets a
 * stand-in, so `typeof native.Thing === "function"` capability probes against
 * a current addon keep their meaning.
 *
 * Several of these classes are entered through a static rather than a
 * constructor — `FileLock.tryAcquire`, `IpcServer.listen`, `Process.fromPid`,
 * `PowerAssertion.start` — so the stand-in answers any other static read with
 * the same diagnostic. Only a stale addon reaches it, and only for a class
 * that addon does not carry, so nothing on a healthy tree meets a proxy.
 * @param {string} symbolName
 * @param {ReturnType<typeof nativeAddonStatus>} [addon]
 * @returns {(new (...args: unknown[]) => never) | undefined}
 */
export function missingNativeClass(
	symbolName: string,
	addon: NativeAddonStatus | null = loadedAddon,
): (new (...args: unknown[]) => never) | undefined {
	if (!addon?.stale) return undefined;
	const stub = class MissingNativeClass {
		constructor() {
			throw new Error(missingNativeExportMessage(symbolName, addon));
		}
	};
	return new Proxy(stub, {
		get(target, key, receiver) {
			if (typeof key === "symbol" || Object.hasOwn(CLASS_STUB_PLAIN_STATICS, key))
				return Reflect.get(target, key, receiver);
			throw new Error(missingNativeExportMessage(`${symbolName}.${key}`, addon));
		},
	}) as unknown as new (...args: unknown[]) => never;
}

/**
 * Actionable text for {@link missingNativeExport}. `addon` is injectable so the
 * wording can be pinned without a stale `.node` on disk.
 * @param {string} symbolName
 * @param {ReturnType<typeof nativeAddonStatus>} [addon]
 * @returns {string}
 */
export function missingNativeExportMessage(symbolName: string, addon: NativeAddonStatus | null = loadedAddon): string {
	const rebuild = "reinstall it or run `bun run build --source <addon.node> --bindings <index.d.ts>`";
	if (!addon) return `@oh-my-pi/pi-natives does not export \`${symbolName}\`; ${rebuild}.`;
	if (!addon.stale) {
		return `@oh-my-pi/pi-natives export \`${symbolName}\` is missing from ${addon.path}; ${rebuild}.`;
	}
	const loaded = addon.version
		? `the @oh-my-pi/pi-natives@${addon.version} addon`
		: "an addon without a release stamp";
	return (
		`@oh-my-pi/pi-natives export \`${symbolName}\` is missing: ${addon.path} is ${loaded}, not ` +
		`@${addon.packageVersion} — ${rebuild}.`
	);
}
