import type * as Native from "#contracts/native.js";
import { adaptDesktopSession } from "./desktop-adapter.js";
import { loadNative, missingNativeExport } from "#client";

let DesktopSession: typeof Native.DesktopSession | undefined;

/**
 * Construct a desktop session without loading the native addon until the
 * computer worker receives its initialization message.
 */
export function createDesktopSession(options: Native.DesktopSessionOptions): Native.DesktopSession {
	DesktopSession ??= adaptDesktopSession(loadNative().DesktopSession);
	return new DesktopSession(options);
}

// An older addon can lack Escape exports; fall back to a stub that names the
// rebuild instead of exposing undefined to the caller.

/** Physical-Escape stops counted under `key`, loading the native addon on first use. */
export function desktopEscapeStops(key: string): number {
	return (
		(loadNative() as Partial<typeof Native>).desktopEscapeStops ??
		(missingNativeExport("desktopEscapeStops") as typeof Native.desktopEscapeStops)
	)(key);
}

/** Drop the stop count kept under `key`. */
export function forgetDesktopEscapeStops(key: string): void {
	(
		(loadNative() as Partial<typeof Native>).forgetDesktopEscapeStops ??
		(missingNativeExport("forgetDesktopEscapeStops") as typeof Native.forgetDesktopEscapeStops)
	)(key);
}

/** Invalidate this process's event taps before it exits (see the native doc). A stale
 * workspace addon without the export holds no such taps. */
export function closeDesktopEventTaps(): void {
	(loadNative() as Partial<typeof Native>).closeDesktopEventTaps?.();
}

/**
 * Sample every on-screen window, popup menus and system panels included,
 * loading the native addon on first use. Needs no desktop session.
 */
export function desktopWindowRoster(): Native.DesktopRosterWindow[] {
	return (
		(loadNative() as Partial<typeof Native>).desktopWindowRoster ??
		(missingNativeExport("desktopWindowRoster") as typeof Native.desktopWindowRoster)
	)();
}
