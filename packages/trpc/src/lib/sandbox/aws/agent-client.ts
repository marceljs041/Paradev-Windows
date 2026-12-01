import type {
	BoxFile,
	BoxStatus,
	EgressRequest,
	ExecRequest,
	ExecResult,
} from "./box-agent/protocol";

/** The box agent's control API on one instance; `key` is that box's derived key. */
export class BoxAgentClient {
	constructor(
		private readonly baseUrl: string,
		private readonly key: string,
	) {}

	private async call<T>(
		path: string,
		body?: unknown,
		timeoutMs = 15_000,
	): Promise<T> {
		const response = await fetch(`${this.baseUrl}${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				authorization: `Bearer ${this.key}`,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!response.ok) {
			throw new Error(
				`box agent ${path} answered ${response.status}: ${await response.text().catch(() => "")}`,
			);
		}
		return (await response.json()) as T;
	}

	status(timeoutMs = 3_000): Promise<BoxStatus> {
		return this.call("/status", undefined, timeoutMs);
	}

	setExpiresAt(at: number): Promise<BoxStatus> {
		return this.call("/expires", { at });
	}

	writeFiles(
		files: { path: string; content: string | Buffer; mode?: number }[],
	) {
		const encoded: BoxFile[] = files.map((file) => ({
			path: file.path,
			content: Buffer.from(file.content).toString("base64"),
			mode: file.mode ?? 0o644,
		}));
		return this.call<{ ok: true }>("/files", { files: encoded }, 60_000);
	}

	exec(request: ExecRequest): Promise<ExecResult> {
		return this.call("/exec", request, (request.timeoutMs ?? 120_000) + 5_000);
	}

	setEgress(request: EgressRequest) {
		return this.call<{ ok: true }>("/egress", request, 60_000);
	}
}

/** Polls until the agent answers; it starts a few seconds after the instance runs. */
export async function waitForAgent(
	agent: BoxAgentClient,
	timeoutMs: number,
): Promise<BoxStatus> {
	const deadline = Date.now() + timeoutMs;
	let last: unknown;
	while (Date.now() < deadline) {
		try {
			const status = await agent.status();
			if (status.container) return status;
		} catch (error) {
			last = error;
		}
		await new Promise((resolve) => setTimeout(resolve, 1_000));
	}
	throw new Error("box agent did not answer in time", { cause: last });
}
