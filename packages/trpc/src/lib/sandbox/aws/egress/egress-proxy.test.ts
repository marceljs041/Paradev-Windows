import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "node:tls";
import { EgressCertificates } from "./certs";
import { startEgressProxy } from "./egress-proxy";

const OPENSSL =
	process.env.OPENSSL ??
	(process.platform === "win32" &&
	existsSync("C:\\Program Files\\Git\\usr\\bin\\openssl.exe")
		? "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"
		: "openssl");

function hasOpenssl(): boolean {
	try {
		execFileSync(OPENSSL, ["version"], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
}

describe.skipIf(!hasOpenssl())("egress proxy", () => {
	const dir = mkdtempSync(join(tmpdir(), "egress-"));
	const proxyCerts = new EgressCertificates(join(dir, "proxy"), OPENSSL);
	const realCerts = new EgressCertificates(join(dir, "real"), OPENSSL);
	const real = new Map<string, { server: Server; port: number }>();
	let proxy: import("node:net").Server;
	let proxyPort = 0;

	async function startReal(host: string) {
		const leaf = realCerts.leaf(host);
		const server = createServer(
			{ cert: leaf.cert, key: leaf.key },
			(req, res) => {
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify({ headers: req.headers, url: req.url }));
			},
		);
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		real.set(host, {
			server,
			port: (server.address() as { port: number }).port,
		});
	}

	beforeAll(async () => {
		await startReal("api.test");
		await startReal("plain.test");
		proxy = await startEgressProxy(
			{
				certs: proxyCerts,
				store: {
					boxAt: async (address) => (address === "127.0.0.1" ? "box-1" : null),
					rules: async () => ({
						allow: {
							"api.test": [
								{
									match: {
										headers: [
											{
												key: { exact: "x-api-key" },
												value: { exact: "placeholder" },
											},
										],
									},
									transform: [{ headers: { "x-api-key": "sk-real" } }],
								},
							],
							"*": [],
						},
					}),
				},
				upstream: (host) => ({
					host: "127.0.0.1",
					port: real.get(host)?.port ?? 9,
					ca: realCerts.ca().cert,
				}),
			},
			0,
			"127.0.0.1",
		);
		proxyPort = (proxy.address() as { port: number }).port;
	});

	afterAll(() => {
		proxy?.close();
		for (const { server } of real.values()) server.close();
		rmSync(dir, { recursive: true, force: true });
	});

	function get(
		servername: string,
		ca: string,
		headers: Record<string, string>,
	): Promise<string> {
		return new Promise((resolve, reject) => {
			const socket = connect(
				{ host: "127.0.0.1", port: proxyPort, servername, ca },
				() => {
					const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
					socket.write(
						`GET /v1/messages HTTP/1.1\r\nhost: ${servername}\r\nconnection: close\r\n${lines.join("\r\n")}\r\n\r\n`,
					);
				},
			);
			let body = "";
			socket.on("data", (chunk: Buffer) => {
				body += chunk.toString();
			});
			socket.on("end", () => resolve(body));
			socket.on("error", reject);
		});
	}

	test("swaps the box's placeholder for the real credential", async () => {
		const response = await get("api.test", proxyCerts.ca().cert, {
			"x-api-key": "placeholder",
			"x-other": "kept",
		});
		expect(response).toContain('"x-api-key":"sk-real"');
		expect(response).toContain('"x-other":"kept"');
		expect(response).not.toContain("placeholder");
	});

	test("passes other hosts through without terminating TLS", async () => {
		const response = await get("plain.test", realCerts.ca().cert, {});
		expect(response).toContain('"url":"/v1/messages"');
	});
});
