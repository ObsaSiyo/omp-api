import { loadNative, missingNativeExportMessage } from "#client";

let bindings: Record<string, unknown> | undefined;

/** Load the addon once; an addon built before these helpers existed fails with rebuild guidance. */
function nativePathFn(symbolName: "expandWindowsLongPath" | "getWindowsShortPath"): (path: string) => string {
	bindings ??= loadNative();
	const fn = bindings[symbolName];
	if (typeof fn !== "function") throw new Error(missingNativeExportMessage(symbolName));
	return fn as (path: string) => string;
}

/** Expand Windows 8.3 components without resolving symlinks or junctions. Load the addon only on Windows. */
export function expandWindowsLongPath(path: string): string {
	return process.platform === "win32" ? nativePathFn("expandWindowsLongPath")(path) : path;
}

/** Get the existing Windows 8.3 spelling. Load the addon only on Windows; preserve paths on other platforms. */
export function getWindowsShortPath(path: string): string {
	return process.platform === "win32" ? nativePathFn("getWindowsShortPath")(path) : path;
}
