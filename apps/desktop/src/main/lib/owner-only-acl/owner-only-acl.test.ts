import { describe, expect, it } from "bun:test";
import { restrictToOwner } from "./owner-only-acl";

describe("restrictToOwner", () => {
	it("drops inherited entries and grants only the user and SYSTEM", async () => {
		const calls: string[][] = [];
		await restrictToOwner("C:\\Users\\me\\.paradev\\auth-token.enc", {
			platform: "win32",
			env: { USERDOMAIN: "PC" },
			runner: async (args) => {
				calls.push(args);
			},
		});
		expect(calls).toHaveLength(1);
		const [path, ...rest] = calls[0] ?? [];
		expect(path).toBe("C:\\Users\\me\\.paradev\\auth-token.enc");
		expect(rest.slice(0, 2)).toEqual(["/inheritance:r", "/grant:r"]);
		expect(rest[2]).toMatch(/^PC\\.+:F$/);
		expect(rest[3]).toBe("*S-1-5-18:F");
	});

	it("does nothing outside Windows", async () => {
		let called = false;
		await restrictToOwner("/tmp/x", {
			platform: "darwin",
			runner: async () => {
				called = true;
			},
		});
		expect(called).toBe(false);
	});
});
