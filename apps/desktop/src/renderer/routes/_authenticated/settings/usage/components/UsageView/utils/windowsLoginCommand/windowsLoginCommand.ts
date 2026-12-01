import { type AccountCredentialKind, API_BILLING_MARKER } from "../apiBilling";
import type { ManagedAgent } from "../visibleQuotaAgents";

/** The host a login command runs on, as the host's `usage.logins` reports it. */
export interface LoginHost {
	platform?: string;
	homeDir: string;
}

export function isWindowsHost(host: LoginHost | undefined): host is LoginHost {
	return host?.platform === "win32";
}

const CONFIG_DIR_ENV: Record<ManagedAgent, string> = {
	claude: "CLAUDE_CONFIG_DIR",
	codex: "CODEX_HOME",
};

const LOGIN_COMMAND: Record<ManagedAgent, string> = {
	claude: "claude auth login",
	codex: "codex login",
};

/** Windows paths cannot contain `"`, so a double-quoted path is literal to cmd.exe. */
function cmdQuote(value: string): string {
	return `"${value}"`;
}

function powerShellQuote(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/**
 * The cmd.exe form of the provider login for `dir` (null = the CLI's own
 * default). Runs under `cmd /d /s /c`, so `set` only changes that one process.
 */
export function windowsLoginCommand(
	host: LoginHost,
	agent: ManagedAgent,
	dir: string | null,
	credentialKind: AccountCredentialKind,
): string {
	if (credentialKind === "api_key") {
		return windowsApiBillingLoginCommand(
			agent,
			dir ?? `${host.homeDir}\\.${agent}`,
		);
	}
	if (dir === null) return LOGIN_COMMAND[agent];
	return `mkdir ${cmdQuote(dir)} 2>nul & set ${cmdQuote(`${CONFIG_DIR_ENV[agent]}=${dir}`)} && ${LOGIN_COMMAND[agent]}`;
}

/**
 * Windows form of `apiBillingLoginCommand`. cmd.exe cannot read input with
 * echo off, so the Codex key prompt runs in PowerShell.
 */
function windowsApiBillingLoginCommand(
	agent: ManagedAgent,
	dir: string,
): string {
	const marker = `${dir}\\${API_BILLING_MARKER}`;
	if (agent === "claude") {
		return `mkdir ${cmdQuote(dir)} 2>nul & set ${cmdQuote(`CLAUDE_CONFIG_DIR=${dir}`)} && claude auth login --console && (echo claude)>${cmdQuote(marker)}`;
	}
	const script = [
		`New-Item -ItemType Directory -Force -Path ${powerShellQuote(dir)} | Out-Null`,
		"$key = Read-Host 'OpenAI API key' -AsSecureString",
		`$env:CODEX_HOME = ${powerShellQuote(dir)}`,
		"[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($key)) | codex login --with-api-key",
		`if ($LASTEXITCODE -eq 0) { Set-Content -LiteralPath ${powerShellQuote(marker)} -Value codex -NoNewline }`,
		"exit $LASTEXITCODE",
	].join("; ");
	return `powershell -NoLogo -NoProfile -Command "${script}"`;
}
