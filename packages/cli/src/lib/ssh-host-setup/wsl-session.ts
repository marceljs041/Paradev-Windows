import { wslScriptArgv } from "@superset/agent-setup/wsl-hosts";
import { CLIError } from "@superset/cli-framework";
import { shellQuote } from "../shell-quote";
import type { HostCommandResult, HostSession } from "./host-session";

export { wslScriptArgv };

/** `wsl.exe -l -q` prints UTF-16LE, one distro per line. */
export function parseWslDistros(output: Uint8Array): string[] {
	return Buffer.from(output)
		.toString("utf16le")
		.replaceAll("\0", "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
}

export async function listWslDistros(): Promise<string[]> {
	const child = Bun.spawn(["wsl.exe", "-l", "-q"], {
		stdin: "ignore",
		stdout: "pipe",
		stderr: "ignore",
	});
	const [output, exitCode] = await Promise.all([
		new Response(child.stdout).bytes(),
		child.exited,
	]);
	return exitCode === 0 ? parseWslDistros(output) : [];
}

/** A shell in a WSL distro on this Windows machine. */
export class WslSession implements HostSession {
	readonly target: string;

	private constructor(readonly distro: string) {
		this.target = `WSL ${distro}`;
	}

	static async open(distro: string): Promise<WslSession> {
		if (process.platform !== "win32") {
			throw new CLIError("WSL hosts are set up from Windows");
		}
		const distros = await listWslDistros();
		if (!distros.some((name) => name.toLowerCase() === distro.toLowerCase())) {
			throw new CLIError(
				`There is no WSL distro named ${distro}`,
				distros.length > 0
					? `Installed distros: ${distros.join(", ")}`
					: "Install one with: wsl --install -d Ubuntu",
			);
		}
		return new WslSession(distro);
	}

	run(script: string, stdin?: string): Promise<HostCommandResult> {
		return this.exec(wslScriptArgv(this.distro, script), stdin);
	}

	/** Windows can enter any distro as root, so no sudo password is asked. */
	runAsRoot(script: string): Promise<HostCommandResult> {
		return this.exec(wslScriptArgv(this.distro, script, { user: "root" }));
	}

	private async exec(
		argv: string[],
		stdin?: string,
	): Promise<HostCommandResult> {
		const child = Bun.spawn(argv, {
			stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
			stdout: "pipe",
			stderr: "pipe",
		});
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		return { exitCode, stdout, stderr };
	}

	async stream(script: string, { tty = false } = {}): Promise<number> {
		const child = Bun.spawn(wslScriptArgv(this.distro, script), {
			stdin: tty ? "inherit" : "ignore",
			stdout: 2,
			stderr: "inherit",
		});
		return child.exited;
	}

	async upload(localPath: string, remotePath: string): Promise<void> {
		const child = Bun.spawn(
			wslScriptArgv(this.distro, `cat > ${shellQuote(remotePath)}`),
			{ stdin: Bun.file(localPath), stdout: "ignore", stderr: "pipe" },
		);
		const [stderr, exitCode] = await Promise.all([
			new Response(child.stderr).text(),
			child.exited,
		]);
		if (exitCode !== 0) {
			throw new CLIError(
				`Copying ${localPath} into ${this.target} failed`,
				stderr.trim(),
			);
		}
	}

	async close(): Promise<void> {}
}
