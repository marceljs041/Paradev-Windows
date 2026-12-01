import { describe, expect, test } from "bun:test";
import { resolveTerminalShellKind, shellEscapePaths } from "./shellEscapePaths";

describe("shellEscapePaths", () => {
	test("keeps safe Windows paths bare for PowerShell", () => {
		expect(shellEscapePaths(["C:\\a\\b.txt"], "powershell")).toBe(
			"C:\\a\\b.txt",
		);
	});

	test("single-quotes PowerShell paths with spaces or quotes", () => {
		expect(
			shellEscapePaths(["C:\\My Files\\it's.txt", "D:\\$env\\x"], "powershell"),
		).toBe("'C:\\My Files\\it''s.txt' 'D:\\$env\\x'");
	});

	test("double-quotes cmd paths with spaces", () => {
		expect(shellEscapePaths(["C:\\My Files\\a.txt"], "cmd")).toBe(
			'"C:\\My Files\\a.txt"',
		);
	});

	test("uses POSIX quoting for POSIX shells", () => {
		expect(shellEscapePaths(["/tmp/a b"], "posix")).toBe("'/tmp/a b'");
	});
});

describe("resolveTerminalShellKind", () => {
	test("assumes PowerShell on Windows unless every path is POSIX", () => {
		expect(resolveTerminalShellKind(["C:\\a"], "windows")).toBe("powershell");
		expect(resolveTerminalShellKind(["/workspace/a"], "windows")).toBe("posix");
		expect(resolveTerminalShellKind(["C:\\a"], "mac")).toBe("posix");
	});
});
