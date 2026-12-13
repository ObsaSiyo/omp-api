import { expect, test } from "bun:test";
import { NativeOAuthCallback } from "@oh-my-pi/pi-natives";

test("native OAuth validates schemes before starting a receiver", async () => {
	expect(() => new NativeOAuthCallback({ scheme: "../another-handler" })).toThrow();
	const receiver = new NativeOAuthCallback({ scheme: "omp-native-test" });
	await receiver.dispose();
});
