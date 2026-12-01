import { describe, expect, test } from "bun:test";
import { parseWslUncPath } from "./wsl-folders";

describe("parseWslUncPath", () => {
	test("maps a WSL folder to its distro and Linux path", () => {
		expect(
			parseWslUncPath("\\\\wsl.localhost\\Ubuntu\\home\\me\\repo"),
		).toEqual({ distro: "Ubuntu", linuxPath: "/home/me/repo" });
		expect(parseWslUncPath("\\\\wsl$\\Debian\\srv\\")).toEqual({
			distro: "Debian",
			linuxPath: "/srv",
		});
		expect(parseWslUncPath("\\\\WSL.LOCALHOST\\Ubuntu")).toEqual({
			distro: "Ubuntu",
			linuxPath: "/",
		});
	});

	test("leaves Windows folders alone", () => {
		expect(parseWslUncPath("C:\\Users\\me\\repo")).toBeNull();
		expect(parseWslUncPath("\\\\server\\share\\repo")).toBeNull();
	});
});
