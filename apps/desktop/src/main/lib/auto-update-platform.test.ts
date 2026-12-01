import { describe, expect, it } from "bun:test";
import { isAutoUpdatePlatform } from "./auto-update-platform";

describe("isAutoUpdatePlatform", () => {
	it("updates on macOS, Linux and Windows", () => {
		expect(isAutoUpdatePlatform("darwin")).toBe(true);
		expect(isAutoUpdatePlatform("linux")).toBe(true);
		expect(isAutoUpdatePlatform("win32")).toBe(true);
	});

	it("does not update on other platforms", () => {
		expect(isAutoUpdatePlatform("freebsd")).toBe(false);
	});
});
