/**
 * Cloud workspace boxes on EC2 in your own AWS account, with the same surface
 * as `../vercel`. One instance per box, launched from the box AMI (or a
 * golden's AMI) with the sandbox image running as a container on it:
 *
 * - A session is an instance run. A stopped instance is the snapshot: its disk
 *   stays and only EBS storage is billed.
 * - The idle stop is on the instance: its agent shuts it down at the deadline
 *   the API extends (`topUpSandboxSession`, `wakeSandbox`).
 * - A golden is an AMI tagged with the golden's name. A workspace is never
 *   imaged; it is only stopped.
 * - Credentials never reach the box: its agent sends connections to
 *   credential hosts to the egress proxy, which reads the rules written here.
 */

import type { Instance } from "@aws-sdk/client-ec2";
import { GOLDEN_BOX_VCPUS } from "@superset/shared/billing";
import { parseBootStamps } from "@superset/shared/sandbox/boot-stamps";
import {
	renderSandboxConf,
	SANDBOX_PATHS,
	SANDBOX_USER,
} from "@superset/shared/sandbox/contract";
import { Redis } from "@upstash/redis";
import type { NetworkPolicy } from "@vercel/sandbox";
import { env } from "../../../env";
import { bootStampsFrom, type HostAnswer } from "../boot-trace";
import {
	BUILD_COMMANDS_DIR,
	buildCommandDir,
	detachedCommandScript,
	parseCommandState,
	readCommandScript,
} from "../build-command";
import type { SandboxFile } from "../credentials";
import {
	type ActiveWorkspaceSandbox,
	type BoxSession,
	type BuildBoxSource,
	type BuildCommandState,
	CloudWorkspaceNotStartedError,
	HOST_SERVICE_PORT,
	INHERITED_IDENTITY,
	MEMORY_MB_PER_VCPU,
	pushManagedEnv,
	ROOT_DISK_AGENTS_COMMAND,
	type SandboxClaim,
	type SandboxEnvironment,
	SandboxNotReadyError,
	SandboxUnavailableError,
	SESSION_TIMEOUT_MS,
	type WakeClock,
} from "../vercel";
import { BoxAgentClient, waitForAgent } from "./agent-client";
import {
	agentUrl,
	awsConfig,
	boxKey,
	boxPortUrl,
	deleteImage,
	findInstance,
	goldenImage,
	goldenImages,
	imageGoldenFrom,
	KIND_TAG,
	launchInstance,
	listInstances,
	NAME_TAG,
	resizeInstance,
	startInstance,
	stopInstance,
	tagValue,
	terminateInstance,
	vcpusOf,
	waitForInstance,
} from "./ec2";
import { transformedHosts } from "./egress/rules";
import { egressStore } from "./egress/store";

const BOOT_COMMAND = "/usr/local/bin/superset-boot";
const REGION_TAG = "paradev:region";
const MIN_TOP_UP_MS = 60 * 1000;
const GOLDEN_SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const HOST_READY_TIMEOUT_MS = 90_000;
const HOST_READY_POLL_MS = 250;
/** A launch or a start takes EC2 about a minute before the agent answers. */
const INSTANCE_RUNNING_TIMEOUT_MS = 5 * 60_000;
const AGENT_READY_TIMEOUT_MS = 3 * 60_000;
const WAKE_FROM_STOPPED_DEADLINE_MS = 3 * 60_000;
const WAKE_RUNNING_DEADLINE_MS = 30_000;
const IMAGE_READY_TIMEOUT_MS = 30 * 60_000;

