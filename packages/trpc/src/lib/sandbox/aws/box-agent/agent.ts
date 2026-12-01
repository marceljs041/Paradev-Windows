/**
 * Runs on each box's EC2 host, bundled to one file for Node by
 * deploy/selfhost/aws/build-box-ami.ts:
 *
 *   node box-agent.mjs control    root: container, control API, idle stop
 *   node box-agent.mjs splitter   as paradev-egress: the box's outbound HTTPS
 *
 * The host holds no credential and no control secret: only this box's key,
 * from the instance's user data.
 */
import { execFile, spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import {
	createServer as createHttpServer,
	type IncomingMessage,
} from "node:http";
import { connect, createServer, type Socket } from "node:net";
import { readSni } from "../egress/sni";
import {
	BOX_AGENT_PORT,
	BOX_CONTAINER_NAME,
	BOX_SPLITTER_PORT,
	type BoxFile,
	type BoxStatus,
	type BoxUserData,
	type EgressRequest,
	type ExecRequest,
	type ExecResult,
	sameKey,
} from "./protocol";

const STATE_DIR = "/var/lib/paradev-box";
const EXPIRES_FILE = `${STATE_DIR}/expires`;
const EGRESS_FILE = `${STATE_DIR}/egress.json`;
const CA_FILE = `${STATE_DIR}/egress-ca.crt`;
const BOX_IMAGE = process.env.PARADEV_BOX_IMAGE ?? "paradev-box-image:latest";
const SPLITTER_USER = "paradev-egress";
const CONTAINER_CA_PATH = "/usr/local/share/ca-certificates/paradev-egress.crt";
const WATCHDOG_MS = 30_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

function run(
	cmd: string,
	args: string[],
	options: {
		input?: Buffer;
		env?: Record<string, string>;
		timeoutMs?: number;
	} = {},
): Promise<ExecResult> {
	return new Promise((resolve) => {
		const child = spawn(cmd, args, {
			env: { ...process.env, ...options.env },
			stdio: ["pipe", "pipe", "pipe"],
		});
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		let size = 0;
		const keep = (into: Buffer[]) => (chunk: Buffer) => {
			size += chunk.length;
			if (size <= MAX_OUTPUT_BYTES) into.push(chunk);
		};
		child.stdout.on("data", keep(out));
		child.stderr.on("data", keep(err));
		const timer = options.timeoutMs
			? setTimeout(() => child.kill("SIGKILL"), options.timeoutMs)
			: null;
		child.on("error", (error) =>
			resolve({ exitCode: 127, stdout: "", stderr: String(error) }),
		);
		child.on("close", (code) => {
			if (timer) clearTimeout(timer);
			resolve({
				exitCode: code ?? 1,
				stdout: Buffer.concat(out).toString("utf8"),
				stderr: Buffer.concat(err).toString("utf8"),
			});
		});
		child.stdin.end(options.input);
	});
}

async function must(cmd: string, args: string[]): Promise<string> {
	const result = await run(cmd, args);
	if (result.exitCode !== 0) {
		throw new Error(`${cmd} ${args[0]} failed: ${result.stderr.trim()}`);
	}
	return result.stdout.trim();
}

async function imds(path: string): Promise<string> {
	const token = await fetch("http://169.254.169.254/latest/api/token", {
		method: "PUT",
		headers: { "x-aws-ec2-metadata-token-ttl-seconds": "300" },
	}).then((response) => response.text());
	const response = await fetch(`http://169.254.169.254/latest/${path}`, {
		headers: { "x-aws-ec2-metadata-token": token },
	});
	if (!response.ok) throw new Error(`IMDS ${path} answered ${response.status}`);
	return response.text();
}

// ---------- control ----------

async function containerRunning(): Promise<boolean> {
	const result = await run("docker", [
		"inspect",
		"-f",
		"{{.State.Running}}",
		BOX_CONTAINER_NAME,
	]);
	return result.exitCode === 0 && result.stdout.trim() === "true";
}

/** The workspace's disk is this container's: created once, started on every boot. */
async function ensureContainer(): Promise<void> {
	if (await containerRunning()) return;
	const started = await run("docker", ["start", BOX_CONTAINER_NAME]);
	if (started.exitCode === 0) return;
	await must("docker", [
		"run",
		"-d",
		"--name",
		BOX_CONTAINER_NAME,
		// Privileged for the /dev/shm remount and the X socket dir, like the VM;
		// the instance is the box, so nothing else shares it.
		"--privileged",
		"--network",
		"host",
		"--user",
		"root",
		"--restart",
		"unless-stopped",
		BOX_IMAGE,
		"sleep",
		"infinity",
	]);
}

/** The box's outbound HTTPS goes to the splitter; the splitter's own does not. */
async function ensureRedirect(): Promise<void> {
	const uid = await must("id", ["-u", SPLITTER_USER]);
	const rule = [
		"OUTPUT",
		"-p",
		"tcp",
		"--dport",
		"443",
		"!",
		"-d",
		"127.0.0.0/8",
		"-m",
		"owner",
		"!",
		"--uid-owner",
		uid,
		"-j",
		"REDIRECT",
		"--to-ports",
		String(BOX_SPLITTER_PORT),
	];
	const withFlag = (flag: string) => ["-t", "nat", flag, ...rule];
	const present = await run("iptables", withFlag("-C"));
	if (present.exitCode !== 0) await must("iptables", withFlag("-A"));
}

function readExpires(): number {
	try {
		return Number(readFileSync(EXPIRES_FILE, "utf8")) || 0;
	} catch {
		return 0;
	}
}

function writeExpires(at: number): void {
	writeFileSync(EXPIRES_FILE, String(at));
}

async function status(): Promise<BoxStatus> {
	return { expiresAt: readExpires(), container: await containerRunning() };
}

function readBody(req: IncomingMessage): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			try {
				resolve(
					chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {},
				);
			} catch (error) {
				reject(error);
			}
		});
		req.on("error", reject);
	});
}

