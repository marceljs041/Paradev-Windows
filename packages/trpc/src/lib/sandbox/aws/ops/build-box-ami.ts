// Builds the box AMI every cloud workspace launches from, with your own
// admin AWS credentials and the R2 keys in deploy/selfhost/.env:
//
//   bun run --cwd packages/sandbox image --local      # superset-sandbox:local
//   bun deploy/selfhost/aws/build-box-ami.ts [--image superset-sandbox:local]
//
// Saves the sandbox image, uploads it and the box agent to your private R2
// bucket, and launches one Amazon Linux builder that installs Docker, loads
// the image, installs the agent and stops itself. The AMI is taken from the
// stopped builder, which is then terminated and the uploads deleted, so
// nothing keeps billing but the AMI's snapshot. Prints AWS_BOX_AMI_ID.
import { spawn } from "node:child_process";
import { createWriteStream, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { createGzip } from "node:zlib";
import {
	CreateImageCommand,
	DescribeImagesCommand,
	DescribeInstancesCommand,
	EC2Client,
	GetConsoleOutputCommand,
	RunInstancesCommand,
	TerminateInstancesCommand,
} from "@aws-sdk/client-ec2";
import { S3Client } from "bun";

const ROOT = join(import.meta.dir, "..", "..", "..", "..", "..", "..", "..");
const AGENT_SOURCE = join(import.meta.dir, "..", "box-agent", "agent.ts");

const { values: args } = parseArgs({
	options: {
		image: { type: "string", default: "superset-sandbox:local" },
		env: { type: "string", default: join(ROOT, "deploy", "selfhost", ".env") },
		"disk-gb": { type: "string", default: "30" },
		"keep-builder": { type: "boolean", default: false },
	},
});

function readEnv(path: string): Record<string, string> {
	const values: Record<string, string> = {};
	for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
		const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
		if (match?.[1])
			values[match[1]] = (match[2] ?? "").replace(/^"(.*)"$/, "$1");
	}
	return values;
}

const env = readEnv(args.env);
const need = (name: string): string => {
	const value = env[name];
	if (!value) {
		console.error(`${name} is missing from ${args.env}; run setup.ts first`);
		process.exit(1);
	}
	return value;
};
const region = need("AWS_BOX_REGION");
const subnetId = need("AWS_BOX_SUBNET_ID");
const securityGroupId = need("AWS_BOX_SECURITY_GROUP_ID");
const bucket = new S3Client({
	accessKeyId: need("R2_ACCESS_KEY_ID"),
	secretAccessKey: need("R2_SECRET_ACCESS_KEY"),
	endpoint: need("R2_ENDPOINT"),
	bucket: need("R2_PRIVATE_BUCKET"),
});
const ec2 = new EC2Client({ region });

async function run(cmd: string, cmdArgs: string[]): Promise<void> {
	const child = spawn(cmd, cmdArgs, { stdio: "inherit" });
	const code = await new Promise<number>((resolve) =>
		child.on("close", (exit) => resolve(exit ?? 1)),
	);
	if (code !== 0) throw new Error(`${cmd} ${cmdArgs[0]} exited ${code}`);
}

const work = mkdtempSync(join(tmpdir(), "box-ami-"));
const stamp = Date.now();
const imageKey = `box-ami/${stamp}/image.tar.gz`;
const agentKey = `box-ami/${stamp}/box-agent.mjs`;

/** The bundle the image installed; boxes boot it without downloading anything. */
function imageBundleSha(image: string): string {
	const listed = Bun.spawnSync([
		"docker",
		"run",
		"--rm",
		"--entrypoint",
		"ls",
		image,
		"/opt/superset/bundle",
	]);
	const sha = new TextDecoder()
		.decode(listed.stdout)
		.split(/\s+/)
		.find((name) => /^[0-9a-f]{64}$/.test(name));
	if (!sha)
		throw new Error(`${image} has no bundle under /opt/superset/bundle`);
	return sha;
}

