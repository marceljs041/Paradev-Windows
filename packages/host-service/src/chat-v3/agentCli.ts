import { execFile } from "node:child_process";
import {
	accessSync,
	constants,
	readdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { getBinDir } from "@superset/agent-setup";
import { coerce, gte } from "semver";
import { UNGATED_VERSION } from "./acpCatalogue";

const execFileAsync = promisify(execFile);

const VERSION_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 60_000;

export type AgentCli = {
	command: string;
	/** Goes before the harness's own args: the script when `command` is node. */
	args: string[];
	version: string;
	env: NodeJS.ProcessEnv;
};

export function isExecutableFile(path: string): boolean {
	try {
		if (!statSync(path).isFile()) return false;
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

const WIN32_DIRECT_EXEC_EXTENSIONS = [".exe", ".com"];

function candidateNames(binary: string): string[] {
	if (process.platform !== "win32") return [binary];
	return WIN32_DIRECT_EXEC_EXTENSIONS.map((ext) => binary + ext);
}

const NPM_SHIM_EXE_TARGET = /"%dp0%\\([^"]+\.exe)"/i;

/** npm installs a `.cmd` shim on Windows; a native CLI's shim runs an `.exe` inside the package. */
export function npmShimTarget(
	shimPath: string,
	readShim: (path: string) => string = (path) => readFileSync(path, "utf8"),
): string | null {
	try {
		const relative = readShim(shimPath).match(NPM_SHIM_EXE_TARGET)?.[1];
		if (!relative) return null;
		const target = join(dirname(shimPath), ...relative.split(/[\\/]/));
		return isExecutableFile(target) ? target : null;
	} catch {
		return null;
	}
}

function pathEntries(env: NodeJS.ProcessEnv): string[] {
	const key =
		Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
	return (env[key] ?? "").split(delimiter);
}

export function findOnPath(
	binary: string,
	env: NodeJS.ProcessEnv,
): string | null {
	for (const dir of pathEntries(env)) {
		if (!dir) continue;
		for (const name of candidateNames(binary)) {
			if (isExecutableFile(join(dir, name))) return join(dir, name);
		}
		if (process.platform === "win32") {
			const target = npmShimTarget(join(dir, `${binary}.cmd`));
			if (target) return target;
		}
	}
	return null;
}

export interface WindowsProgram {
	file: string;
	args: string[];
}

const NPM_SHIM_NODE_SCRIPT = /"%dp0%\\([^"]+\.[cm]?js)"/i;

/**
 * How to start `binary` on Windows with no shell in between: an `.exe` on
 * PATH, the `.exe` an npm shim runs, or node plus the script a JavaScript npm
 * shim runs.
 */
export function resolveWindowsProgram(
	binary: string,
	env: NodeJS.ProcessEnv,
	readShim: (path: string) => string = (path) => readFileSync(path, "utf8"),
): WindowsProgram | null {
	if (/[\\/]/.test(binary)) {
		return /\.(exe|com)$/i.test(binary) && isExecutableFile(binary)
			? { file: binary, args: [] }
			: null;
	}
	const direct = findOnPath(binary, env);
	if (direct) return { file: direct, args: [] };
	for (const dir of pathEntries(env)) {
		if (!dir) continue;
		const versioned = versionedNodeProgram(dir, binary);
		if (versioned) return versioned;
		let shim: string;
		try {
			shim = readShim(join(dir, `${binary}.cmd`));
		} catch {
			continue;
		}
		const relative = shim.match(NPM_SHIM_NODE_SCRIPT)?.[1];
		if (!relative) continue;
		const script = join(dir, ...relative.split(/[\\/]/));
		const bundledNode = join(dir, "node.exe");
		const node = isExecutableFile(bundledNode)
			? bundledNode
			: findOnPath("node", env);
		if (!node || !isFile(script)) return null;
		return { file: node, args: [script] };
	}
	return null;
}