async function writeFiles(files: BoxFile[]): Promise<void> {
	for (const file of files) {
		const result = await run(
			"docker",
			[
				"exec",
				"-i",
				"-u",
				"root",
				BOX_CONTAINER_NAME,
				"sh",
				"-c",
				'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod "$2" "$1"',
				"sh",
				file.path,
				file.mode.toString(8),
			],
			{ input: Buffer.from(file.content, "base64") },
		);
		if (result.exitCode !== 0) {
			throw new Error(`could not write ${file.path}: ${result.stderr.trim()}`);
		}
	}
}

function exec(request: ExecRequest): Promise<ExecResult> {
	const env = request.env ?? {};
	const args = [
		"exec",
		...(request.detached ? ["-d"] : []),
		"-u",
		request.user ?? "root",
		...(request.cwd ? ["-w", request.cwd] : []),
		// `-e NAME` takes the value from this process's env, so it stays out of argv.
		...Object.keys(env).flatMap((name) => ["-e", name]),
		BOX_CONTAINER_NAME,
		request.cmd,
		...request.args,
	];
	return run("docker", args, {
		env,
		timeoutMs: request.timeoutMs ?? 120_000,
	});
}

async function setEgress(request: EgressRequest, proxy: string): Promise<void> {
	writeFileSync(EGRESS_FILE, JSON.stringify({ proxy, hosts: request.hosts }));
	if (!request.ca) return;
	const current = existsSync(CA_FILE) ? readFileSync(CA_FILE, "utf8") : "";
	if (current === request.ca) return;
	await writeFiles([
		{
			path: CONTAINER_CA_PATH,
			content: Buffer.from(request.ca).toString("base64"),
			mode: 0o644,
		},
	]);
	const updated = await exec({
		cmd: "update-ca-certificates",
		args: [],
		user: "root",
	});
	if (updated.exitCode !== 0) {
		throw new Error(`update-ca-certificates failed: ${updated.stderr.trim()}`);
	}
	writeFileSync(CA_FILE, request.ca);
}

function powerOff(): void {
	execFile("systemctl", ["poweroff"], () => {});
}

