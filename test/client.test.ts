import { expect, test } from "bun:test";
import { client } from "../src/index";

test.skipIf(process.platform === "win32")(
	"loads the path feature without loading the addon on other platforms",
	async () => {
		const path = await client.load("path");
		const input = "C:\\Users\\someone\\file.txt";
		expect(path.expandWindowsLongPath(input)).toBe(input);
	},
);
