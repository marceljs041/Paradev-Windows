import { describe, expect, it } from "bun:test";
import { detectPackageManager } from "./detect-package-manager";

describe("detectPackageManager", () => {
	it("detects winget on Windows", async () => {
		const calls: string[] = [];
		const result = await detectPackageManager({
			platform: "win32",
			run: async (command) => {
				calls.push(command);
				return "v1.9.25200\r\n";
			},
		});
		expect(calls).toEqual(["winget"]);
		expect(result).toEqual({
			installed: true,
			version: "1.9.25200",
			manager: "winget",
		});
	});

	it("detects Homebrew elsewhere", async () => {
		const result = await detectPackageManager({
			platform: "darwin",
			run: async () => "Homebrew 4.4.1\n",
		});
		expect(result).toEqual({
			installed: true,
			version: "4.4.1",
			manager: "brew",
		});
	});

	it("reports a missing manager", async () => {
		const result = await detectPackageManager({
			platform: "win32",
			run: async () => {
				throw Object.assign(new Error("spawn winget ENOENT"), {
					code: "ENOENT",
				});
			},
		});
		expect(result).toEqual({
			installed: false,
			version: null,
			manager: "winget",
		});
	});
});
