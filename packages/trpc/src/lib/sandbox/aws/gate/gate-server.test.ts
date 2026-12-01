import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import {
	sandboxHostSecret,
	signSandboxGateTicket,
} from "@superset/shared/sandbox/gate";
import { gateDomainOf, startGateServer } from "./gate-server";

const SECRET = "s".repeat(40);
const WORKSPACE = "6f1c2d3e-0000-4000-8000-000000000001";

describe("self-hosted gate", () => {
	let box: Server;
	let gate: Server;
	let boxPort = 0;
	let gatePort = 0;

	beforeAll(async () => {
		box = createServer((req, res) =>
			res.end(
				JSON.stringify({ auth: req.headers.authorization, url: req.url }),
			),
		);
		await new Promise<void>((resolve) => box.listen(0, "127.0.0.1", resolve));
		boxPort = (box.address() as { port: number }).port;
		gate = await startGateServer(
			{ secret: SECRET, domain: "example.test" },
			0,
			"127.0.0.1",
		);
		gatePort = (gate.address() as { port: number }).port;
	});

	afterAll(() => {
		box.close();
		gate.close();
	});

	function ticket(port: number) {
		return signSandboxGateTicket(SECRET, {
			workspaceId: WORKSPACE,
			userId: "user-1",
			port,
			target: `http://127.0.0.1:${boxPort}`,
			exp: Math.floor(Date.now() / 1000) + 60,
		});
	}

	function get(host: string, token?: string) {
		return fetch(`http://127.0.0.1:${gatePort}/trpc/health.check`, {
			headers: {
				host,
				...(token ? { authorization: `Bearer ${token}` } : {}),
			},
		});
	}

	test("forwards an admitted request with the box's host secret", async () => {
		const response = await get(
			`${WORKSPACE}-4879.example.test`,
			await ticket(4879),
		);
		expect(response.status).toBe(200);
		const body = (await response.json()) as { auth: string; url: string };
		expect(body.auth).toBe(
			`Bearer ${await sandboxHostSecret(SECRET, WORKSPACE)}`,
		);
		expect(body.url).toBe("/trpc/health.check");
	});

	test("refuses no ticket, and a ticket on another port's hostname", async () => {
		expect((await get(`${WORKSPACE}-4879.example.test`)).status).toBe(401);
		expect(
			(await get(`${WORKSPACE}-3000.example.test`, await ticket(4879))).status,
		).toBe(401);
	});

	test("reads the domain from the gate origin", () => {
		expect(gateDomainOf("https://*.example.com")).toBe("example.com");
	});
});