/**
 * The Cursor CLI's Windows layout: `<binary>.ps1` starts the newest
 * `versions/<YYYY.MM.DD-hash>/node.exe index.js`.
 */
export function versionedNodeProgram(
	dir: string,
	binary: string,
	listDir: (path: string) => string[] = (path) => readdirSync(path),
): WindowsProgram | null {
	if (!isFile(join(dir, `${binary}.ps1`))) return null;
	let versions: string[];
	try {
		versions = listDir(join(dir, "versions"));
	} catch {
		return null;
	}
	for (const version of versions.sort().reverse()) {
		const node = join(dir, "versions", version, "node.exe");
		const script = join(dir, "versions", version, "index.js");
		if (isFile(node) && isFile(script)) return { file: node, args: [script] };
	}
	return null;
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function supersetWrapper(binary: string): string | null {
	if (process.platform === "win32") return null;
	const wrapper = join(getBinDir(), binary);
	return isExecutableFile(wrapper) ? wrapper : null;
}

export function agentCliCommand(
	binary: string,
	env: NodeJS.ProcessEnv,
): string {
	return supersetWrapper(binary) ?? findOnPath(binary, env) ?? binary;
}

const cache = new Map<string, { at: number; version: string | null }>();

function parseVersion(output: string): string | null {
	return output.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/)?.[0] ?? null;
}

async function probeVersion(
	command: string,
	args: string[],
	env: NodeJS.ProcessEnv,
	signal?: AbortSignal,
): Promise<string | null> {
	const key = [command, ...args].join("|");
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.version;
	let version: string | null = null;
	try {
		const { stdout, stderr } = await execFileAsync(
			command,
			[...args, "--version"],
			{
				env,
				timeout: VERSION_TIMEOUT_MS,
				signal,
			},
		);
		version = parseVersion(stdout) ?? parseVersion(stderr);
	} catch {
		version = null;
	}
	if (!signal?.aborted) cache.set(key, { at: Date.now(), version });
	return version;
}

export function clearAgentCliCache(): void {
	cache.clear();
}

export function agentCliUnsupported(options: {
	binary: string;
	minVersion: string;
	found: string | null;
	upgrade?: string;
}): string {
	const upgrade = options.upgrade ? ` Upgrade with: ${options.upgrade}` : "";
	const wanted =
		UNGATED_VERSION === options.minVersion
			? ""
			: ` ${options.minVersion} or newer`;
	if (!options.found) {
		return (
			`${options.binary} was not found, so this chat cannot start. Install` +
			` ${options.binary}${wanted} and make sure it is on your PATH.${upgrade}`
		);
	}
	return `${options.binary} ${options.minVersion} or newer is needed for chat, and ${options.found} is installed.${upgrade}`;
}

function meetsFloor(found: string, minVersion: string): boolean {
	if (minVersion === UNGATED_VERSION) return true;
	const coerced = coerce(found);
	return !coerced || gte(coerced, minVersion);
}

export async function resolveAgentCli(options: {
	binary: string;
	minVersion: string;
	upgrade?: string;
	env: () => Promise<NodeJS.ProcessEnv>;
	signal?: AbortSignal;
}): Promise<AgentCli> {
	const env = await options.env();
	options.signal?.throwIfAborted();
	const { command, args } = agentCliProgram(options.binary, env);
	const found = await probeVersion(command, args, env, options.signal);
	if (!found || !meetsFloor(found, options.minVersion)) {
		throw new Error(agentCliUnsupported({ ...options, found }));
	}
	return { command, args, env, version: found };
}

/** Like `agentCliCommand`, but on Windows also runs a CLI that has no `.exe` (npm JS shims, Cursor). */
export function agentCliProgram(
	binary: string,
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
	const program =
		platform === "win32" ? resolveWindowsProgram(binary, env) : null;
	if (program) return { command: program.file, args: program.args };
	return { command: agentCliCommand(binary, env), args: [] };
}
