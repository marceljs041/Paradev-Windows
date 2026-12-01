import {
	type AccountCredentialKind,
	apiBillingLoginCommand,
} from "../apiBilling";
import type { ManagedAgent } from "../visibleQuotaAgents";
import {
	isWindowsHost,
	type LoginHost,
	windowsLoginCommand,
} from "../windowsLoginCommand";

/** The new profile's absolute dir, spelled the way the host lists it. */
export function profileDir(
	host: LoginHost,
	agent: ManagedAgent,
	slug: string,
): string {
	const separator = isWindowsHost(host) ? "\\" : "/";
	return `${host.homeDir}${separator}.${agent}-${slug}`;
}

/**
 * The terminal command that signs a new profile dir into the agent. $HOME
 * stays unexpanded on purpose — the user's shell resolves it, so the same
 * command works over SSH to a remote host.
 */
export function addAccountCommand(
	agent: ManagedAgent,
	slug: string,
	credentialKind: AccountCredentialKind,
	host?: LoginHost,
): string {
	if (isWindowsHost(host)) {
		return windowsLoginCommand(
			host,
			agent,
			profileDir(host, agent, slug),
			credentialKind,
		);
	}
	const dir =
		agent === "claude" ? `"$HOME/.claude-${slug}"` : `"$HOME/.codex-${slug}"`;
	if (credentialKind === "api_key") {
		return `mkdir -p ${dir} && ${apiBillingLoginCommand(agent, dir)}`;
	}
	if (agent === "claude") {
		return `CLAUDE_CONFIG_DIR=${dir} claude auth login`;
	}
	return `mkdir -p ${dir} && CODEX_HOME=${dir} codex login`;
}
