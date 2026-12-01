import fs from "node:fs";
import path from "node:path";
import { resolveAppHomeDir } from "./paths";

/**
 * A WSL distro set up as a host by `paradev hosts add-wsl`. WSL stops a distro
 * once no Windows process uses it, so the desktop app keeps each one running
 * (and its host started) while the app is open.
 */
export interface WslHost {
	distro: string;
	organizationId: string;
	/** The CLI inside the distro. */
	bin: string;
	/** Server addresses for a self-hosted server; empty for paradev.com. */
	env: Record<string, string>;
}

/**
 * The argv that runs a script inside a distro. wsl.exe re-parses its command
 * line, so the script travels base64-encoded and is decoded inside; stdin is
 * left for data such as an API key.
 */
export function wslScriptArgv(
	distro: string,
	script: string,
	{ user }: { user?: string } = {},
): string[] {
	const encoded = Buffer.from(script, "utf8").toString("base64");
	return [
		"wsl.exe",
		"-d",
		distro,
		...(user ? ["-u", user] : []),
		"--exec",
		"sh",
		"-c",
		`eval "$(printf %s ${encoded} | base64 -d)"`,
	];
}

export function wslHostsPath(homeDir: string = resolveAppHomeDir()): string {
	return path.join(homeDir, "wsl-hosts.json");
}

export function readWslHosts(file: string = wslHostsPath()): WslHost[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		return Array.isArray(parsed) ? (parsed as WslHost[]) : [];
	} catch {
		return [];
	}
}

/** Adds or replaces the entry for the host's distro and organization. */
export function saveWslHost(
	host: WslHost,
	file: string = wslHostsPath(),
): void {
	const others = readWslHosts(file).filter(
		(entry) =>
			entry.distro.toLowerCase() !== host.distro.toLowerCase() ||
			entry.organizationId !== host.organizationId,
	);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify([...others, host], null, 2)}\n`);
}

export function removeWslHost(
	distro: string,
	file: string = wslHostsPath(),
): void {
	const kept = readWslHosts(file).filter(
		(entry) => entry.distro.toLowerCase() !== distro.toLowerCase(),
	);
	fs.writeFileSync(file, `${JSON.stringify(kept, null, 2)}\n`);
}
