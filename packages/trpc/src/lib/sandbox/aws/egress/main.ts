// The credential egress proxy for AWS boxes, run on the self-hosted server:
//   bun packages/trpc/src/lib/sandbox/aws/egress/main.ts
// Needs KV_REST_API_URL and KV_REST_API_TOKEN (the server's Redis);
// EGRESS_PORT (default 8443) and EGRESS_CERT_DIR (default /data/egress).
import { Redis } from "@upstash/redis";
import { EgressCertificates } from "./certs";
import { startEgressProxy } from "./egress-proxy";
import { egressStore } from "./store";

const url = process.env.KV_REST_API_URL;
const token = process.env.KV_REST_API_TOKEN;
if (!url || !token) {
	console.error("KV_REST_API_URL and KV_REST_API_TOKEN are required");
	process.exit(1);
}
const store = egressStore(new Redis({ url, token }));
const certs = new EgressCertificates(
	process.env.EGRESS_CERT_DIR ?? "/data/egress",
);
// Boxes trust this CA; the API reads it from Redis and installs it on each.
await store.setCaCertificate(certs.ca().cert);

const port = Number(process.env.EGRESS_PORT ?? 8443);
await startEgressProxy({ store, certs }, port);
console.log(`[egress] listening on :${port}`);