async function control(): Promise<void> {
	mkdirSync(STATE_DIR, { recursive: true });
	const userData = JSON.parse(await imds("user-data")) as BoxUserData;
	// Every boot starts a fresh idle window; the API extends it while in use.
	writeExpires(Date.now() + userData.idleMs);
	// An image of another box carries its hosts; the proxy is always this one's.
	writeFileSync(
		EGRESS_FILE,
		JSON.stringify({ proxy: userData.egress, hosts: egressConfig().hosts }),
	);
	await ensureRedirect();
	await ensureContainer();

	setInterval(() => {
		if (Date.now() > readExpires()) powerOff();
	}, WATCHDOG_MS).unref();

	const server = createHttpServer(async (req, res) => {
		const reply = (code: number, body: unknown) => {
			res.writeHead(code, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		};
		const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
		if (!sameKey(bearer, userData.key))
			return reply(401, { error: "unauthorized" });
		try {
			const path = new URL(req.url ?? "/", "http://box").pathname;
			if (req.method === "GET" && path === "/status") {
				return reply(200, await status());
			}
			if (req.method !== "POST") return reply(405, { error: "method" });
			const body = (await readBody(req)) as Record<string, unknown>;
			if (path === "/expires") {
				const at = Number(body.at);
				if (!Number.isFinite(at)) return reply(400, { error: "at" });
				writeExpires(at);
				return reply(200, await status());
			}
			if (path === "/files") {
				await ensureContainer();
				await writeFiles(body.files as BoxFile[]);
				return reply(200, { ok: true });
			}
			if (path === "/exec") {
				await ensureContainer();
				return reply(200, await exec(body as unknown as ExecRequest));
			}
			if (path === "/egress") {
				await ensureContainer();
				await setEgress(body as unknown as EgressRequest, userData.egress);
				return reply(200, { ok: true });
			}
			return reply(404, { error: "not found" });
		} catch (error) {
			return reply(500, { error: String(error) });
		}
	});
	server.listen(BOX_AGENT_PORT, "0.0.0.0", () =>
		console.log(`[box-agent] control on :${BOX_AGENT_PORT}`),
	);
}

// ---------- splitter ----------

export function matchesHost(
	host: string,
	patterns: readonly string[],
): boolean {
	const name = host.toLowerCase();
	return patterns.some((pattern) =>
		pattern.startsWith("*.")
			? name.endsWith(pattern.slice(1)) && name.length > pattern.length - 1
			: name === pattern,
	);
}

interface EgressConfig {
	proxy: string;
	hosts: string[];
}

let egressCache: { mtimeMs: number; config: EgressConfig } | null = null;

function egressConfig(): EgressConfig {
	try {
		const { mtimeMs } = statSync(EGRESS_FILE);
		if (egressCache?.mtimeMs !== mtimeMs) {
			egressCache = {
				mtimeMs,
				config: JSON.parse(readFileSync(EGRESS_FILE, "utf8")) as EgressConfig,
			};
		}
		return egressCache.config;
	} catch {
		return { proxy: "", hosts: [] };
	}
}

function pipeTo(socket: Socket, first: Buffer, host: string, port: number) {
	const pending: Buffer[] = [first];
	let open = false;
	const inner = connect(port, host, () => {
		open = true;
		for (const chunk of pending.splice(0)) inner.write(chunk);
	});
	socket.on("data", (chunk: Buffer) => {
		if (open) inner.write(chunk);
		else pending.push(chunk);
	});
	inner.on("data", (chunk: Buffer) => socket.write(chunk));
	socket.on("end", () => inner.end());
	inner.on("end", () => socket.end());
	inner.on("error", () => socket.destroy());
	socket.on("error", () => inner.destroy());
	socket.on("close", () => inner.destroy());
	inner.on("close", () => socket.destroy());
}

/**
 * Credential hosts go to the egress proxy, which swaps the box's placeholders
 * for the real credentials; every other host goes direct, so the server
 * carries none of the box's ordinary traffic. The original address is gone
 * after the redirect, so a connection goes to the host its SNI names.
 */
function splitter(): void {
	const server = createServer((socket) => {
		let buffered = Buffer.alloc(0);
		const timer = setTimeout(() => socket.destroy(), 10_000);
		socket.on("error", () => socket.destroy());
		const onData = (chunk: Buffer) => {
			buffered = Buffer.concat([buffered, chunk]);
			const host = readSni(buffered);
			if (host === undefined && buffered.length < 16 * 1024) return;
			socket.off("data", onData);
			clearTimeout(timer);
			if (!host) {
				socket.destroy();
				return;
			}
			const config = egressConfig();
			if (config.proxy && matchesHost(host, config.hosts)) {
				const at = config.proxy.lastIndexOf(":");
				pipeTo(
					socket,
					buffered,
					config.proxy.slice(0, at),
					Number(config.proxy.slice(at + 1)),
				);
				return;
			}
			pipeTo(socket, buffered, host, 443);
		};
		socket.on("data", onData);
	});
	server.listen(BOX_SPLITTER_PORT, "127.0.0.1", () =>
		console.log(`[box-agent] splitter on :${BOX_SPLITTER_PORT}`),
	);
}

if (process.argv[1]?.endsWith("box-agent.mjs")) {
	const mode = process.argv[2];
	if (mode === "control") {
		control().catch((error) => {
			console.error("[box-agent]", error);
			process.exit(1);
		});
	} else if (mode === "splitter") {
		splitter();
	} else {
		console.error("usage: box-agent.mjs control|splitter");
		process.exit(2);
	}
}
