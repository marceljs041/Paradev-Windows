// The sandbox gate on the self-hosted server, for SANDBOX_PROVIDER=aws:
//   bun packages/trpc/src/lib/sandbox/aws/gate/main.ts
// Needs SANDBOX_GATE_SECRET and SANDBOX_GATE_ORIGIN (https://*.<domain>);
// GATE_PORT defaults to 8790.
import { gateDomainOf, startGateServer } from "./gate-server";

const secret = process.env.SANDBOX_GATE_SECRET;
const origin = process.env.SANDBOX_GATE_ORIGIN;
if (!secret || !origin?.includes("*")) {
	console.error(
		"SANDBOX_GATE_SECRET and SANDBOX_GATE_ORIGIN (https://*.<domain>) are required",
	);
	process.exit(1);
}
const domain = gateDomainOf(origin);
const port = Number(process.env.GATE_PORT ?? 8790);
await startGateServer({ secret, domain }, port);
console.log(`[gate] admitting *.${domain} on :${port}`);
