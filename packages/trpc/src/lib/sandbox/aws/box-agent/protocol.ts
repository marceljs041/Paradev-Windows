import { createHmac, timingSafeEqual } from "node:crypto";

/** The agent's control API on each box host, reached only from the server over the private network. */
export const BOX_AGENT_PORT = 4870;
/** Where the host's iptables rule sends the box's outbound HTTPS. */
export const BOX_SPLITTER_PORT = 4871;
export const BOX_CONTAINER_NAME = "paradev-box";

/** What the API puts in an instance's user data; the agent reads it from IMDS. */
export interface BoxUserData {
	name: string;
	/** `deriveBoxKey(control secret, name)`: one box's key, never the control secret. */
	key: string;
	/** host:port of the credential egress proxy. */
	egress: string;
	/** How long the box runs after a boot or top-up before it stops itself. */
	idleMs: number;
}

export function deriveBoxKey(controlSecret: string, name: string): string {
	return createHmac("sha256", controlSecret).update(name).digest("hex");
}

export function sameKey(presented: string, expected: string): boolean {
	const a = Buffer.from(presented);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

export interface BoxFile {
	path: string;
	/** base64 */
	content: string;
	mode: number;
}

export interface ExecRequest {
	cmd: string;
	args: string[];
	/** Passed to the process through the agent's env, never argv. */
	env?: Record<string, string>;
	user?: string;
	cwd?: string;
	detached?: boolean;
	timeoutMs?: number;
}

export interface ExecResult {
	exitCode: number;
	stdout: string;
	stderr: string;
}

export interface BoxStatus {
	/** When the idle stop shuts the instance down, unless extended. */
	expiresAt: number;
	container: boolean;
}

export interface EgressRequest {
	/** Hosts whose connections go to the egress proxy; the rest go direct. */
	hosts: string[];
	/** The egress proxy's CA, installed in the box's trust store. */
	ca: string | null;
}
