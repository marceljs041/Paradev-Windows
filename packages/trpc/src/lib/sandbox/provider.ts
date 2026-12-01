/**
 * Where cloud workspace boxes run, chosen by SANDBOX_PROVIDER: Vercel Sandbox,
 * or EC2 in your own AWS account. Both modules export the same functions.
 */
import { env } from "../../env";
import * as aws from "./aws/provider";
import * as vercel from "./vercel";

type Provider = Pick<
	typeof vercel,
	| "provisionSandbox"
	| "settleSandbox"
	| "pushManagedEnv"
	| "applyClaimInPlace"
	| "describeSandbox"
	| "topUpSandboxSession"
	| "wakeSandbox"
	| "stopAndSnapshot"
	| "promoteSandboxToEnvironment"
	| "waitForStopSnapshot"
	| "createBuildBox"
	| "startBuildCommand"
	| "readBuildCommand"
	| "buildBoxRootDiskAgents"
	| "buildBoxSnapshotId"
	| "stopBuildBox"
	| "buildBoxSnapshotTaken"
	| "sandboxExists"
	| "stopSandbox"
	| "listSandboxSessions"
	| "findSandboxSession"
	| "listActiveWorkspaceSandboxes"
	| "deleteSandbox"
>;

const providers: Record<"vercel" | "aws", Provider> = { vercel, aws };

function current(): Provider {
	return providers[env.SANDBOX_PROVIDER === "aws" ? "aws" : "vercel"];
}

export const provisionSandbox: Provider["provisionSandbox"] = (...args) =>
	current().provisionSandbox(...args);
export const settleSandbox: Provider["settleSandbox"] = (...args) =>
	current().settleSandbox(...args);
export const pushManagedEnv: Provider["pushManagedEnv"] = (...args) =>
	current().pushManagedEnv(...args);
export const applyClaimInPlace: Provider["applyClaimInPlace"] = (...args) =>
	current().applyClaimInPlace(...args);
export const describeSandbox: Provider["describeSandbox"] = (...args) =>
	current().describeSandbox(...args);
export const topUpSandboxSession: Provider["topUpSandboxSession"] = (...args) =>
	current().topUpSandboxSession(...args);
export const wakeSandbox: Provider["wakeSandbox"] = (...args) =>
	current().wakeSandbox(...args);
export const stopAndSnapshot: Provider["stopAndSnapshot"] = (...args) =>
	current().stopAndSnapshot(...args);
export const promoteSandboxToEnvironment: Provider["promoteSandboxToEnvironment"] =
	(...args) => current().promoteSandboxToEnvironment(...args);
export const waitForStopSnapshot: Provider["waitForStopSnapshot"] = (...args) =>
	current().waitForStopSnapshot(...args);
export const createBuildBox: Provider["createBuildBox"] = (...args) =>
	current().createBuildBox(...args);
export const startBuildCommand: Provider["startBuildCommand"] = (...args) =>
	current().startBuildCommand(...args);
export const readBuildCommand: Provider["readBuildCommand"] = (...args) =>
	current().readBuildCommand(...args);
export const buildBoxRootDiskAgents: Provider["buildBoxRootDiskAgents"] = (
	...args
) => current().buildBoxRootDiskAgents(...args);
export const buildBoxSnapshotId: Provider["buildBoxSnapshotId"] = (...args) =>
	current().buildBoxSnapshotId(...args);
export const stopBuildBox: Provider["stopBuildBox"] = (...args) =>
	current().stopBuildBox(...args);
export const buildBoxSnapshotTaken: Provider["buildBoxSnapshotTaken"] = (
	...args
) => current().buildBoxSnapshotTaken(...args);
export const sandboxExists: Provider["sandboxExists"] = (...args) =>
	current().sandboxExists(...args);
export const stopSandbox: Provider["stopSandbox"] = (...args) =>
	current().stopSandbox(...args);
export const listSandboxSessions: Provider["listSandboxSessions"] = (...args) =>
	current().listSandboxSessions(...args);
export const findSandboxSession: Provider["findSandboxSession"] = (...args) =>
	current().findSandboxSession(...args);
export const listActiveWorkspaceSandboxes: Provider["listActiveWorkspaceSandboxes"] =
	(...args) => current().listActiveWorkspaceSandboxes(...args);
export const deleteSandbox: Provider["deleteSandbox"] = (...args) =>
	current().deleteSandbox(...args);

export {
	type ActiveWorkspaceSandbox,
	type BoxSession,
	type BuildBoxSource,
	type BuildCommandState,
	CloudWorkspaceNotStartedError,
	HOST_SERVICE_PORT,
	keepaliveWindowMs,
	MEMORY_MB_PER_VCPU,
	type SandboxClaim,
	type SandboxEnvironment,
	SandboxNotReadyError,
	SandboxUnavailableError,
	SESSION_TIMEOUT_MS,
	sessionEndedAt,
	stripWorkspaceIdentity,
} from "./vercel";