try {
	const bundleSha = imageBundleSha(args.image);
	console.log(`Image bundle ${bundleSha}`);
	console.log("Bundling the box agent");
	const agentPath = join(work, "box-agent.mjs");
	await run("bun", [
		"build",
		AGENT_SOURCE,
		"--target=node",
		"--format=esm",
		`--outfile=${agentPath}`,
	]);

	console.log(`Saving ${args.image} (several GB; this takes a while)`);
	const imagePath = join(work, "image.tar.gz");
	const save = spawn("docker", ["save", args.image], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	await pipeline(
		save.stdout,
		createGzip({ level: 1 }),
		createWriteStream(imagePath),
	);

	console.log("Uploading to R2");
	await bucket.file(agentKey).write(Bun.file(agentPath));
	await bucket.file(imageKey).write(Bun.file(imagePath));
	const imageUrl = bucket.file(imageKey).presign({ expiresIn: 3 * 60 * 60 });
	const agentUrl = bucket.file(agentKey).presign({ expiresIn: 3 * 60 * 60 });

	const userData = `#!/bin/bash
set -euo pipefail
trap 'echo "PARADEV-AMI-FAILED at line $LINENO" > /dev/console' ERR
dnf install -y docker nodejs iptables-nft
systemctl enable --now docker
curl -fsSL '${imageUrl}' | gunzip | docker load
docker tag '${args.image}' paradev-box-image:latest
mkdir -p /opt/paradev-box /var/lib/paradev-box
curl -fsSL '${agentUrl}' -o /opt/paradev-box/box-agent.mjs
id paradev-egress >/dev/null 2>&1 || useradd --system --no-create-home --shell /sbin/nologin paradev-egress
cat > /etc/systemd/system/paradev-box-agent.service <<'UNIT'
[Unit]
Description=Paradev box agent
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target
[Service]
ExecStart=/usr/bin/node /opt/paradev-box/box-agent.mjs control
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/paradev-box-splitter.service <<'UNIT'
[Unit]
Description=Paradev box egress splitter
After=network-online.target
Wants=network-online.target
[Service]
User=paradev-egress
ExecStart=/usr/bin/node /opt/paradev-box/box-agent.mjs splitter
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
UNIT
systemctl enable paradev-box-agent paradev-box-splitter
dnf clean all
cloud-init clean --logs
echo PARADEV-AMI-READY > /dev/console
shutdown -h now
`;

	const bases = await ec2.send(
		new DescribeImagesCommand({
			Owners: ["amazon"],
			Filters: [
				{ Name: "name", Values: ["al2023-ami-2023.*-kernel-*-x86_64"] },
				{ Name: "state", Values: ["available"] },
			],
		}),
	);
	const base = (bases.Images ?? []).sort((a, b) =>
		(b.CreationDate ?? "").localeCompare(a.CreationDate ?? ""),
	)[0];
	if (!base?.ImageId) throw new Error("no Amazon Linux 2023 image found");
	console.log(`Launching the builder from ${base.ImageId} (${base.Name})`);

	const launched = await ec2.send(
		new RunInstancesCommand({
			ImageId: base.ImageId,
			InstanceType: "t3a.large",
			MinCount: 1,
			MaxCount: 1,
			InstanceInitiatedShutdownBehavior: "stop",
			NetworkInterfaces: [
				{
					DeviceIndex: 0,
					SubnetId: subnetId,
					Groups: [securityGroupId],
					AssociatePublicIpAddress: true,
				},
			],
			BlockDeviceMappings: [
				{
					DeviceName: base.RootDeviceName ?? "/dev/xvda",
					Ebs: {
						VolumeSize: Number(args["disk-gb"]),
						VolumeType: "gp3",
						DeleteOnTermination: true,
					},
				},
			],
			MetadataOptions: { HttpTokens: "required", HttpPutResponseHopLimit: 1 },
			UserData: Buffer.from(userData).toString("base64"),
			TagSpecifications: [
				{
					ResourceType: "instance",
					Tags: [{ Key: "Name", Value: "paradev-box-ami-builder" }],
				},
			],
		}),
	);
	const builderId = launched.Instances?.[0]?.InstanceId;
	if (!builderId) throw new Error("the builder did not launch");

	try {
		const deadline = Date.now() + 60 * 60_000;
		for (;;) {
			if (Date.now() > deadline)
				throw new Error("the builder took over an hour");
			await Bun.sleep(20_000);
			const described = await ec2.send(
				new DescribeInstancesCommand({ InstanceIds: [builderId] }),
			);
			const state = described.Reservations?.[0]?.Instances?.[0]?.State?.Name;
			const console_ = await ec2
				.send(
					new GetConsoleOutputCommand({ InstanceId: builderId, Latest: true }),
				)
				.then((out) => Buffer.from(out.Output ?? "", "base64").toString())
				.catch(() => "");
			if (console_.includes("PARADEV-AMI-FAILED")) {
				throw new Error(
					`the builder failed:\n${console_.split("\n").slice(-40).join("\n")}`,
				);
			}
			process.stdout.write(`  builder ${state}\n`);
			if (state === "stopped") break;
		}

		const created = await ec2.send(
			new CreateImageCommand({
				InstanceId: builderId,
				Name: `paradev-box-${stamp}`,
				Description: "Paradev cloud workspace box",
				TagSpecifications: [
					{
						ResourceType: "image",
						Tags: [{ Key: "Name", Value: `paradev-box-${stamp}` }],
					},
				],
			}),
		);
		const amiId = created.ImageId;
		if (!amiId) throw new Error("CreateImage returned no id");
		console.log(`Imaging ${builderId} as ${amiId}`);
		for (;;) {
			await Bun.sleep(15_000);
			const image = (
				await ec2.send(new DescribeImagesCommand({ ImageIds: [amiId] }))
			).Images?.[0];
			if (image?.State === "available") break;
			if (image?.State === "failed") throw new Error(`${amiId} failed`);
			process.stdout.write(`  image ${image?.State}\n`);
		}
		console.log(
			[
				"",
				`AWS_BOX_AMI_ID=${amiId}`,
				"",
				"Set it in deploy/selfhost/.env, restart the api, and record the image's",
				"bundle once (environments pin the newest recorded bundle):",
				`  docker compose run --rm api bun run --cwd packages/sandbox record-bundle ${bundleSha}`,
			].join("\n"),
		);
	} finally {
		if (!args["keep-builder"]) {
			await ec2.send(
				new TerminateInstancesCommand({ InstanceIds: [builderId] }),
			);
		}
	}
} finally {
	await bucket
		.file(imageKey)
		.delete()
		.catch(() => {});
	await bucket
		.file(agentKey)
		.delete()
		.catch(() => {});
	rmSync(work, { recursive: true, force: true });
}
