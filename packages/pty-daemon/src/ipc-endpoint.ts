import { existsSync, readdirSync } from "node:fs";

const PIPE_NAMESPACE = "\\\\.\\pipe\\";
const NAMED_PIPE_PREFIXES = [PIPE_NAMESPACE, "\\\\?\\pipe\\"];

export function isNamedPipePath(endpoint: string): boolean {
	return NAMED_PIPE_PREFIXES.some((prefix) =>
		endpoint.toLowerCase().startsWith(prefix),
	);
}

export function namedPipePath(name: string): string {
	return `${PIPE_NAMESPACE}${name}`;
}

/**
 * A stat on a pipe path opens a client connection to the server, so pipes are
 * found by listing the pipe namespace instead.
 */
export function ipcEndpointExists(
	endpoint: string,
	listPipes: () => string[] = () => readdirSync(PIPE_NAMESPACE),
): boolean {
	if (!isNamedPipePath(endpoint)) return existsSync(endpoint);
	const name = endpoint.slice(PIPE_NAMESPACE.length).toLowerCase();
	try {
		return listPipes().some((pipe) => pipe.toLowerCase() === name);
	} catch {
		return false;
	}
}
