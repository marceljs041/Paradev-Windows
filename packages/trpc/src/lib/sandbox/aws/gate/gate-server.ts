import {
	createServer,
	request as httpRequest,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type Server,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { connect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { SUPERSET_USER_ID_HEADER } from "@superset/shared/host-routing";
import {
	parseSandboxGateHost,
	SANDBOX_GATE_TICKET_PARAM,
	sandboxHostSecret,
	verifySandboxGateTicket,
} from "@superset/shared/sandbox/gate";

/**
 * The sandbox gate (apps/gate) on the self-hosted server instead of a
 * Worker: same tickets, same host binding, same host secret. Boxes are on
 * the private network, so this is the only way in to them, and the gate's
 * wildcard is one label under the domain, which a free certificate covers.
 */
export interface GateServerOptions {
	secret: string;
	/** Workspace hostnames are `<id>-<port>.<domain>`. */
	domain: string;
}

const CORS_HEADERS: Record<string, string> = {
	"access-control-allow-origin": "*",
	"access-control-allow-methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
	"access-control-allow-headers": [
		"authorization",
		"content-type",
		"trpc-accept",
		"x-superset-client-machine-id",
		SUPERSET_USER_ID_HEADER,
	].join(", "),
	"access-control-max-age": "86400",
};

interface Admitted {
	upstream: URL;
	headers: IncomingHttpHeaders;
}

async function admit(
	req: IncomingMessage,
	options: GateServerOptions,
): Promise<Admitted | null> {
	const hostname = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
	const url = new URL(req.url ?? "/", `https://${hostname || "gate"}`);
	const header = req.headers.authorization;
	const ticket = header?.startsWith("Bearer ")
		? header.slice(7)
		: url.searchParams.get(SANDBOX_GATE_TICKET_PARAM);
	const claims = ticket
		? await verifySandboxGateTicket(options.secret, ticket)
		: null;
	if (!claims) return null;
	// A ticket must not open one workspace's hostname onto another's box.
	const bound = parseSandboxGateHost(hostname, options.domain);
	if (
		!bound ||
		bound.workspaceId !== claims.workspaceId ||
		bound.port !== claims.port
	) {
		return null;
	}
	const hostSecret = await sandboxHostSecret(
		options.secret,
		claims.workspaceId,
	);
	const upstream = new URL(`${url.pathname}${url.search}`, claims.target);
	if (upstream.searchParams.has(SANDBOX_GATE_TICKET_PARAM)) {
		upstream.searchParams.set(SANDBOX_GATE_TICKET_PARAM, hostSecret);
	}
	const headers: IncomingHttpHeaders = {
		...req.headers,
		host: upstream.host,
		authorization: `Bearer ${hostSecret}`,
		[SUPERSET_USER_ID_HEADER]: claims.userId,
	};
	return { upstream, headers };
}

function portOf(url: URL): number {
	if (url.port) return Number(url.port);
	return url.protocol === "https:" ? 443 : 80;
}

export async function startGateServer(
	options: GateServerOptions,
	port: number,
	hostname = "0.0.0.0",
): Promise<Server> {
	const server = createServer(async (req, res) => {
		if (req.method === "OPTIONS") {
			res.writeHead(204, CORS_HEADERS).end();
			return;
		}
		const admitted = await admit(req, options).catch(() => null);
		if (!admitted) {
			res.writeHead(401, CORS_HEADERS).end();
			return;
		}
		const { upstream, headers } = admitted;
		const send = upstream.protocol === "https:" ? httpsRequest : httpRequest;
		const outbound = send(
			{
				host: upstream.hostname,
				port: portOf(upstream),
				method: req.method,
				path: `${upstream.pathname}${upstream.search}`,
				headers,
			},
			(response) => {
				const out: Record<string, string | string[] | undefined> = {
					...response.headers,
				};
				for (const [name, value] of Object.entries(CORS_HEADERS)) {
					if (out[name] === undefined) out[name] = value;
				}
				res.writeHead(response.statusCode ?? 502, out);
				response.pipe(res);
			},
		);
		outbound.on("error", () => {
			if (!res.headersSent) res.writeHead(502, CORS_HEADERS);
			res.end();
		});
		req.pipe(outbound);
	});

	server.on("upgrade", async (req, socket: Socket, head: Buffer) => {
		socket.on("error", () => socket.destroy());
		const admitted = await admit(req, options).catch(() => null);
		if (!admitted) {
			socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\n\r\n");
			return;
		}
		const { upstream, headers } = admitted;
		const onOpen = () => {
			const lines = [
				`${req.method} ${upstream.pathname}${upstream.search} HTTP/1.1`,
			];
			for (const [name, value] of Object.entries(headers)) {
				if (value === undefined) continue;
				for (const one of Array.isArray(value) ? value : [value]) {
					lines.push(`${name}: ${one}`);
				}
			}
			inner.write(`${lines.join("\r\n")}\r\n\r\n`);
			if (head.length) inner.write(head);
			inner.on("data", (chunk: Buffer) => socket.write(chunk));
			socket.on("data", (chunk: Buffer) => inner.write(chunk));
		};
		const inner =
			upstream.protocol === "https:"
				? tlsConnect(
						{
							host: upstream.hostname,
							port: portOf(upstream),
							servername: upstream.hostname,
						},
						onOpen,
					)
				: connect(portOf(upstream), upstream.hostname, onOpen);
		inner.on("end", () => socket.end());
		socket.on("end", () => inner.end());
		inner.on("error", () => socket.destroy());
		socket.on("close", () => inner.destroy());
		inner.on("close", () => socket.destroy());
	});

	return new Promise((resolve) =>
		server.listen(port, hostname, () => resolve(server)),
	);
}

/** `https://*.example.com` is `example.com`. */
export function gateDomainOf(origin: string): string {
	const host = new URL(origin.replace("*", "x")).hostname;
	return host.slice(host.indexOf(".") + 1);
}
