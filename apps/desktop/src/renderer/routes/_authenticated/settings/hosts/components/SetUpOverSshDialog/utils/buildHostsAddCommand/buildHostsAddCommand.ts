import { quoteShellToken } from "renderer/lib/argv";

export type HostSetupKind = "ssh" | "wsl";

/** Characters that would end, chain or redirect a cmd.exe command line. */
const CMD_SPECIAL = /[&|<>^%"()]/;

/** ssh reads a leading dash as an option, not a destination. */
export function isValidSshTarget(target: string): boolean {
	return /^[^\s-][^\s]*$/.test(target);
}

/** A distro name as `wsl -l` lists it. */
export function isValidWslDistro(distro: string): boolean {
	return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(distro);
}

export function isValidHostTarget(
	kind: HostSetupKind,
	target: string,
	windows: boolean,
): boolean {
	if (kind === "wsl") return windows && isValidWslDistro(target);
	return isValidSshTarget(target) && !(windows && CMD_SPECIAL.test(target));
}

/**
 * The shell command the dialog runs. SUPERSET_ORGANIZATION_ID lets the
 * bundled CLI act as the app's account through the local host, the same
 * way it does in a workspace terminal; without a local host it signs in.
 */
export function buildHostsAddCommand(
	target: string,
	organizationId: string,
): string {
	const org = quoteShellToken(organizationId);
	return [
		`export SUPERSET_ORGANIZATION_ID=${org}`,
		`superset auth whoami >/dev/null 2>&1 || superset auth login --organization ${org} || exit 1`,
		`superset hosts add --org ${org} ${quoteShellToken(target)}`,
	].join("; ");
}

/**
 * On Windows a one-off command runs under `cmd /d /s /c`, so the same steps
 * are spelled for cmd.exe. Targets are validated free of cmd's special
 * characters, so they need no quoting.
 */
export function buildHostSetupCommand(args: {
	kind: HostSetupKind;
	target: string;
	organizationId: string;
	windows: boolean;
}): string {
	const { kind, target, organizationId, windows } = args;
	if (!windows) return buildHostsAddCommand(target, organizationId);
	const add =
		kind === "wsl"
			? `superset hosts add-wsl ${target} --org ${organizationId} --yes`
			: `superset hosts add --org ${organizationId} ${target}`;
	return [
		`set "SUPERSET_ORGANIZATION_ID=${organizationId}"`,
		`(superset auth whoami >nul 2>&1 || superset auth login --organization ${organizationId})`,
		add,
	].join(" && ");
}
