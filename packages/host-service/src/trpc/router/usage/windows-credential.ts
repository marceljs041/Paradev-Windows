import { execFile } from "node:child_process";

const TARGET_ENV = "PARADEV_CREDENTIAL_TARGET";
const READ_TIMEOUT_MS = 10_000;

// CredReadW through P/Invoke, so no native module ships with host-service.
// The target comes in through the environment, never through the script text.
export const READ_CREDENTIAL_SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ParadevCredential {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr credential);
  public static string Read(string target) {
    IntPtr pointer;
    if (!CredReadW(target, 1, 0, out pointer)) return null;
    try {
      var credential = (CREDENTIAL)Marshal.PtrToStructure(pointer, typeof(CREDENTIAL));
      var blob = new byte[credential.CredentialBlobSize];
      if (blob.Length > 0) Marshal.Copy(credential.CredentialBlob, blob, 0, blob.Length);
      return Convert.ToBase64String(blob);
    } finally { CredFree(pointer); }
  }
}
'@
$blob = [ParadevCredential]::Read($env:${TARGET_ENV})
if ($null -ne $blob) { [Console]::Out.Write("ok:" + $blob) }`;

export type PowerShellRunner = (
	script: string,
	env: Record<string, string>,
) => Promise<string>;

export const runPowerShell: PowerShellRunner = (script, env) =>
	new Promise((resolve, reject) => {
		execFile(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", script],
			{
				env: { ...process.env, ...env },
				timeout: READ_TIMEOUT_MS,
				windowsHide: true,
			},
			(error, stdout) => (error ? reject(error) : resolve(stdout)),
		);
	});

/** Go and Node keyrings store UTF-8; Windows' own tools store UTF-16LE. */
export function decodeCredentialBlob(blob: Buffer): string {
	const looksUtf16 =
		blob.length >= 2 &&
		blob.length % 2 === 0 &&
		blob.subarray(1).every((byte, index) => index % 2 !== 0 || byte === 0);
	return blob.toString(looksUtf16 ? "utf16le" : "utf8");
}

/** Generic credential by target name, or null when absent or not on Windows. */
export async function readWindowsCredential(
	target: string,
	{
		runner = runPowerShell,
		platform = process.platform,
	}: { runner?: PowerShellRunner; platform?: NodeJS.Platform } = {},
): Promise<string | null> {
	if (platform !== "win32") return null;
	try {
		const stdout = (
			await runner(READ_CREDENTIAL_SCRIPT, { [TARGET_ENV]: target })
		).trim();
		if (!stdout.startsWith("ok:")) return null;
		return decodeCredentialBlob(Buffer.from(stdout.slice(3), "base64"));
	} catch {
		return null;
	}
}
