import { type ChildProcess, spawn } from "node:child_process";
import { watchFile } from "node:fs";
import {
	readWslHosts,
	type WslHost,
	wslHostsPath,
	wslScriptArgv,
} from "@superset/agent-setup/wsl-hosts";

const RESTART_DELAY_MS = 30_000;

function quote(value: string): string {
	return `'${value.replaceAll("'", `'"'"'`)}'`;
}

/**
 * Starts the host if it is not running (a no-op when its systemd service runs
 * it), then holds the distro open: WSL stops a distro once no Windows process
 * uses it, and the host with it.
 */
export function keepAliveScript(host: WslHost): string {
	const prefix = Object.entries(host.env)
		.map(([name, value]) => `${name}=${quote(value)} `)
		.join("");
	return `${prefix}${quote(host.bin)} start --daemon --org ${quote(host.organizationId)} >/dev/null 2>&1 || true
exec sleep infinity`;
}

const children = new Map<string, ChildProcess>();
let running = false;

function keyOf(host: WslHost): string {
	return `${host.distro.toLowerCase()}:${host.organizationId}`;
}

function keepAlive(host: WslHost): void {
	const key = keyOf(host);
	if (!running || children.has(key)) return;
	const [file, ...args] = wslScriptArgv(host.distro, keepAliveScript(host));
	if (!file) return;
	const child = spawn(file, args, { stdio: "ignore", windowsHide: true });
	children.set(key, child);
	child.on("error", (error) => {
		console.warn(`[wsl-hosts] ${host.distro}: ${error.message}`);
	});
	child.on("exit", () => {
		children.delete(key);
		if (!running) return;
		setTimeout(() => {
			if (readWslHosts().some((entry) => keyOf(entry) === key)) {
				keepAlive(host);
			}
		}, RESTART_DELAY_MS).unref();
	});
}

function keepAliveAll(): void {
	for (const host of readWslHosts()) keepAlive(host);
}

/** Keeps every distro `paradev hosts add-wsl` set up running while the app is open. */
export function startWslHostKeepAlive(): void {
	if (process.platform !== "win32" || running) return;
	running = true;
	keepAliveAll();
	// A distro added while the app runs is picked up without a restart.
	watchFile(wslHostsPath(), { interval: 5_000 }, keepAliveAll);
}

export function stopWslHostKeepAlive(): void {
	running = false;
	for (const child of children.values()) child.kill();
	children.clear();
}
