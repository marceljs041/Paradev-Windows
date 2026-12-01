import { execFile } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { readFile } from "node:fs/promises";
import { cookieValueFromPlaintext } from "./cookie-plaintext";

const DPAPI_PREFIX = "DPAPI";
const AES_GCM_KEY_LENGTH = 32;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const VERSION_PREFIX_LENGTH = 3;
const DPAPI_INPUT_ENV = "PARADEV_DPAPI_INPUT";
const DPAPI_TIMEOUT_MS = 15_000;

/**
 * Chrome 127+ encrypts new cookies with an app-bound key ("v20") that only
 * Chrome's elevated service can unwrap. They cannot be imported.
 */
export function isAppBoundCookieValue(encryptedValue: unknown): boolean {
	return (
		Buffer.isBuffer(encryptedValue) &&
		encryptedValue.length >= VERSION_PREFIX_LENGTH &&
		encryptedValue.subarray(0, VERSION_PREFIX_LENGTH).toString() === "v20"
	);
}

/** The DPAPI blob in `Local State` → `os_crypt.encrypted_key`, without its "DPAPI" tag. */
export function parseLocalStateEncryptedKey(localState: string): Buffer | null {
	try {
		const parsed = JSON.parse(localState) as {
			os_crypt?: { encrypted_key?: unknown };
		};
		const encoded = parsed.os_crypt?.encrypted_key;
		if (typeof encoded !== "string") return null;
		const raw = Buffer.from(encoded, "base64");
		if (raw.subarray(0, DPAPI_PREFIX.length).toString() !== DPAPI_PREFIX)
			return null;
		return raw.subarray(DPAPI_PREFIX.length);
	} catch {
		return null;
	}
}

export type DpapiUnprotect = (blob: Buffer) => Promise<Buffer | null>;

const UNPROTECT_SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$blob = [Convert]::FromBase64String($env:${DPAPI_INPUT_ENV})
$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($plain))`;

/** CryptUnprotectData for the current user, through PowerShell, so no native module ships. */
export const unprotectWithDpapi: DpapiUnprotect = (blob) =>
	new Promise((resolve) => {
		execFile(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", UNPROTECT_SCRIPT],
			{
				env: { ...process.env, [DPAPI_INPUT_ENV]: blob.toString("base64") },
				timeout: DPAPI_TIMEOUT_MS,
				windowsHide: true,
			},
			(error, stdout) => {
				const output = stdout?.trim();
				resolve(error || !output ? null : Buffer.from(output, "base64"));
			},
		);
	});

/** The AES-256-GCM cookie key of a Chromium user-data dir, or null when unavailable. */
export async function readWindowsCookieKey(
	localStatePath: string,
	unprotect: DpapiUnprotect = unprotectWithDpapi,
): Promise<Buffer | null> {
	let localState: string;
	try {
		localState = await readFile(localStatePath, "utf8");
	} catch {
		return null;
	}
	const blob = parseLocalStateEncryptedKey(localState);
	if (!blob) return null;
	const key = await unprotect(blob);
	return key?.length === AES_GCM_KEY_LENGTH ? key : null;
}

/** Decrypts a Windows "v10"/"v11" cookie: 12-byte nonce, ciphertext, 16-byte tag. */
export function decryptWindowsCookieValue(
	encryptedValue: Buffer,
	key: Buffer,
): string | null {
	try {
		const version = encryptedValue
			.subarray(0, VERSION_PREFIX_LENGTH)
			.toString();
		if (version !== "v10" && version !== "v11") return null;
		const nonceEnd = VERSION_PREFIX_LENGTH + NONCE_LENGTH;
		if (encryptedValue.length < nonceEnd + TAG_LENGTH) return null;
		const decipher = createDecipheriv(
			"aes-256-gcm",
			key,
			encryptedValue.subarray(VERSION_PREFIX_LENGTH, nonceEnd),
		);
		decipher.setAuthTag(encryptedValue.subarray(-TAG_LENGTH));
		const plaintext = Buffer.concat([
			decipher.update(encryptedValue.subarray(nonceEnd, -TAG_LENGTH)),
			decipher.final(),
		]);
		return cookieValueFromPlaintext(plaintext);
	} catch {
		return null;
	}
}
