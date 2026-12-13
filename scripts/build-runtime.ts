import * as fs from "node:fs/promises";
import * as path from "node:path";

const packageDir = path.resolve(import.meta.dir, "..");
const sourceDir = path.join(packageDir, "src");
const outputDir = path.join(packageDir, "dist");
const check = process.argv.includes("--check");
const transpiler = new Bun.Transpiler({ loader: "ts", target: "node" });

async function emitDirectory(directory: string): Promise<void> {
	for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
		const source = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			await emitDirectory(source);
			continue;
		}
		if (!entry.isFile() || !entry.name.endsWith(".ts") || entry.name.endsWith(".d.ts")) continue;
		const output = path.join(outputDir, path.relative(sourceDir, source).replace(/\.ts$/, ".js"));
		const compiled = transpiler.transformSync(await fs.readFile(source, "utf8"));
		if (check) {
			if ((await Bun.file(output).text()) !== compiled) throw new Error(`Runtime output is stale: ${output}`);
			continue;
		}
		await fs.mkdir(path.dirname(output), { recursive: true });
		await fs.writeFile(output, compiled);
	}
}

await emitDirectory(sourceDir);
