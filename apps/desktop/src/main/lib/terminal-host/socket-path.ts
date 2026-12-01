import { createHash } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { namedPipePath } from "@superset/pty-daemon/ipc-endpoint";

export function terminalHostSocketPath(
	home: string,
	temporaryRoot = tmpdir(),
	platform: NodeJS.Platform = process.platform,
): string {
	const id = createHash("sha256")
		.update(resolve(home))
		.digest("hex")
		.slice(0, 16);
	if (platform === "win32") return namedPipePath(`paradev-terminal-${id}`);
	const path = join(home, "terminal-host.sock");
	// Darwin limits Unix socket paths to 104 bytes, including the terminator.
	if (Buffer.byteLength(path) < 104) return path;
	const directoryName = `paradev-terminal-${userInfo().uid}`;
	let directory = join(temporaryRoot, directoryName);
	if (Buffer.byteLength(join(directory, `${id}.sock`)) >= 104) {
		directory = join("/tmp", directoryName);
	}
	try {
		mkdirSync(directory, { mode: 0o700 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}
	const info = lstatSync(directory);
	if (
		!info.isDirectory() ||
		info.uid !== userInfo().uid ||
		(info.mode & 0o077) !== 0
	) {
		throw new Error(
			"Terminal socket directory is not private to the current user",
		);
	}
	return join(directory, `${id}.sock`);
}
