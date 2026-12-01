import { execFile } from "node:child_process";
import { userInfo } from "node:os";

const LOCAL_SYSTEM_SID = "*S-1-5-18";

export type IcaclsRunner = (args: string[]) => Promise<void>;

const runIcacls: IcaclsRunner = (args) =>
	new Promise((resolve, reject) => {
		execFile("icacls.exe", args, { windowsHide: true }, (error) =>
			error ? reject(error) : resolve(),
		);
	});

function currentWindowsUser(env: NodeJS.ProcessEnv): string {
	const name = userInfo().username;
	return env.USERDOMAIN ? `${env.USERDOMAIN}\\${name}` : name;
}

export function ownerOnlyAclArgs(path: string, user: string): string[] {
	return [
		path,
		"/inheritance:r",
		"/grant:r",
		`${user}:F`,
		`${LOCAL_SYSTEM_SID}:F`,
	];
}

/** Windows counterpart of chmod 0600: chmod does not change Windows ACLs. */
export async function restrictToOwner(
	path: string,
	{
		platform = process.platform,
		runner = runIcacls,
		env = process.env,
	}: {
		platform?: NodeJS.Platform;
		runner?: IcaclsRunner;
		env?: NodeJS.ProcessEnv;
	} = {},
): Promise<void> {
	if (platform !== "win32") return;
	await runner(ownerOnlyAclArgs(path, currentWindowsUser(env)));
}
