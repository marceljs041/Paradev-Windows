import type { IncomingMessage, ServerResponse } from "node:http";
import {
	createServer as createHttpsServer,
	request as httpsRequest,
} from "node:https";
import { connect, createServer, type Server, type Socket } from "node:net";
import type { NetworkPolicy } from "@vercel/sandbox";
import type { EgressCertificates } from "./certs";
import { decide, rulesForHost } from "./rules";
import { readSni } from "./sni";
import type { EgressStore } from "./store";

/**
 * The credential half of a box's firewall, on the self-hosted server: a box
 * sends here only its connections to hosts whose requests carry a credential.
 * The proxy terminates TLS with a certificate the box trusts, applies the
 * box's rules (the real credential replaces the box's placeholder), and
 * forwards to the real host. The credentials never reach the box.
 *
 * Intercepted connections are spliced into an HTTPS server on loopback and
 * known there by their local port, so no socket is re-wrapped after reading.
 */
export interface EgressProxyOptions {
	store: Pick<EgressStore, "boxAt" | "rules">;
	certs: EgressCertificates;
	/** Where a host's requests go; tests point it at a local server. */
	upstream?: (host: string) => { host: string; port: number; ca?: string };
	cacheMs?: number;
}

interface BoxConnection {
	box: string;
	host: string;
}

const PEEK_TIMEOUT_MS = 10_000;
const MAX_PEEK_BYTES = 16 * 1024;

export async function startEgressProxy(
	options: EgressProxyOptions,
	port: number,
	hostname = "0.0.0.0",
): Promise<Server> {
	const cacheMs = options.cacheMs ?? 10_000;
	const upstreamFor: NonNullable<EgressProxyOptions["upstream"]> =
		options.upstream ?? ((host) => ({ host, port: 443 }));
	const policies = new Map<
		string,
		{ at: number; policy: NetworkPolicy | null }
	>();
	const terminators = new Map<string, Promise<number>>();
	const intercepted = new Map<number, BoxConnection>();

	async function policyFor(box: string): Promise<NetworkPolicy | undefined> {
		const cached = policies.get(box);
		if (cached && Date.now() - cached.at < cacheMs) {
			return cached.policy ?? undefined;
		}
		const policy = await options.store.rules(box);
		policies.set(box, { at: Date.now(), policy });
		return policy ?? undefined;
	}

	async function forward(req: IncomingMessage, res: ServerResponse) {
		const connection = intercepted.get(req.socket.remotePort ?? -1);
		if (!connection) {
			res.writeHead(502).end();
			return;
		}
		const url = new URL(req.url ?? "/", `https://${connection.host}`);
		const decision = decide(
			rulesForHost(await policyFor(connection.box), connection.host),
			{
				method: req.method ?? "GET",
				path: url.pathname,
				query: url.searchParams,
				headers: req.headers as Record<string, string | undefined>,
			},
		);
		if (decision.kind === "respond") {
			res.writeHead(decision.statusCode, {
				...decision.headers,
				...(decision.contentType
					? { "content-type": decision.contentType }
					: {}),
			});
			res.end(decision.body);
			return;
		}
		const headers: Record<string, string | string[]> = {};
		for (const [name, value] of Object.entries(req.headers)) {
			if (value !== undefined) headers[name] = value;
		}
		for (const [name, value] of Object.entries(decision.setHeaders)) {
			headers[name.toLowerCase()] = value;
		}
		const target = upstreamFor(connection.host);
		const upstream = httpsRequest(
			{
				host: target.host,
				port: target.port,
				servername: connection.host,
				ca: target.ca,
				method: req.method,
				path: req.url,
				headers,
			},
			(response) => {
				res.writeHead(response.statusCode ?? 502, response.headers);
				response.pipe(res);
			},
		);
		upstream.on("error", () => {
			if (!res.headersSent) res.writeHead(502);
			res.end();
		});
		req.pipe(upstream);
	}

	/**
	 * One HTTPS server per credential host, holding that host's certificate:
	 * Bun's TLS server has no SNICallback, and these hosts are a handful.
	 */
	function terminatorFor(host: string): Promise<number> {
		let port = terminators.get(host);
		if (!port) {
			const leaf = options.certs.leaf(host);
			const terminator = createHttpsServer(
				{ cert: leaf.cert, key: leaf.key, ALPNProtocols: ["http/1.1"] },
				(req, res) => {
					void forward(req, res).catch(() => {
						if (!res.headersSent) res.writeHead(502);
						res.end();
					});
				},
			);
			// Like Vercel's firewall: a host whose requests are rewritten takes
			// no upgrades, so clients fall back to plain HTTP.
			terminator.on("upgrade", (_req, socket: Socket) => {
				socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
			});
			closers.push(() => terminator.close());
			port = new Promise((resolve) =>
				terminator.listen(0, "127.0.0.1", () =>
					resolve((terminator.address() as { port: number }).port),
				),
			);
			terminators.set(host, port);
		}
		return port;
	}
	const closers: (() => void)[] = [];

	/** Joins the box's socket to `target`, sending what was read while peeking first. */
	function splice(
		socket: Socket,
		first: Buffer,
		target: { host: string; port: number },
		onConnect?: (inner: Socket) => void,
	) {
		const pending: Buffer[] = [first];
		let open = false;
		const inner = connect(target.port, target.host, () => {
			onConnect?.(inner);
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

	async function route(socket: Socket, first: Buffer, host: string) {
		const address = (socket.remoteAddress ?? "").replace(/^::ffff:/, "");
		const box = await options.store.boxAt(address);
		if (!box) {
			socket.destroy();
			return;
		}
		if (rulesForHost(await policyFor(box), host).length === 0) {
			splice(socket, first, upstreamFor(host));
			return;
		}
		splice(
			socket,
			first,
			{ host: "127.0.0.1", port: await terminatorFor(host) },
			(inner) => {
				const localPort = inner.localPort;
				if (localPort === undefined) return;
				intercepted.set(localPort, { box, host });
				inner.on("close", () => intercepted.delete(localPort));
			},
		);
	}

	const server = createServer((socket) => {
		let buffered = Buffer.alloc(0);
		const timer = setTimeout(() => socket.destroy(), PEEK_TIMEOUT_MS);
		socket.on("error", () => socket.destroy());
		const onData = (chunk: Buffer) => {
			buffered = Buffer.concat([buffered, chunk]);
			const host = readSni(buffered);
			if (host === undefined && buffered.length < MAX_PEEK_BYTES) return;
			socket.off("data", onData);
			clearTimeout(timer);
			if (!host) {
				socket.destroy();
				return;
			}
			void route(socket, buffered, host).catch(() => socket.destroy());
		};
		socket.on("data", onData);
	});
	server.on("close", () => {
		for (const close of closers) close();
	});
	return new Promise((resolve) =>
		server.listen(port, hostname, () => resolve(server)),
	);
}
