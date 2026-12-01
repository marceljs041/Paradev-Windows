import { describe, expect, it } from "bun:test";
import {
	decodeCredentialBlob,
	type PowerShellRunner,
	READ_CREDENTIAL_SCRIPT,
	readWindowsCredential,
} from "./windows-credential";

function fakeRunner(stdout: string) {
	const calls: Array<{ script: string; env: Record<string, string> }> = [];
	const runner: PowerShellRunner = async (script, env) => {
		calls.push({ script, env });
		return stdout;
	};
	return { runner, calls };
}

describe("readWindowsCredential", () => {
	it("passes the target through the environment and decodes the blob", async () => {
		const { runner, calls } = fakeRunner(
			`ok:${Buffer.from('{"a":1}', "utf8").toString("base64")}\r\n`,
		);
		const value = await readWindowsCredential("gemini:antigravity", {
			runner,
			platform: "win32",
		});
		expect(value).toBe('{"a":1}');
		expect(calls[0]?.env).toEqual({
			PARADEV_CREDENTIAL_TARGET: "gemini:antigravity",
		});
		expect(calls[0]?.script).not.toContain("gemini");
		expect(READ_CREDENTIAL_SCRIPT).toContain("$env:PARADEV_CREDENTIAL_TARGET");
	});

	it("returns null when the credential is missing or the runner fails", async () => {
		expect(
			await readWindowsCredential("x", {
				runner: fakeRunner("").runner,
				platform: "win32",
			}),
		).toBeNull();
		expect(
			await readWindowsCredential("x", {
				runner: async () => {
					throw new Error("powershell missing");
				},
				platform: "win32",
			}),
		).toBeNull();
	});

	it("does not run on other platforms", async () => {
		const { runner, calls } = fakeRunner("ok:");
		expect(
			await readWindowsCredential("x", { runner, platform: "darwin" }),
		).toBeNull();
		expect(calls).toHaveLength(0);
	});
});

describe("decodeCredentialBlob", () => {
	it("reads UTF-8 and UTF-16LE blobs", () => {
		expect(decodeCredentialBlob(Buffer.from("token-é", "utf8"))).toBe(
			"token-é",
		);
		expect(decodeCredentialBlob(Buffer.from("token", "utf16le"))).toBe("token");
	});
});
