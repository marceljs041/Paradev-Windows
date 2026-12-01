import * as p from "@clack/prompts";
import { CLIError, wrapText } from "@superset/cli-framework";
import { CANONICAL_URLS } from "@superset/shared/constants";
import { getHostId, hostIdFromMachineId } from "@superset/shared/host-info";
import type { ApiClient } from "../api-client";
import { env } from "../env";
import { shellQuote } from "../shell-quote";
import { hostKeyName, revokeKeysNamed } from "./host-key";
import type { HostSession } from "./host-session";
import { log } from "./log";
import { MACHINE_ID_FIX, machineIdProblem } from "./machine-id";
import { checkPlatform, type HostTarget } from "./platform";
import { PROBE_SCRIPT, parseProbe, type RemoteFacts } from "./probe";
import { serverEnv, serverEnvPrefix } from "./server-env";
import { installServiceScript, serviceKind } from "./service";

const INSTALL_URL = `${CANONICAL_URLS.MARKETING}/cli/install.sh`;
const ONLINE_TIMEOUT_MS = 120_000;

export interface SetUpHostOptions {
	session: HostSession;
	api: ApiClient;
	organizationId: string;
	name?: string;
	yes: boolean;
	noService: boolean;
	/** A CLI tarball built from this repository (scripts/build-dist.ts), installed in place of the published one. */
	cliTarball?: string;
	/** Prefixes a command the user can run on the host, for hints ("ssh box", "wsl -d Ubuntu --"). */
	onHost: (command: string) => string;
	signal: AbortSignal;
}

export interface SetUpHostResult {
	hostId: string;
	name: string;
	platform: HostTarget;
	runsAs: "systemd" | "launchd" | "daemon";
	credential: "signed-in" | "kept";
	bin: string;
	server: Record<string, string>;
}

async function confirmStep(message: string, yes: boolean): Promise<boolean> {
	if (yes) return true;
	if (!process.stdin.isTTY) {
		throw new CLIError(`${message} Pass --yes to allow it without a prompt.`);
	}
	const answer = await p.confirm({
		message: wrapText(message, (process.stdout.columns || 80) - 4),
	});
	return !p.isCancel(answer) && answer;
}

async function installFromTarball(
	session: HostSession,
	facts: RemoteFacts,
	tarball: string,
): Promise<string> {
	log.info(`Installing the Paradev CLI from ${tarball}`);
	const remote = "/tmp/paradev-cli.tar.gz";
	await session.upload(tarball, remote);
	const result = await session.run(`set -e
dir="$HOME/superset"
mkdir -p "$dir"
tar -xzf ${remote} -C "$dir"
rm -f ${remote}
[ -e "$dir/bin/paradev" ] || ln -s superset "$dir/bin/paradev"`);
	if (result.exitCode !== 0) {
		throw new CLIError(
			`Installing the Paradev CLI on ${session.target} failed`,
			result.stderr.trim() || undefined,
		);
	}
	return `${facts.home}/superset/bin/superset`;
}

async function install(
	session: HostSession,
	facts: RemoteFacts,
	yes: boolean,
	tarball: string | undefined,
): Promise<{ bin: string; installed: boolean }> {
	if (tarball) {
		return {
			bin: await installFromTarball(session, facts, tarball),
			installed: true,
		};
	}
	const wanted = env.VERSION === "0.0.0-dev" ? null : env.VERSION;
	if (facts.bin && facts.hostRuntime && (!wanted || facts.version === wanted)) {
		log.info(`Paradev CLI ${facts.version ?? ""} found at ${facts.bin}`);
		return { bin: facts.bin, installed: false };
	}
	const action =
		facts.bin && facts.hostRuntime
			? `Update the Paradev CLI on ${session.target} from ${facts.version ?? "an unknown version"} to ${wanted}?`
			: `Install the Paradev CLI${wanted ? ` ${wanted}` : ""} on ${session.target} (into ~/superset)?`;
	if (!(await confirmStep(action, yes))) {
		throw new CLIError("Cancelled", "The host needs the Paradev CLI to run.");
	}
	if (!facts.curl) {
		throw new CLIError(
			`curl is not installed on ${session.target}`,
			"Install curl there, then run this again.",
		);
	}
	const tag = wanted ? `cli-v${wanted}` : "latest";
	const exitCode = await session.stream(`set -e
script=$(mktemp)
trap 'rm -f "$script"' EXIT
curl -fsSL ${INSTALL_URL} -o "$script"
SUPERSET_HOME="$HOME/superset" SUPERSET_VERSION=${tag} sh "$script" --no-next-steps`);
	if (exitCode !== 0) {
		throw new CLIError(
			`Installing the Paradev CLI on ${session.target} failed`,
		);
	}
	return { bin: `${facts.home}/superset/bin/superset`, installed: true };
}

