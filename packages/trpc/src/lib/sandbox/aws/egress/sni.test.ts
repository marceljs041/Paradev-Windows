import { describe, expect, test } from "bun:test";
import { connect, createServer } from "node:net";
import { readSni } from "./sni";

/** The first bytes a real TLS client sends for `servername`. */
async function clientHello(servername: string): Promise<Uint8Array> {
	const { connect: tlsConnect } = await import("node:tls");
	return new Promise((resolve, reject) => {
		const server = createServer((socket) => {
			socket.once("data", (data) => {
				resolve(new Uint8Array(data));
				socket.destroy();
				server.close();
			});
		});
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (!address || typeof address === "string") return reject();
			const raw = connect(address.port, "127.0.0.1");
			const tls = tlsConnect({ socket: raw, servername });
			tls.on("error", () => {});
		});
	});
}

describe("readSni", () => {
	test("reads the server name from a real ClientHello", async () => {
		const hello = await clientHello("API.Anthropic.com");
		expect(readSni(hello)).toBe("api.anthropic.com");
		expect(readSni(hello.subarray(0, 20))).toBeUndefined();
	});

	test("refuses data that is not TLS", () => {
		expect(
			readSni(new TextEncoder().encode("GET / HTTP/1.1\r\n\r\n")),
		).toBeNull();
	});
});
