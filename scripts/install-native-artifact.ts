#!/usr/bin/env bun
/** Install a version-matched host addon without compiling or importing the Rust engine project. */
import * as fs from "node:fs/promises";
import { createRequire } from "node:module";
import * as path from "node:path";
import { containsVersionStamp } from "../src/features/version/version-sentinel.ts";
import { resolveLocalHostAddon } from "./host-detect";
import { generateEnumExports } from "./gen-enums";

const args = process.argv.slice(2);
const options = new Map<string, string>();
for (let index = 0; index < args.length; index += 2) {
	const name = args[index];
	const value = args[index + 1];
	if ((name !== "--source" && name !== "--bindings") || !value || value.startsWith("--")) {
		throw new Error("Usage: bun run build [--source /path/to/addon.node --bindings /path/to/index.d.ts]");
	}
	options.set(name, value);
}
const engineAddon = options.get("--source");
const bindings = options.get("--bindings");
if (Boolean(engineAddon) !== Boolean(bindings)) {
	throw new Error("An engine addon must be paired with its generated --bindings index.d.ts");
}
const packageDir = path.resolve(import.meta.dir, "..");
const { version } = (await Bun.file(path.join(packageDir, "package.json")).json()) as { version: string };
const { filename } = resolveLocalHostAddon({ platform: process.platform, arch: process.arch });
const require_ = createRequire(import.meta.url);
const source = engineAddon
	? path.resolve(engineAddon)
	: require_.resolve(`@oh-my-pi/pi-natives-${process.platform}-${process.arch}`);
const bytes = await fs.readFile(source);
if (!containsVersionStamp(bytes, version)) {
	throw new Error(`Native artifact ${source} does not carry the required ${version} version stamp`);
}
if (bindings) await fs.access(path.resolve(bindings));
const probe =
	`const m = { exports: {} }; process.dlopen(m, ${JSON.stringify(source)}); ` +
	`if (m.exports.__piNativesBuildVersion?.() !== ${JSON.stringify(version)}) process.exit(1);`;
const child = Bun.spawn([process.execPath, "-e", probe], { stdout: "ignore", stderr: "pipe" });
const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
if (exitCode !== 0) throw new Error(`Native artifact ${source} failed to load at version ${version}: ${stderr.trim()}`);

const destination = path.join(packageDir, "artifacts", filename);
await fs.mkdir(path.dirname(destination), { recursive: true });
const temporary = `${destination}.tmp.${process.pid}`;
try {
	await fs.copyFile(source, temporary);
	await fs.rename(temporary, destination);
} catch (error) {
	await fs.rm(temporary, { force: true });
	throw error;
}
if (bindings) {
	await fs.copyFile(path.resolve(bindings), path.join(packageDir, "src/contracts/native.d.ts"));
	await generateEnumExports();
}
console.log(`Installed ${filename} at version ${version}`);