async function signIn({
	session,
	api,
	bin,
	organizationId,
	keyName,
	prefix,
}: {
	session: HostSession;
	api: ApiClient;
	bin: string;
	organizationId: string;
	keyName: string;
	prefix: string;
}): Promise<"signed-in" | "kept"> {
	const [whoami, me] = await Promise.all([
		session.run(`${prefix}${shellQuote(bin)} auth whoami --json`),
		api.user.me.query(),
	]);
	if (whoami.exitCode === 0) {
		const remote = parseWhoami(whoami.stdout);
		if (remote?.userId === me.id && remote.organizationId === organizationId) {
			log.info(`Already signed in on ${session.target}`);
			return "kept";
		}
		log.info(
			`${session.target} is signed in as another account or organization; signing it in as you`,
		);
	}
	await revokeKeysNamed(api, keyName);
	const { key } = await api.apiKey.create.mutate({ name: keyName });
	const login = await session.run(
		`${prefix}${shellQuote(bin)} auth login --api-key=- --organization ${shellQuote(organizationId)} --json`,
		`${key}\n`,
	);
	if (login.exitCode !== 0) {
		await revokeKeysNamed(api, keyName).catch(() => {});
		throw new CLIError(
			`Signing in on ${session.target} failed`,
			`${session.target} said: ${remoteError(login.stderr || login.stdout)}`,
		);
	}
	log.success(`Signed in on ${session.target} with the API key "${keyName}"`);
	return "signed-in";
}

function parseWhoami(
	output: string,
): { userId?: string; organizationId?: string } | null {
	try {
		return JSON.parse(output);
	} catch {
		return null;
	}
}

function remoteError(output: string): string {
	return output
		.split("\n")
		.map((line) => line.replace(/^\s*(Error|Hint):\s*/, "").trim())
		.filter(Boolean)
		.map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
		.join(" ");
}

async function enableLinger(session: HostSession, yes: boolean): Promise<void> {
	if (session.runAsRoot) {
		const user = (await session.run("id -un")).stdout.trim();
		const result = await session.runAsRoot(
			`loginctl enable-linger ${shellQuote(user)}`,
		);
		if (result.exitCode === 0) {
			log.success(`The host keeps running on ${session.target}`);
			return;
		}
	}
	const keep = await confirmStep(
		`Keep the host running on ${session.target} after you log out of it? This enables lingering for your user (loginctl enable-linger), which can ask for sudo.`,
		yes,
	).catch(() => false);
	if (!keep) {
		log.warn(
			"The host stops when your last session on it ends. Enable it later with: loginctl enable-linger",
		);
		return;
	}
	// Without a terminal to type a password into, sudo must fail, not wait.
	const interactive = Boolean(process.stdin.isTTY);
	const exitCode = await session.stream(
		`loginctl enable-linger 2>/dev/null || sudo ${interactive ? "" : "-n "}loginctl enable-linger "$(id -un)"`,
		{ tty: interactive },
	);
	if (exitCode !== 0) {
		log.warn("Could not enable lingering; the host stops when you log out.");
	}
}

async function startHost({
	session,
	facts,
	target,
	bin,
	organizationId,
	updated,
	noService,
	yes,
	server,
}: {
	session: HostSession;
	facts: RemoteFacts;
	target: HostTarget;
	bin: string;
	organizationId: string;
	updated: boolean;
	noService: boolean;
	yes: boolean;
	server: Record<string, string>;
}): Promise<"systemd" | "launchd" | "daemon"> {
	const prefix = serverEnvPrefix(server);
	const kind = serviceKind(target);
	const canService = kind === "launchd" || facts.systemd;
	if (noService || !canService) {
		if (!noService) {
			log.warn(
				`No systemd user session on ${session.target}, so the host runs as a plain background process and does not survive a reboot.`,
			);
		}
		if (updated) {
			await session.run(
				`${prefix}${shellQuote(bin)} stop --org ${shellQuote(organizationId)}`,
			);
		}
		const started = await session.run(
			`${prefix}${shellQuote(bin)} start --daemon --org ${shellQuote(organizationId)} --json`,
		);
		if (started.exitCode !== 0) {
			throw new CLIError(
				`Starting the host on ${session.target} failed`,
				started.stderr.trim() || started.stdout.trim(),
			);
		}
		return "daemon";
	}

	const result = await session.run(
		installServiceScript({
			kind,
			binPath: bin,
			organizationId,
			env: server,
			restart: updated,
		}),
	);
	if (result.exitCode !== 0) {
		throw new CLIError(
			`Installing the host service on ${session.target} failed`,
			result.stderr.trim() || result.stdout.trim(),
		);
	}
	const action = result.stdout.match(/action=(\w+)/)?.[1] ?? "started";
	log.success(
		`${kind === "systemd" ? "systemd user service" : "LaunchAgent"} ${action}`,
	);
	if (kind === "systemd" && facts.linger === false) {
		await enableLinger(session, yes);
	}
	return kind;
}

