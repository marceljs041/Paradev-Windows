import type { NetworkPolicy } from "@vercel/sandbox";

/**
 * What the API writes and the egress proxy reads, in the server's Redis: each
 * box's credential rules, and which box a private address belongs to (the
 * proxy knows a box only by the address its connections come from).
 */
export interface KeyValue {
	get<T>(key: string): Promise<T | null>;
	set(key: string, value: unknown, options?: { ex?: number }): Promise<unknown>;
	del(key: string): Promise<unknown>;
}

const RULES_PREFIX = "paradev:box:rules:";
const ADDRESS_PREFIX = "paradev:box:address:";
const CA_KEY = "paradev:box:egress-ca";
/** A box's address is re-registered on every create and wake. */
const ADDRESS_TTL_SECONDS = 7 * 24 * 60 * 60;

export function egressStore(kv: KeyValue) {
	return {
		setRules: (box: string, policy: NetworkPolicy) =>
			kv.set(`${RULES_PREFIX}${box}`, policy),
		rules: (box: string) => kv.get<NetworkPolicy>(`${RULES_PREFIX}${box}`),
		setAddress: (address: string, box: string) =>
			kv.set(`${ADDRESS_PREFIX}${address}`, box, { ex: ADDRESS_TTL_SECONDS }),
		boxAt: (address: string) => kv.get<string>(`${ADDRESS_PREFIX}${address}`),
		forget: async (box: string, address: string | null) => {
			await kv.del(`${RULES_PREFIX}${box}`);
			if (address) await kv.del(`${ADDRESS_PREFIX}${address}`);
		},
		setCaCertificate: (pem: string) => kv.set(CA_KEY, pem),
		caCertificate: () => kv.get<string>(CA_KEY),
	};
}

export type EgressStore = ReturnType<typeof egressStore>;
