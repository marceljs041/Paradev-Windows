import { describe, expect, test } from "bun:test";
import {
	buildHostSetupCommand,
	buildHostsAddCommand,
	isValidHostTarget,
	isValidSshTarget,
} from "./buildHostsAddCommand";

describe("buildHostsAddCommand", () => {
	test("quotes the target so the shell passes it to ssh as one word", () => {
		const command = buildHostsAddCommand("me@box; rm -rf ~", "org-1");
		expect(command).toEndWith(
			"superset hosts add --org org-1 'me@box; rm -rf ~'",
		);
		expect(command).toStartWith("export SUPERSET_ORGANIZATION_ID=org-1; ");
	});
});

describe("isValidSshTarget", () => {
	test("accepts destinations and refuses ssh options and spaces", () => {
		expect(isValidSshTarget("me@box.example.com")).toBe(true);
		expect(isValidSshTarget("devbox")).toBe(true);
		expect(isValidSshTarget("-oProxyCommand=evil")).toBe(false);
		expect(isValidSshTarget("me@box extra")).toBe(false);
		expect(isValidSshTarget("")).toBe(false);
	});
});

describe("buildHostSetupCommand on Windows", () => {
	test("spells the WSL setup for cmd.exe", () => {
		expect(
			buildHostSetupCommand({
				kind: "wsl",
				target: "Ubuntu-24.04",
				organizationId: "org-1",
				windows: true,
			}),
		).toBe(
			'set "SUPERSET_ORGANIZATION_ID=org-1" && (superset auth whoami >nul 2>&1 || superset auth login --organization org-1) && superset hosts add-wsl Ubuntu-24.04 --org org-1 --yes',
		);
	});

	test("refuses targets that would break out of the cmd.exe line", () => {
		expect(isValidHostTarget("ssh", "me@box", true)).toBe(true);
		expect(isValidHostTarget("ssh", "me@box&calc", true)).toBe(false);
		expect(isValidHostTarget("wsl", "Ubuntu", true)).toBe(true);
		expect(isValidHostTarget("wsl", "Ubuntu&calc", true)).toBe(false);
		expect(isValidHostTarget("wsl", "Ubuntu", false)).toBe(false);
	});
});
