import * as path from "node:path";

const [feature, ...args] = process.argv.slice(2);
const benchmarks = ["grep", "ipc", "text", "workspace"] as const;
if (!feature || !benchmarks.some(name => name === feature)) {
	throw new Error(`Usage: bun scripts/bench.ts <${benchmarks.join("|")}> [args]`);
}

const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "bench", `${feature}.ts`), ...args], {
	cwd: process.cwd(),
	stdout: "inherit",
	stderr: "inherit",
});
process.exit(await child.exited);
