export interface HostCommandResult {
	exitCode: number;
	stdout: string;
	stderr: string;
}

/** A shell on the machine being set up as a host: over SSH, or in a WSL distro. */
export interface HostSession {
	/** How the user names the machine in messages ("user@box", "WSL Ubuntu"). */
	readonly target: string;
	run(script: string, stdin?: string): Promise<HostCommandResult>;
	/** Runs a script with its output shown live, and a TTY when asked. */
	stream(script: string, options?: { tty?: boolean }): Promise<number>;
	/** Runs a script as root without a password, where the machine allows it (WSL). */
	runAsRoot?(script: string): Promise<HostCommandResult>;
	/** Copies a local file to a path on the machine. */
	upload(localPath: string, remotePath: string): Promise<void>;
	close(): Promise<void>;
}