async function waitOnline(
	api: ApiClient,
	organizationId: string,
	hostId: string,
	signal: AbortSignal,
): Promise<{ name: string } | null> {
	const deadline = Date.now() + ONLINE_TIMEOUT_MS;
	while (Date.now() < deadline && !signal.aborted) {
		const hosts = await api.host.list.query({ organizationId }).catch(() => []);
		const host = hosts.find((row) => row.id === hostId);
		if (host?.online) return { name: host.name };
		await Bun.sleep(2_000);
	}
	return null;
}

/** Installs the CLI on a machine, signs it in and keeps a host running there. */
export async function setUpHost(
	options: SetUpHostOptions,
): Promise<SetUpHostResult> {
	const { session, api, organizationId, yes, onHost, signal } = options;
	const target = session.target;
	const probe = await session.run(PROBE_SCRIPT);
	if (probe.exitCode !== 0) {
		throw new CLIError(
			`Could not inspect ${target}`,
			probe.stderr.trim() || undefined,
		);
	}
	const facts = parseProbe(probe.stdout);

	const platform = checkPlatform(facts.system, facts.machine, facts.ldd);
	if (!platform.ok) {
		throw new CLIError(
			`${target} cannot run a Paradev host: ${platform.reason}`,
		);
	}
	if (facts.system === "Linux") {
		const problem = machineIdProblem(facts.machineId);
		if (problem) throw new CLIError(problem, MACHINE_ID_FIX);
	} else if (!facts.machineId) {
		throw new CLIError(`Could not read the hardware UUID of ${target}`);
	}
	const hostId = hostIdFromMachineId(facts.machineId);
	if (hostId === getHostId()) {
		throw new CLIError(
			`${target} is this machine`,
			"This machine is already a host when the app or `paradev start` runs here.",
		);
	}
	log.info(`${facts.hostname} (${platform.target}), host id ${hostId}`);

	const server = serverEnv();
	const { bin, installed } = await install(
		session,
		facts,
		yes,
		options.cliTarball,
	);

	const credential = await signIn({
		session,
		api,
		bin,
		organizationId,
		keyName: hostKeyName(facts.hostname, hostId),
		prefix: serverEnvPrefix(server),
	});

	const runsAs = await startHost({
		session,
		facts,
		target: platform.target,
		bin,
		organizationId,
		updated: installed || credential === "signed-in",
		noService: options.noService,
		yes,
		server,
	});

	const spinner = p.spinner();
	spinner.start(`Waiting for ${facts.hostname} to come online`);
	const online = await waitOnline(api, organizationId, hostId, signal);
	if (!online) {
		spinner.stop("The host did not come online");
		throw new CLIError(
			`${target} did not come online within ${ONLINE_TIMEOUT_MS / 1000}s`,
			runsAs === "systemd"
				? `See its log with: ${onHost("journalctl --user -u superset-host -n 50")}`
				: `Check it with: ${onHost(`${bin} status`)}`,
		);
	}
	spinner.stop(`${online.name} is online`);

	let name = online.name;
	if (options.name && options.name !== online.name) {
		await api.host.rename.mutate({ hostId, name: options.name });
		name = options.name;
	}

	if (facts.claude === null || facts.claude === "windows") {
		log.warn(
			`Claude Code is not installed in Linux on ${target}${facts.claude === "windows" ? " (only the Windows one is on PATH, and it cannot run there)" : ""}, so Claude agents will not start there. Install it with: ${onHost("bash -c 'curl -fsSL https://claude.ai/install.sh | bash'")}`,
		);
	}
	if (facts.gh === null) {
		log.warn(
			`GitHub CLI is not installed on ${target}, so private repos will not clone there. Install gh, then run: ${onHost("gh auth login")}`,
		);
	} else if (facts.gh === "signed-out") {
		log.warn(
			`GitHub CLI is not signed in on ${target}, so private repos will not clone there. Run: ${onHost("gh auth login")}`,
		);
	}

	return {
		hostId,
		name,
		platform: platform.target,
		runsAs,
		credential,
		bin,
		server,
	};
}
