import { afterEach, describe, expect, it } from "bun:test";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { mapCookieRows } from "./chrome-cookie-import";
import {
	decryptWindowsCookieValue,
	isAppBoundCookieValue,
	parseLocalStateEncryptedKey,
	readWindowsCookieKey,
} from "./windows-cookie-crypto";

const KEY = randomBytes(32);

function encryptWindows(
	plaintext: Buffer,
	key: Buffer,
	version: "v10" | "v11" = "v10",
): Buffer {
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, nonce);
	const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
	return Buffer.concat([
		Buffer.from(version),
		nonce,
		body,
		cipher.getAuthTag(),
	]);
}

function localStateWithKey(blob: Buffer): string {
	const encoded = Buffer.concat([Buffer.from("DPAPI"), blob]).toString(
		"base64",
	);
	return JSON.stringify({ os_crypt: { encrypted_key: encoded } });
}

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true });
});

describe("decryptWindowsCookieValue", () => {
	it("decrypts v10 and v11 AES-256-GCM values", () => {
		expect(
			decryptWindowsCookieValue(
				encryptWindows(Buffer.from("token-1"), KEY),
				KEY,
			),
		).toBe("token-1");
		expect(
			decryptWindowsCookieValue(
				encryptWindows(Buffer.from("token-2"), KEY, "v11"),
				KEY,
			),
		).toBe("token-2");
	});

	it("strips the SHA-256(host) prefix newer Chrome adds", () => {
		const plaintext = Buffer.concat([
			createHash("sha256").update(".example.com").digest(),
			Buffer.from("session-value"),
		]);
		expect(decryptWindowsCookieValue(encryptWindows(plaintext, KEY), KEY)).toBe(
			"session-value",
		);
	});

	it("returns null for the wrong key, app-bound values, and short input", () => {
		const encrypted = encryptWindows(Buffer.from("x"), KEY);
		expect(decryptWindowsCookieValue(encrypted, randomBytes(32))).toBeNull();
		const v20 = Buffer.concat([Buffer.from("v20"), randomBytes(40)]);
		expect(decryptWindowsCookieValue(v20, KEY)).toBeNull();
		expect(decryptWindowsCookieValue(Buffer.from("v10abc"), KEY)).toBeNull();
	});
});

describe("mapCookieRows with app-bound cookies", () => {
	const row = (encrypted_value: Buffer) => ({
		host_key: ".example.com",
		name: "sid",
		value: "",
		encrypted_value,
		path: "/",
		expires_utc: 0,
		is_secure: 1,
		is_httponly: 1,
		samesite: 1,
		is_persistent: 0,
	});
	const v20 = Buffer.concat([Buffer.from("v20"), randomBytes(40)]);

	it("keeps v10 cookies and does not treat app-bound rows as a wrong key", () => {
		const cookies = mapCookieRows(
			[row(encryptWindows(Buffer.from("a"), KEY)), row(v20)],
			KEY,
			decryptWindowsCookieValue,
		);
		expect(cookies?.map((cookie) => cookie.value)).toEqual(["a"]);
		expect(mapCookieRows([row(v20)], KEY, decryptWindowsCookieValue)).toEqual(
			[],
		);
		expect(isAppBoundCookieValue(v20)).toBe(true);
	});
});

describe("readWindowsCookieKey", () => {
	it("passes the DPAPI blob without its tag to the unprotect call", async () => {
		const root = mkdtempSync(path.join(os.tmpdir(), "cookie-key-"));
		roots.push(root);
		const localState = path.join(root, "Local State");
		const blob = randomBytes(64);
		writeFileSync(localState, localStateWithKey(blob));
		const seen: Buffer[] = [];
		const key = await readWindowsCookieKey(localState, async (input) => {
			seen.push(input);
			return KEY;
		});
		expect(key?.equals(KEY)).toBe(true);
		expect(seen[0]?.equals(blob)).toBe(true);
	});

	it("returns null when the key is missing or DPAPI fails", async () => {
		const root = mkdtempSync(path.join(os.tmpdir(), "cookie-key-"));
		roots.push(root);
		const localState = path.join(root, "Local State");
		writeFileSync(localState, localStateWithKey(randomBytes(8)));
		expect(await readWindowsCookieKey(localState, async () => null)).toBeNull();
		expect(
			await readWindowsCookieKey(path.join(root, "missing"), async () => KEY),
		).toBeNull();
		expect(parseLocalStateEncryptedKey("{}")).toBeNull();
		expect(
			parseLocalStateEncryptedKey(
				JSON.stringify({ os_crypt: { encrypted_key: "bm9wZQ==" } }),
			),
		).toBeNull();
	});
});
