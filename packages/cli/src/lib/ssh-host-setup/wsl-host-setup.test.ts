import { describe, expect, test } from "bun:test";
import { serverEnv, serverEnvPrefix } from "./server-env";
import { launchdPlist, systemdUnit } from "./service";
import { parseWslDistros, wslScriptArgv } from "./wsl-session";

describe("wsl session", () => {
	test("reads wsl -l -q output, which is UTF-16LE", () => {
		const output = Buffer.from("Ubuntu\r\ndocker-desktop\r\n", "utf16le");
		expect(parseWslDistros(output)).toEqual(["Ubuntu", "docker-desktop"]);
	});

	test("sends the script base64-encoded so wsl.exe cannot re-parse it", () => {
		const script = `echo "it's $HOME"\nexit 3`;
		const argv = wslScriptArgv("Ubuntu", script);
		expect(argv.slice(0, 6)).toEqual([
			"wsl.exe",
			"-d",
			"Ubuntu",
			"--exec",
			"sh",
			"-c",
		]);
		const encoded = argv[6]?.match(/printf %s (\S+) \|/)?.[1] ?? "";
		expect(Buffer.from(encoded, "base64").toString("utf8")).toBe(script);
	});
});

describe("server env", () => {
	test("passes only the server addresses that were set", () => {
		const entries = serverEnv({
			PARADEV_API_URL: "https://api.example.com",
			RELAY_URL: "https://relay.example.com",
			HOME: "/home/me",
		});
		expect(entries).toEqual({
			SUPERSET_API_URL: "https://api.example.com",
			RELAY_URL: "https://relay.example.com",
		});
		expect(serverEnvPrefix(entries)).toBe(
			"SUPERSET_API_URL='https://api.example.com' RELAY_URL='https://relay.example.com' ",
		);
		expect(serverEnv({})).toEqual({});
	});

	test("goes into the systemd unit and the LaunchAgent", () => {
		const service = {
			binPath: "/home/me/superset/bin/superset",
			organizationId: "org",
			env: { SUPERSET_API_URL: "https://api.example.com/100%" },
		};
		expect(systemdUnit(service)).toContain(
			'Environment="SUPERSET_API_URL=https://api.example.com/100%%"\nExecStart=',
		);
		expect(launchdPlist(service)).toContain(
			"<key>SUPERSET_API_URL</key>\n\t\t<string>https://api.example.com/100%</string>",
		);
		expect(systemdUnit({ ...service, env: {} })).not.toContain("Environment=");
	});
});
