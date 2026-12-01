import * as p from "@clack/prompts";
import { boolean, positional, string } from "@superset/cli-framework";
import { createApiClient } from "../../../lib/api-client";
import { command } from "../../../lib/command";
import { resolveOrganizationFromContext } from "../../../lib/resolve-org";
import { log } from "../../../lib/ssh-host-setup/log";
import { setUpHost } from "../../../lib/ssh-host-setup/set-up-host";
import { SshSession } from "../../../lib/ssh-host-setup/ssh-session";

export default command({
	sandbox: false,
	description:
		"Set up a machine you can reach over SSH as a host: install the CLI, sign it in, and keep it running",
	args: [
		positional("target")
			.required()
			.desc(
				"SSH destination, as you would pass it to ssh (user@box or a Host alias)",
			),
	],
	options: {
		org: string().desc("Organization (id, slug, or name); defaults to active"),
		name: string().desc("Name for the host; defaults to its hostname"),
		yes: boolean().desc("Install and enable without asking"),
		service: boolean().desc(
			"Run the host as a systemd user service or LaunchAgent (default). --no-service runs a plain background process that does not survive a reboot",
		),
		cliTarball: string().desc(
			"Install the CLI from this tarball (built with packages/cli/scripts/build-dist.ts) instead of downloading the published one",
		),
	},
	run: async ({ ctx, args, options, signal }) => {
		const target = args.target as string;
		const organization = await resolveOrganizationFromContext(
			ctx.api,
			ctx.config.organizationId,
			options.org,
		);
		const api = createApiClient({
			bearer: ctx.bearer,
			organizationId: organization.id,
		});

		p.intro(`paradev hosts add ${target}`);
		const ssh = await SshSession.open(target);
		try {
			const host = await setUpHost({
				session: ssh,
				api,
				organizationId: organization.id,
				name: options.name,
				yes: options.yes ?? false,
				noService: options.service === false,
				cliTarball: options.cliTarball,
				onHost: (command) => `ssh ${target} ${command}`,
				signal,
			});
			log.outro(
				`${host.name} is ready. Pick it as the host when you create a workspace.`,
			);
			return {
				data: {
					hostId: host.hostId,
					name: host.name,
					organizationId: organization.id,
					platform: host.platform,
					runsAs: host.runsAs,
					credential: host.credential,
				},
				message: `${host.name} (${host.hostId}) is online`,
			};
		} finally {
			await ssh.close();
		}
	},
});
