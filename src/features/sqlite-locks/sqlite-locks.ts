import type * as Native from "#contracts/native.js";
import { loadNative } from "#client";

let bindings: Record<string, unknown> | undefined;

/**
 * Load the addon on first use, so importing this module (pi-utils' SQLite
 * helpers) costs nothing in processes that never open a database. An addon
 * built before these exports existed (a stale local build, or PR CI, which
 * tests against main's newest addon) yields `undefined`: the store still opens,
 * unprotected, and `ensureSqliteLockShim` reports it.
 */
function native<Key extends "installSqliteLockShim" | "heldFileKind">(
	symbolName: Key,
): (typeof Native)[Key] | undefined {
	bindings ??= loadNative();
	const value = bindings[symbolName];
	return typeof value === "function" ? (value as (typeof Native)[Key]) : undefined;
}

/** See `installSqliteLockShim` in `index.d.ts`; `false` from an addon predating it. */
export function installSqliteLockShim() {
	return native("installSqliteLockShim")?.() ?? false;
}

/** See `heldFileKind` in `index.d.ts`; `null` from an addon predating it. */
export function heldFileKind(path: string): Native.HeldFileKind | null {
	return native("heldFileKind")?.(path) ?? null;
}
