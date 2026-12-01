import { describe, expect, it } from "bun:test";
import { addAccountCommand } from "../addAccountCommand";
import { switchSignInCommand } from "../switchSignInCommand";
import { isWindowsHost } from "./windowsLoginCommand";

const host = { platform: "win32", homeDir: "C:\\Users\\me" };

describe("Windows login commands", () => {
	it("sets the profile dir with cmd.exe syntax", () => {
		expect(addAccountCommand("claude", "work", "subscription", host)).toBe(
			'mkdir "C:\\Users\\me\\.claude-work" 2>nul & set "CLAUDE_CONFIG_DIR=C:\\Users\\me\\.claude-work" && claude auth login',
		);
		expect(addAccountCommand("codex", "work", "subscription", host)).toBe(
			'mkdir "C:\\Users\\me\\.codex-work" 2>nul & set "CODEX_HOME=C:\\Users\\me\\.codex-work" && codex login',
		);
	});

	it("marks a Claude API login only after it succeeds", () => {
		expect(addAccountCommand("claude", "api", "api_key", host)).toBe(
			'mkdir "C:\\Users\\me\\.claude-api" 2>nul & set "CLAUDE_CONFIG_DIR=C:\\Users\\me\\.claude-api" && claude auth login --console && (echo claude)>"C:\\Users\\me\\.claude-api\\.superset-api-billing"',
		);
	});

	it("reads the Codex key in PowerShell with no echo", () => {
		const command = addAccountCommand("codex", "api", "api_key", host);
		expect(command).toStartWith('powershell -NoLogo -NoProfile -Command "');
		expect(command).toContain("Read-Host 'OpenAI API key' -AsSecureString");
		expect(command).toContain("$env:CODEX_HOME = 'C:\\Users\\me\\.codex-api'");
		expect(command.slice(command.indexOf('"') + 1, -1)).not.toContain('"');
	});

	it("re-signs the default login bare and a profile in its dir", () => {
		const login = {
			agent: "claude" as const,
			credentialKind: "subscription" as const,
		};
		expect(switchSignInCommand({ ...login, selection: null }, host)).toBe(
			"claude auth login",
		);
		expect(
			switchSignInCommand({ ...login, selection: "D:\\it's\\.claude-2" }, host),
		).toContain(
			'set "CLAUDE_CONFIG_DIR=D:\\it\'s\\.claude-2" && claude auth login',
		);
	});

	it("keeps POSIX commands for other hosts", () => {
		expect(isWindowsHost({ platform: "darwin", homeDir: "/Users/me" })).toBe(
			false,
		);
		expect(isWindowsHost(undefined)).toBe(false);
		expect(
			addAccountCommand("claude", "work", "subscription", {
				platform: "linux",
				homeDir: "/home/me",
			}),
		).toBe('CLAUDE_CONFIG_DIR="$HOME/.claude-work" claude auth login');
	});
});
