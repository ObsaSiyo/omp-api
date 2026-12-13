import type * as Native from "#contracts/native.js";
import { loadNative } from "#client";

function bindings(): typeof Native {
	return loadNative() as typeof Native;
}

/** Copy text to the clipboard, loading the native addon on first use. */
export function copyToClipboard(text: string): void {
	return bindings().copyToClipboard(text);
}

/** Read an image from the clipboard, loading the native addon on first use. */
export function readImageFromClipboard() {
	return bindings().readImageFromClipboard();
}

/** Read plain text from the clipboard, loading the native addon on first use. */
export function readTextFromClipboard() {
	return bindings().readTextFromClipboard();
}
