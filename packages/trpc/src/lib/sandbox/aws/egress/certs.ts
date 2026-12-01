import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface KeyPair {
	cert: string;
	key: string;
}

/**
 * The egress proxy's certificate authority, which boxes trust, and the leaf
 * certificates it signs per host on first use. Kept on disk so a restart
 * keeps the CA the boxes already trust. Uses the openssl CLI: Node has no API
 * that creates X.509 certificates.
 */
export class EgressCertificates {
	private readonly leaves = new Map<string, KeyPair>();

	constructor(
		private readonly dir: string,
		private readonly openssl = "openssl",
	) {
		mkdirSync(join(dir, "leaf"), { recursive: true });
	}

	private run(args: string[]): void {
		execFileSync(this.openssl, args, { stdio: "ignore" });
	}

	ca(): KeyPair {
		const cert = join(this.dir, "ca.crt");
		const key = join(this.dir, "ca.key");
		if (!existsSync(cert) || !existsSync(key)) {
			// Its own config: a system default adds extensions of its own, and a
			// duplicate extension makes the certificate invalid.
			const config = join(this.dir, "ca.cnf");
			writeFileSync(
				config,
				[
					"[req]",
					"distinguished_name = dn",
					"x509_extensions = v3_ca",
					"prompt = no",
					"[dn]",
					"CN = Paradev box egress CA",
					"[v3_ca]",
					"basicConstraints = critical,CA:TRUE",
					"keyUsage = critical,keyCertSign,cRLSign",
					"subjectKeyIdentifier = hash",
					"",
				].join("\n"),
			);
			this.run([
				"req",
				"-x509",
				"-newkey",
				"ec",
				"-pkeyopt",
				"ec_paramgen_curve:prime256v1",
				"-nodes",
				"-keyout",
				key,
				"-out",
				cert,
				"-days",
				"3650",
				"-config",
				config,
			]);
		}
		return { cert: readFileSync(cert, "utf8"), key: readFileSync(key, "utf8") };
	}

	leaf(host: string): KeyPair {
		const cached = this.leaves.get(host);
		if (cached) return cached;
		const safe = host.replace(/[^a-z0-9.-]/g, "_");
		const cert = join(this.dir, "leaf", `${safe}.crt`);
		const key = join(this.dir, "leaf", `${safe}.key`);
		if (!existsSync(cert) || !existsSync(key)) {
			this.ca();
			const csr = join(this.dir, "leaf", `${safe}.csr`);
			const ext = join(this.dir, "leaf", `${safe}.ext`);
			writeFileSync(
				ext,
				`subjectAltName=DNS:${host}\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature\nauthorityKeyIdentifier=keyid\nbasicConstraints=CA:FALSE\n`,
			);
			this.run([
				"req",
				"-newkey",
				"ec",
				"-pkeyopt",
				"ec_paramgen_curve:prime256v1",
				"-nodes",
				"-keyout",
				key,
				"-out",
				csr,
				"-subj",
				`/CN=${host}`,
			]);
			this.run([
				"x509",
				"-req",
				"-in",
				csr,
				"-CA",
				join(this.dir, "ca.crt"),
				"-CAkey",
				join(this.dir, "ca.key"),
				"-CAcreateserial",
				"-days",
				"397",
				"-out",
				cert,
				"-extfile",
				ext,
			]);
		}
		const pair = {
			cert: readFileSync(cert, "utf8"),
			key: readFileSync(key, "utf8"),
		};
		this.leaves.set(host, pair);
		return pair;
	}
}
