/**
 * The server name in a TLS ClientHello, so a transparent proxy can route a
 * connection by host without terminating TLS. Returns undefined while the
 * buffer is too short to tell, and null when it is not a ClientHello with SNI.
 */
export function readSni(data: Uint8Array): string | null | undefined {
	if (data.length < 5) return undefined;
	if (data[0] !== 0x16) return null;
	const recordLength = ((data[3] ?? 0) << 8) | (data[4] ?? 0);
	if (data.length < 5 + recordLength) return undefined;
	let at = 5;
	if (data[at] !== 0x01) return null;
	at += 4; // handshake type + length
	at += 2 + 32; // version + random
	const sessionIdLength = data[at] ?? 0;
	at += 1 + sessionIdLength;
	const cipherLength = ((data[at] ?? 0) << 8) | (data[at + 1] ?? 0);
	at += 2 + cipherLength;
	const compressionLength = data[at] ?? 0;
	at += 1 + compressionLength;
	const extensionsEnd = at + 2 + (((data[at] ?? 0) << 8) | (data[at + 1] ?? 0));
	at += 2;
	while (at + 4 <= extensionsEnd && at + 4 <= data.length) {
		const type = ((data[at] ?? 0) << 8) | (data[at + 1] ?? 0);
		const length = ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0);
		at += 4;
		if (type === 0x0000) {
			// server_name list: length(2), then entries of type(1) length(2) name.
			let entry = at + 2;
			const listEnd = at + length;
			while (entry + 3 <= listEnd) {
				const nameType = data[entry];
				const nameLength =
					((data[entry + 1] ?? 0) << 8) | (data[entry + 2] ?? 0);
				if (nameType === 0) {
					return new TextDecoder()
						.decode(data.subarray(entry + 3, entry + 3 + nameLength))
						.toLowerCase();
				}
				entry += 3 + nameLength;
			}
			return null;
		}
		at += length;
	}
	return null;
}
