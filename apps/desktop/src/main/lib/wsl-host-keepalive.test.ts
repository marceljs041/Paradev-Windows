import { describe, expect, test } from "bun:test";
import { keepAliveScript } from "./wsl-host-keepalive";

describe("keepAliveScript", () => {
	test("starts the host for its server, then holds the distro open", () => {
		const script = keepAliveScript({
			distro: "Ubuntu",
			organizationId: "org-1",
			bin: "/home/me/superset/bin/superset",
			env: { SUPERSET_API_URL: "https://api.example.com" },
		});
		expect(script).toBe(
			"SUPERSET_API_URL='https://api.example.com' '/home/me/superset/bin/superset' start --daemon --org 'org-1' >/dev/null 2>&1 || true\nexec sleep infinity",
		);
	});
});
