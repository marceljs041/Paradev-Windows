import { execFile } from "node:child_process";
import { readWslHosts } from "@superset/agent-setup/wsl-hosts";
import { hostIdFromMachineId } from "@superset/shared/host-info";

/** A folder inside a WSL distro, as Windows shows it and as the distro does. */
export interface WslFolder {
	distro: string;
	linuxPath: string;
	/** The distro's host, when `paradev hosts add-wsl` set it up for this organization. */
	hostId: string | null;
}

const WSL_UNC = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/i;

/** `\\wsl.localhost\Ubuntu\home\me` (or `\\wsl$\...`) is `/home/me` in Ubuntu. */
export function parseWslUncPath(
	path: string,
): { distro: string; linuxPath: string } | null {
	const match = WSL_UNC.exec(path);
	if (!match?.[1]) return null;
	const rest = (match[2] ?? "").replaceAll("\\", "/").replace(/\/+$/, "");
	return { distro: match[1], linuxPath: rest || "/" };
}

const hostIds = new Map<string, Promise<string | null>>();

/** The host id a distro's host registers with: derived from its machine id. */
function distroHostId(distro: string): Promise<string | null> {
	const key = distro.toLowerCase();
	let hostId = hostIds.get(key);
	if (!hostId) {
		hostId = new Promise((resolve) => {
			execFile(
				"wsl.exe",
				["-d", distro, "--exec", "cat", "/etc/machine-id"],
				{ windowsHide: true, timeout: 15_000 },
				(error, stdout) => {
					const machineId = stdout.trim();
					resolve(error || !machineId ? null : hostIdFromMachineId(machineId));
				},
			);
		});
		hostIds.set(key, hostId);
		void hostId.then((id) => {
			if (id === null) hostIds.delete(key);
		});
	}
	return hostId;
}

export async function wslFolderFor(
	path: string,
	organizationId: string | null,
): Promise<WslFolder | null> {
	if (process.platform !== "win32") return null;
	const parsed = parseWslUncPath(path);
	if (!parsed) return null;
	const registered = readWslHosts().some(
		(host) =>
			host.distro.toLowerCase() === parsed.distro.toLowerCase() &&
			(organizationId === null || host.organizationId === organizationId),
	);
	return {
		...parsed,
		hostId: registered ? await distroHostId(parsed.distro) : null,
	};
}
