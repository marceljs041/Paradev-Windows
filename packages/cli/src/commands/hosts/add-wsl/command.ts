import * as p from "@clack/prompts";
import { saveWslHost } from "@superset/agent-setup/wsl-hosts";
import { boolean, positional, string } from "@superset/cli-framework";
import { createApiClient } from "../../../lib/api-client";
import { command } from "../../../lib/command";
import { resolveOrganizationFromContext } from "../../../lib/resolve-org";
import { log } from "../../../lib/ssh-host-setup/log";
import { setUpHost } from "../../../lib/ssh-host-setup/set-up-host";
import { WslSession } from "../../../lib/ssh-host-setup/wsl-session";

export default command({
	sandbox: false,
	description:
		"Set up a WSL distro on this Windows machine as a host, so projects in Linux get Linux terminals, git and agents",
	args: [
		positional("distro")
			.required()
			.desc("WSL distro name, as `wsl -l` lists it (for example Ubuntu)"),
	],
	options: {
		org: string().desc("Organization (id, slug, or name); defaults to active"),
		name: string().desc(
			'Name for the host; defaults to "<distro> (WSL)", since a distro shares the Windows hostname',
		),
		yes: boolean().desc("Install and enable without asking"),
		cliTarball: string().desc(
			"Install the CLI from this Linux tarball (built with packages/cli/scripts/build-dist.ts --target=linux-x64) instead of downloading the published one",
		),
	},
	run: async ({ ctx, args, options, signal }) => {
		const distro = args.distro as string;
		const organization = await resolveOrganizationFromContext(
			ctx.api,
			ctx.config.organizationId,
			options.org,
		);
		const api = createApiClient({
			bearer: ctx.bearer,
			organizationId: organization.id,
		});

		p.intro(`paradev hosts add-wsl ${distro}`);
		const session = await WslSession.open(distro);
		const host = await setUpHost({
			session,
			api,
			organizationId: organization.id,
			name: options.name ?? `${session.distro} (WSL)`,
			yes: options.yes ?? false,
			noService: false,
			cliTarball: options.cliTarball,
			onHost: (command) => `wsl -d ${session.distro} -- ${command}`,
			signal,
		});
		saveWslHost({
			distro: session.distro,
			organizationId: organization.id,
			bin: host.bin,
			env: host.server,
		});
		log.outro(
			`${host.name} is ready. The desktop app keeps the distro running while it is open; pick ${host.name} as the host when you create a workspace.`,
		);
		return {
			data: {
				hostId: host.hostId,
				name: host.name,
				distro: session.distro,
				organizationId: organization.id,
				runsAs: host.runsAs,
				credential: host.credential,
			},
			message: `${host.name} (${host.hostId}) is online`,
		};
	},
});
