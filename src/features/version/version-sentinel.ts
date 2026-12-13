import { LEGACY_SENTINEL_RE, VERSION_STAMP_MAGIC } from "./constants.js";
export { VERSION_STAMP_MAGIC, VERSION_STAMP_SIZE } from "./constants.js";

/**
 * Addon release-identity helpers shared by the native loader, the embed
 * pipeline, and the post-link stamp tool (`scripts/stamp-native-version.ts`).
 *
 * Kept in its own module so `scripts/embed-native.ts` can reuse them without
 * importing `loader-state.js` and the rest of the runtime loader.
 *
 * Current addons carry a fixed-size stamp slot (`VERSION_STAMP_MAGIC` + the
 * release version + NUL padding) written after linking and reported by
 * `__piNativesBuildVersion()`. Addons published before that exported a
 * per-release `__piNativesV{major}_{minor}_{patch}` function instead; those
 * are still recognized so an old module resident across an in-place upgrade
 * is diagnosed correctly.
 */

/**
 * Check whether addon bytes carry the stamp for exactly `version` (a stamp for
 * `18.1.10` must not satisfy a lookup for `18.1.1`, so the version must be
 * followed by the slot's NUL padding).
 */
export function containsVersionStamp(bytes: Uint8Array, version: string): boolean {
	if (version.length === 0) return false;
	const needle = Buffer.from(`${VERSION_STAMP_MAGIC}${version}\0`, "utf8");
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).indexOf(needle) !== -1;
}

/**
 * Check whether pre-stamp addon bytes export the legacy sentinel for exactly
 * `version` (`__piNativesV18_3_2`, not a longer `__piNativesV18_3_20`). The
 * loader accepts such an addon for that release, so embedding may too.
 */
export function containsLegacyVersionSentinel(bytes: Uint8Array, version: string): boolean {
	if (version.length === 0) return false;
	const haystack = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const needle = Buffer.from(`__piNativesV${version.replace(/[^A-Za-z0-9]/g, "_")}`, "utf8");
	for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
		const next = haystack[at + needle.length];
		const continues =
			next !== undefined &&
			((next >= 0x30 && next <= 0x39) ||
				(next >= 0x41 && next <= 0x5a) ||
				(next >= 0x61 && next <= 0x7a) ||
				next === 0x5f);
		if (!continues) return true;
	}
	return false;
}

/**
 * Release version a loaded addon reports: the post-link stamp for current
 * addons, the legacy sentinel export name for pre-stamp releases, `null` for
 * unstamped builds and addons that predate both.
 */
export function bindingsReleaseVersion(bindings: Record<string, unknown>): string | null {
	const report = bindings.__piNativesBuildVersion;
	if (typeof report === "function") {
		try {
			const version: unknown = report();
			return typeof version === "string" && version.length > 0 ? version : null;
		} catch {
			return null;
		}
	}
	for (const key of Object.keys(bindings)) {
		const match = LEGACY_SENTINEL_RE.exec(key);
		if (match) return match[1].replace(/_/g, ".");
	}
	return null;
}

/**
 * True when the bindings identify their release at all (stamp reader or
 * legacy sentinel), i.e. they are not a pre-sentinel addon.
 */
export function bindingsHaveReleaseIdentity(bindings: Record<string, unknown>): boolean {
	return (
		typeof bindings.__piNativesBuildVersion === "function" ||
		Object.keys(bindings).some(key => LEGACY_SENTINEL_RE.test(key))
	);
}
