export type {
	AdoptOptions,
	Pty,
	PtyOnData,
	PtyOnExit,
	SpawnOptions,
} from "./Pty.ts";
export {
	adoptFromFd,
	drainPendingKills,
	SUPPORTS_FD_HANDOFF,
	spawn,
} from "./Pty.ts";