const systemClock: WakeClock = {
	now: () => Date.now(),
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

let store: ReturnType<typeof egressStore> | null = null;

function egress() {
	if (!store) {
		if (!env.KV_REST_API_URL || !env.KV_REST_API_TOKEN) {
			throw new Error(
				"SANDBOX_PROVIDER=aws needs KV_REST_API_URL and KV_REST_API_TOKEN for the egress rules",
			);
		}
		store = egressStore(
			new Redis({ url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN }),
		);
	}
	return store;
}

function agentFor(name: string, instance: Instance): BoxAgentClient {
	return new BoxAgentClient(agentUrl(instance), boxKey(name));
}

function idOf(instance: Instance): string {
	if (!instance.InstanceId) throw new Error("instance without an id");
	return instance.InstanceId;
}

/** A start gives the run a new launch time, so it tells one session from the next. */
function sessionIdOf(instance: Instance): string | null {
	const launched = instance.LaunchTime?.getTime();
	return launched ? `${instance.InstanceId}@${launched}` : null;
}

function hostTargetOf(instance: Instance): string {
	return boxPortUrl(instance, HOST_SERVICE_PORT);
}

function stateOf(instance: Instance): string {
	return instance.State?.Name ?? "unknown";
}

async function requireInstance(name: string): Promise<Instance> {
	const instance = await findInstance(name);
	if (!instance) throw new SandboxUnavailableError(name);
	return instance;
}

async function untilRunning(instance: Instance): Promise<Instance> {
	return stateOf(instance) === "running"
		? instance
		: waitForInstance(idOf(instance), ["running"], INSTANCE_RUNNING_TIMEOUT_MS);
}

/** Rules and address for the egress proxy; the credential hosts and its CA for the box. */
async function applyEgress(
	name: string,
	instance: Instance,
	policy: NetworkPolicy,
): Promise<void> {
	const store = egress();
	await store.setRules(name, policy);
	if (instance.PrivateIpAddress) {
		await store.setAddress(instance.PrivateIpAddress, name);
	}
	await agentFor(name, instance).setEgress({
		hosts: transformedHosts(policy),
		ca: await store.caCertificate(),
	});
}

async function writeIdentity(
	agent: BoxAgentClient,
	identity: SandboxClaim["identity"],
): Promise<void> {
	await agent.writeFiles([
		{ path: SANDBOX_PATHS.conf, content: renderSandboxConf(identity) },
	]);
}

async function writeClaimFiles(
	agent: BoxAgentClient,
	files: SandboxFile[] = [],
): Promise<void> {
	if (files.length === 0) return;
	await agent.writeFiles(files.map((file) => ({ ...file, mode: 0o644 })));
}

async function runBoot(agent: BoxAgentClient, hostSecret: string) {
	await agent.exec({
		cmd: BOOT_COMMAND,
		args: [],
		env: { HOST_SERVICE_SECRET: hostSecret },
		user: "root",
		detached: true,
	});
}

async function stripIdentity(agent: BoxAgentClient): Promise<void> {
	await agent.exec({
		cmd: "rm",
		args: ["-rf", ...INHERITED_IDENTITY],
		user: "root",
	});
}

/** Moves the idle stop to `windowMs` from now, unless it is already about there. */
async function extendIdleStop(
	agent: BoxAgentClient,
	windowMs: number,
): Promise<number> {
	const target = Date.now() + windowMs;
	const status = await agent.status();
	if (target - status.expiresAt <= MIN_TOP_UP_MS) return status.expiresAt;
	return (await agent.setExpiresAt(target)).expiresAt;
}

async function waitForHostService(
	target: string,
	deadline: number,
	clock: WakeClock,
): Promise<HostAnswer | null> {
	while (clock.now() < deadline) {
		const body: unknown = await fetch(`${target}/trpc/health.check`, {
			signal: AbortSignal.timeout(HOST_READY_POLL_MS * 8),
		})
			.then((response) =>
				response.ok ? response.json().catch(() => ({})) : null,
			)
			.catch(() => null);
		if (body !== null) {
			return { stamps: bootStampsFrom(body), answeredAt: clock.now() };
		}
		await clock.sleep(HOST_READY_POLL_MS);
	}
	return null;
}

async function hostServiceAnswers(target: string): Promise<boolean> {
	try {
		const response = await fetch(`${target}/trpc/health.check`, {
			signal: AbortSignal.timeout(1_500),
		});
		return response.ok;
	} catch {
		return false;
	}
}

function boxTags(
	kind: "workspace" | "environment",
	claim: SandboxClaim,
	region: string,
): Record<string, string> {
	const identity = claim.identity;
	const tags: Record<string, string> = {
		[KIND_TAG]: kind,
		[REGION_TAG]: region,
		"paradev:org": identity.SUPERSET_SANDBOX_ORGANIZATION_ID,
	};
	if (kind === "workspace") {
		tags["paradev:workspace"] = identity.SUPERSET_SANDBOX_WORKSPACE_ID;
		const user = identity.SUPERSET_SANDBOX_CREATOR_USER_ID;
		if (user) tags["paradev:user"] = user;
	}
	return tags;
}

async function imageFor(environment: {
	sourceKind: "image" | "fork";
	sourceRef: string;
}): Promise<string> {
	if (environment.sourceKind !== "fork") return awsConfig().amiId;
	const image = await goldenImage(environment.sourceRef);
	if (!image?.ImageId) throw new SandboxUnavailableError(environment.sourceRef);
	return image.ImageId;
}

/** Launches the box (or finds the one a re-delivered call made) and starts boot. */
export async function provisionSandbox(args: {
	name: string;
	environment: SandboxEnvironment;
	claim: SandboxClaim;
	kind?: "workspace" | "environment";
}): Promise<{
	providerSandboxId: string;
	sandboxUrl: string;
	hostTarget: string;
	expiresAt: Date | null;
	sessionId: string | null;
}> {
	const kind = args.kind ?? "workspace";
	const idleMs =
		kind === "environment" ? GOLDEN_SESSION_TIMEOUT_MS : SESSION_TIMEOUT_MS;
	const existing = await findInstance(args.name);
	const launched =
		existing ??
		(await launchInstance({
			name: args.name,
			imageId: await imageFor(args.environment),
			vcpus: args.claim.vcpus,
			tags: boxTags(kind, args.claim, args.environment.region),
			idleMs,
		}));
	if (existing && stateOf(existing) === "stopping") {
		await waitForInstance(
			idOf(existing),
			["stopped"],
			INSTANCE_RUNNING_TIMEOUT_MS,
		);
	}
	if (existing && ["stopping", "stopped"].includes(stateOf(existing))) {
		await startInstance(idOf(existing));
	}
	const instance = await untilRunning(launched);
	const agent = agentFor(args.name, instance);
	await waitForAgent(agent, AGENT_READY_TIMEOUT_MS);
	if (!existing && args.environment.sourceKind === "fork") {
		await stripIdentity(agent);
	}
	await applyEgress(args.name, instance, args.claim.networkPolicy);
	await writeIdentity(agent, args.claim.identity);
	await writeClaimFiles(agent, args.claim.files);
	await runBoot(agent, args.claim.hostSecret);
	const expiresAt = await extendIdleStop(agent, idleMs);
	const hostTarget = hostTargetOf(instance);
	return {
		providerSandboxId: args.name,
		sandboxUrl: hostTarget,
		hostTarget,
		expiresAt: new Date(expiresAt),
		sessionId: sessionIdOf(instance),
	};
}

async function readBoxBootStamps(name: string) {
	const instance = await findInstance(name);
	if (!instance || stateOf(instance) !== "running") return null;
	const read = await agentFor(name, instance).exec({
		cmd: "cat",
		args: [SANDBOX_PATHS.bootLog],
		user: "root",
		timeoutMs: 10_000,
	});
	return read.exitCode === 0 ? parseBootStamps(read.stdout) : null;
}

export async function settleSandbox(args: {
	providerSandboxId: string;
	hostTarget: string;
	claim: SandboxClaim;
}): Promise<HostAnswer> {
	const answer = await waitForHostService(
		args.hostTarget,
		Date.now() + HOST_READY_TIMEOUT_MS,
		systemClock,
	);
	if (!answer) {
		throw new SandboxNotReadyError(
			args.providerSandboxId,
			await readBoxBootStamps(args.providerSandboxId).catch(() => null),
		);
	}
	await pushManagedEnv(
		args.hostTarget,
		args.claim.hostSecret,
		args.claim.managedEnv,
	);
	return answer;
}

export { pushManagedEnv };

export async function applyClaimInPlace(args: {
	providerSandboxId: string;
	claim: Pick<
		SandboxClaim,
		"networkPolicy" | "files" | "managedEnv" | "hostSecret"
	>;
}): Promise<"applied" | "not-running"> {
	const instance = await findInstance(args.providerSandboxId);
	if (!instance || stateOf(instance) !== "running") return "not-running";
	try {
		const agent = agentFor(args.providerSandboxId, instance);
		await applyEgress(
			args.providerSandboxId,
			instance,
			args.claim.networkPolicy,
		);
		await writeClaimFiles(agent, args.claim.files);
		await pushManagedEnv(
			hostTargetOf(instance),
			args.claim.hostSecret,
			args.claim.managedEnv,
		);
	} catch (error) {
		const now = await findInstance(args.providerSandboxId);
		if (!now || stateOf(now) !== "running") return "not-running";
		throw error;
	}
	return "applied";
}

async function runningExpiry(
	name: string,
	instance: Instance,
): Promise<Date | null> {
	if (stateOf(instance) !== "running") return null;
	try {
		return new Date((await agentFor(name, instance).status()).expiresAt);
	} catch {
		return null;
	}
}

export async function describeSandbox(providerSandboxId: string): Promise<{
	hostTarget: string;
	running: boolean;
	vcpus: number | undefined;
	expiresAt: Date | null;
	sessionId: string | null;
}> {
	const instance = await requireInstance(providerSandboxId);
	return {
		hostTarget: hostTargetOf(instance),
		running: stateOf(instance) === "running",
		vcpus: vcpusOf(instance),
		expiresAt: await runningExpiry(providerSandboxId, instance),
		sessionId: sessionIdOf(instance),
	};
}

export async function topUpSandboxSession(
	providerSandboxId: string,
	windowMs = SESSION_TIMEOUT_MS,
): Promise<{ expiresAt: Date; sessionId: string | null } | null> {
	const instance = await findInstance(providerSandboxId);
	if (!instance || stateOf(instance) !== "running") return null;
	try {
		const expiresAt = await extendIdleStop(
			agentFor(providerSandboxId, instance),
			windowMs,
		);
		return { expiresAt: new Date(expiresAt), sessionId: sessionIdOf(instance) };
	} catch {
		return null;
	}
}

export async function wakeSandbox(args: {
	providerSandboxId: string;
	claim: SandboxClaim;
	onlyIfRunning?: boolean;
	beforeResume?: (box: {
		memoryMb: number;
		vcpus: number;
		resumedSession?: { sessionId: string | null; expiresAt: Date | null };
	}) => Promise<void>;
	clock?: WakeClock;
}): Promise<{
	hostTarget: string;
	booted: boolean;
	rebooted: boolean;
	answer: HostAnswer;
	expiresAt: Date | null;
	sessionId: string | null;
} | null> {
	const clock = args.clock ?? systemClock;
	const startedAt = clock.now();
	let instance = await requireInstance(args.providerSandboxId);
	const wasRunning = stateOf(instance) === "running";
	if (args.onlyIfRunning && !wasRunning) return null;
	let vcpus = vcpusOf(instance) ?? args.claim.vcpus;
	if (!wasRunning) {
		if (stateOf(instance) === "stopping") {
			instance = await waitForInstance(
				idOf(instance),
				["stopped"],
				INSTANCE_RUNNING_TIMEOUT_MS,
			);
		}
		if (stateOf(instance) === "stopped") {
			if (vcpus !== args.claim.vcpus) {
				await resizeInstance(idOf(instance), args.claim.vcpus)
					.then(() => {
						vcpus = args.claim.vcpus;
					})
					.catch((error) =>
						console.warn(
							`[aws-box] resize to ${args.claim.vcpus} vCPUs failed for ${args.providerSandboxId}`,
							error,
						),
					);
			}
			if (args.beforeResume) {
				await args.beforeResume({
					memoryMb: vcpus * MEMORY_MB_PER_VCPU,
					vcpus,
				});
			}
			await startInstance(idOf(instance));
		}
		instance = await untilRunning(instance);
	}
	const agent = agentFor(args.providerSandboxId, instance);
	await waitForAgent(agent, AGENT_READY_TIMEOUT_MS);
	const expiresAt = await extendIdleStop(agent, SESSION_TIMEOUT_MS);
	const hostTarget = hostTargetOf(instance);
	const serving = wasRunning && (await hostServiceAnswers(hostTarget));
	await applyEgress(
		args.providerSandboxId,
		instance,
		args.claim.networkPolicy,
	).catch((error) =>
		console.warn(
			`[aws-box] egress update failed for ${args.providerSandboxId}`,
			error,
		),
	);
	if (!serving) await writeIdentity(agent, args.claim.identity);
	await writeClaimFiles(agent, args.claim.files);
	if (!serving) await runBoot(agent, args.claim.hostSecret);
	const ready = await waitForHostService(
		hostTarget,
		startedAt +
			(wasRunning ? WAKE_RUNNING_DEADLINE_MS : WAKE_FROM_STOPPED_DEADLINE_MS),
		clock,
	);
	if (!ready) throw new CloudWorkspaceNotStartedError();
	await pushManagedEnv(
		hostTarget,
		args.claim.hostSecret,
		args.claim.managedEnv,
	);
	return {
		hostTarget,
		booted: !wasRunning,
		rebooted: !serving,
		answer: ready,
		expiresAt: new Date(expiresAt),
		sessionId: sessionIdOf(instance),
	};
}

/**
 * A workspace's stop is its snapshot: the disk stays, so nothing is imaged.
 * Returns the session it stopped.
 */
export async function stopAndSnapshot(
	name: string,
): Promise<{ sessionId: string | null }> {
	const instance = await requireInstance(name);
	const sessionId = sessionIdOf(instance);
	if (stateOf(instance) !== "stopped") {
		if (stateOf(instance) !== "stopping") await stopInstance(idOf(instance));
		await waitForInstance(
			idOf(instance),
			["stopped"],
			INSTANCE_RUNNING_TIMEOUT_MS,
		);
	}
	return { sessionId };
}

async function waitForImage(
	golden: string,
	previous?: string,
): Promise<string> {
	const deadline = Date.now() + IMAGE_READY_TIMEOUT_MS;
	while (Date.now() < deadline) {
		const [newest] = await goldenImages(golden);
		if (newest?.State === "failed") {
			throw new Error(`the image of ${golden} failed`);
		}
		if (
			newest?.State === "available" &&
			newest.ImageId &&
			newest.ImageId !== previous
		) {
			return newest.ImageId;
		}
		await new Promise((resolve) => setTimeout(resolve, 10_000));
	}
	throw new Error(`${golden} was not imaged in time`);
}

/**
 * The golden is an image of the source's disk, taken stopped. A fork strips
 * the source workspace's identity before its first boot, so no second
 * instance is launched just to clean the image.
 */
export async function promoteSandboxToEnvironment(args: {
	sourceSandbox: string;
	goldenName: string;
	organizationId: string;
}): Promise<{
	goldenName: string;
	region: string;
	stopped: { sessionId: string | null } | null;
}> {
	const source = await requireInstance(args.sourceSandbox);
	const stopped =
		stateOf(source) === "running" ? { sessionId: sessionIdOf(source) } : null;
	await stopAndSnapshot(args.sourceSandbox);
	const previous = (await goldenImage(args.goldenName))?.ImageId;
	await imageGoldenFrom(idOf(source), args.goldenName, {
		[KIND_TAG]: "environment",
		"paradev:org": args.organizationId,
	});
	await waitForImage(args.goldenName, previous);
	return {
		goldenName: args.goldenName,
		region: tagValue(source.Tags, REGION_TAG) ?? awsConfig().region,
		stopped,
	};
}

export async function waitForStopSnapshot(
	name: string,
	previous: string | undefined,
): Promise<string> {
	return waitForImage(name, previous);
}

/** Launches a build box and waits for its agent; never booted. */
export async function createBuildBox(args: {
	name: string;
	source: BuildBoxSource;
	networkPolicy: NetworkPolicy;
	organizationId: string;
	sessionTimeoutMs: number;
}): Promise<void> {
	if (await findInstance(args.name)) return;
	const launched = await launchInstance({
		name: args.name,
		imageId: await imageFor(
			args.source.kind === "fork"
				? { sourceKind: "fork", sourceRef: args.source.golden }
				: { sourceKind: "image", sourceRef: "" },
		),
		vcpus: GOLDEN_BOX_VCPUS,
		tags: {
			[KIND_TAG]: "environment",
			"paradev:org": args.organizationId,
			[REGION_TAG]:
				args.source.kind === "image" ? args.source.region : awsConfig().region,
		},
		idleMs: args.sessionTimeoutMs,
	});
	const instance = await untilRunning(launched);
	const agent = agentFor(args.name, instance);
	await waitForAgent(agent, AGENT_READY_TIMEOUT_MS);
	if (args.source.kind === "fork") await stripIdentity(agent);
	await applyEgress(args.name, instance, args.networkPolicy);
}

async function runningAgent(name: string): Promise<BoxAgentClient> {
	const instance = await requireInstance(name);
	if (stateOf(instance) !== "running") {
		throw new Error(`${name} is ${stateOf(instance)}, not running`);
	}
	return agentFor(name, instance);
}

export async function startBuildCommand(args: {
	name: string;
	key: string;
	script: string;
	env: Record<string, string>;
	cwd?: string;
	timeoutSeconds: number;
}): Promise<void> {
	const agent = await runningAgent(args.name);
	await agent.exec({
		cmd: "bash",
		args: [
			"-c",
			detachedCommandScript({
				dir: buildCommandDir(args.key),
				script: args.script,
				timeoutSeconds: args.timeoutSeconds,
			}),
		],
		env: args.env,
		user: SANDBOX_USER,
		...(args.cwd ? { cwd: args.cwd } : {}),
		detached: true,
	});
}

export async function readBuildCommand(args: {
	name: string;
	key: string;
}): Promise<BuildCommandState> {
	const agent = await runningAgent(args.name);
	const read = await agent.exec({
		cmd: "bash",
		args: ["-c", readCommandScript(buildCommandDir(args.key))],
		user: SANDBOX_USER,
	});
	return parseCommandState(read.stdout);
}

export async function buildBoxRootDiskAgents(name: string): Promise<string> {
	const agent = await runningAgent(name);
	const read = await agent.exec({
		cmd: "bash",
		args: ["-c", ROOT_DISK_AGENTS_COMMAND],
		user: "root",
	});
	return read.stdout.trim();
}

export async function buildBoxSnapshotId(name: string): Promise<string | null> {
	return (await goldenImage(name))?.ImageId ?? null;
}

export async function stopBuildBox(name: string): Promise<void> {
	const instance = await findInstance(name);
	if (!instance || stateOf(instance) !== "running") return;
	const agent = agentFor(name, instance);
	await stripIdentity(agent);
	await agent.exec({
		cmd: "rm",
		args: ["-rf", BUILD_COMMANDS_DIR],
		user: "root",
	});
	await stopInstance(idOf(instance));
}

/**
 * True once the stopped build box has an image forks can launch from. The
 * first call after the stop starts the image; the build box itself is
 * terminated once the golden is pruned (`deleteSandbox`).
 */
export async function buildBoxSnapshotTaken(
	name: string,
	previous: string | null,
): Promise<boolean> {
	const instance = await findInstance(name);
	if (!instance || stateOf(instance) !== "stopped") return false;
	const [newest] = await goldenImages(name);
	if (!newest || newest.ImageId === previous || newest.State === "failed") {
		await imageGoldenFrom(idOf(instance), name, {
			[KIND_TAG]: "environment",
			"paradev:org": tagValue(instance.Tags, "paradev:org") ?? "",
		});
		return false;
	}
	if (newest.State !== "available") return false;
	// The image holds the disk; the stopped instance would only bill it twice.
	await terminateInstance(idOf(instance));
	return true;
}

export async function sandboxExists(
	providerSandboxId: string,
): Promise<boolean> {
	if (await findInstance(providerSandboxId)) return true;
	return (await goldenImages(providerSandboxId)).length > 0;
}

export async function stopSandbox(
	providerSandboxId: string,
): Promise<{ sessionId: string | null }> {
	const instance = await findInstance(providerSandboxId);
	if (!instance) return { sessionId: null };
	const sessionId = sessionIdOf(instance);
	if (stateOf(instance) === "running" || stateOf(instance) === "pending") {
		await stopInstance(idOf(instance));
	}
	return { sessionId };
}

/** "User initiated (2026-11-30 10:00:00 GMT)" is the only record of when it stopped. */
export function stoppedAtOf(instance: Instance): number | null {
	const match = /\((\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) GMT\)/.exec(
		instance.StateTransitionReason ?? "",
	);
	return match?.[1] ? Date.parse(`${match[1].replace(" ", "T")}Z`) : null;
}

/** EC2 keeps no history of runs, so the current or last one is the only session. */
function currentSession(instance: Instance): BoxSession | null {
	const id = sessionIdOf(instance);
	const startedAt = instance.LaunchTime?.getTime();
	if (!id || startedAt === undefined) return null;
	const live = ["pending", "running"].includes(stateOf(instance));
	const vcpus = vcpusOf(instance) ?? 1;
	return {
		id,
		memoryMb: vcpus * MEMORY_MB_PER_VCPU,
		vcpus,
		startedAt,
		endedAt: live ? null : (stoppedAtOf(instance) ?? Date.now()),
		activeCpuMs: null,
		egressBytes: null,
		crashed: false,
	};
}

export async function listSandboxSessions(
	providerSandboxId: string,
	since: number,
): Promise<BoxSession[] | null> {
	const instance = await findInstance(providerSandboxId);
	if (!instance) return null;
	const session = currentSession(instance);
	if (!session || (session.endedAt !== null && session.endedAt < since)) {
		return [];
	}
	return [session];
}

export async function findSandboxSession(
	providerSandboxId: string,
	sessionId: string | null,
): Promise<{ session: BoxSession | null } | null> {
	const instance = await findInstance(providerSandboxId);
	if (!instance) return null;
	const session = currentSession(instance);
	return {
		session:
			session && (sessionId === null || session.id === sessionId)
				? session
				: null,
	};
}

export async function listActiveWorkspaceSandboxes(
	since: number,
): Promise<ActiveWorkspaceSandbox[]> {
	const instances = await listInstances({ [KIND_TAG]: "workspace" });
	const found = await Promise.all(
		instances.map(async (instance) => {
			const name = tagValue(instance.Tags, NAME_TAG);
			if (!name) return null;
			const unsettled = ["pending", "running", "stopping"].includes(
				stateOf(instance),
			);
			if (!unsettled && (stoppedAtOf(instance) ?? 0) < since) return null;
			return {
				name,
				expiresAt: await runningExpiry(name, instance),
				sessionId: sessionIdOf(instance),
			};
		}),
	);
	return found.filter((box): box is ActiveWorkspaceSandbox => box !== null);
}

/** Terminates the box and deletes the golden images under its name; best-effort. */
export async function deleteSandbox(providerSandboxId: string): Promise<void> {
	const instance = await findInstance(providerSandboxId);
	if (instance) {
		await terminateInstance(idOf(instance));
		await egress()
			.forget(providerSandboxId, instance.PrivateIpAddress ?? null)
			.catch(() => {});
	}
	for (const image of await goldenImages(providerSandboxId)) {
		await deleteImage(image);
	}
}
