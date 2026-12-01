/** Newer Chrome prepends a 32-byte SHA-256(host) to the plaintext. */
const HOST_HASH_PREFIX_LENGTH = 32;

/** Rejects strings containing control bytes — a sign we stripped the wrong prefix. */
function isLikelyText(value: string): boolean {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: detecting them is the point.
	return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
}

/**
 * Older Chrome stores the plaintext directly; newer Chrome prepends a 32-byte
 * SHA-256(host). The prefix is random bytes, so the raw decode fails the text
 * check and we fall through to stripping it.
 */
export function cookieValueFromPlaintext(plaintext: Buffer): string | null {
	const raw = plaintext.toString("utf8");
	if (isLikelyText(raw)) return raw;
	if (plaintext.length >= HOST_HASH_PREFIX_LENGTH) {
		const withoutPrefix = plaintext
			.subarray(HOST_HASH_PREFIX_LENGTH)
			.toString("utf8");
		if (isLikelyText(withoutPrefix)) return withoutPrefix;
	}
	return null;
}
