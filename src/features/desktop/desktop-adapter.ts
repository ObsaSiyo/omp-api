import type * as Native from "#contracts/native.js";
import { REQUIRED_GETTERS, REQUIRED_METHODS } from "./constants.js";

/** Require the current desktop ABI; partial legacy emulation cannot preserve input ownership. */
export function adaptDesktopSession(NativeDesktopSession: unknown): typeof Native.DesktopSession {
	const prototype = (NativeDesktopSession as { prototype?: Record<string, unknown> } | null | undefined)?.prototype;
	const missing = [
		...REQUIRED_METHODS.filter(method => typeof prototype?.[method] !== "function"),
		...REQUIRED_GETTERS.filter(getter => !prototype || !(getter in prototype)),
	];
	if (missing.length === 0) {
		return NativeDesktopSession as typeof Native.DesktopSession;
	}
	// The shared native entrypoint is also imported by non-desktop tools. Keep
	// their imports usable, but never emulate the new ABI with unsafe fallbacks.
	return class UnsupportedDesktopSession {
		constructor() {
			throw new Error(
				`Unsupported: desktop native addon is outdated (missing ${missing.join(", ")}). Reinstall @oh-my-pi/pi-natives with a matching addon.`,
			);
		}
	} as unknown as typeof Native.DesktopSession;
}
