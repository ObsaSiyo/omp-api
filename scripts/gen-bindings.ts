#!/usr/bin/env bun
/** Regenerate the npm loader types from a version-matched checkout of omp-engine. */
import * as fs from "node:fs/promises";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";

const [flag, enginePath, extra] = process.argv.slice(2);
if (flag !== "--engine" || !enginePath || extra) {
	throw new Error("Usage: bun run gen:bindings --engine /path/to/omp-engine");
}
const engineRoot = path.resolve(enginePath);
const version = z.object({ version: z.string() });
const workspace = z
	.object({ workspace: z.object({ package: version }) })
	.parse(Bun.TOML.parse(await Bun.file(path.join(engineRoot, "Cargo.toml")).text()));
const engineVersion = workspace.workspace.package.version;
const packageDir = path.resolve(import.meta.dir, "..");
const pkg = version.parse(await Bun.file(path.join(packageDir, "package.json")).json());
if (engineVersion !== pkg.version) {
	throw new Error(`Engine version ${engineVersion} does not match native package ${pkg.version}`);
}
const require_ = createRequire(import.meta.url);
const napiManifestPath = require_.resolve("@napi-rs/cli/package.json");
const napiManifest = require_(napiManifestPath) as { bin?: { napi?: string } };
if (!napiManifest.bin?.napi) throw new Error("@napi-rs/cli has no napi binary entry");
const napiBin = path.join(path.dirname(napiManifestPath), napiManifest.bin.napi);
const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-native-bindings-"));
try {
	const args = [
		napiBin,
		"build",
		"--manifest-path",
		path.join(engineRoot, "crates/natives/Cargo.toml"),
		"--package-json-path",
		path.join(packageDir, "package.json"),
		"--platform",
		"--no-js",
		"--dts",
		"index.d.ts",
		"-o",
		outputDir,
		"--profile",
		Bun.env.OMP_NATIVE_CARGO_PROFILE?.trim() || "local",
	];
	const build = Bun.spawn([process.execPath, ...args], { cwd: engineRoot, stdout: "inherit", stderr: "inherit" });
	const exitCode = await build.exited;
	if (exitCode !== 0) throw new Error(`napi declaration build failed (exit ${exitCode})`);
	const declarations = await fs.readFile(path.join(outputDir, "index.d.ts"));
	if (!declarations.length) throw new Error("napi build produced no TypeScript declarations");
	await fs.writeFile(path.join(packageDir, "src/contracts/native.d.ts"), declarations);
	const generate = Bun.spawn([process.execPath, path.join(import.meta.dir, "gen-enums.ts")], {
		cwd: packageDir,
		stdout: "inherit",
		stderr: "inherit",
	});
	if ((await generate.exited) !== 0) throw new Error("native enum exports generation failed");
} finally {
	await fs.rm(outputDir, { recursive: true, force: true });
}
