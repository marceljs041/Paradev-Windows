// One-time AWS setup for cloud workspace boxes, with your own admin
// credentials (the AWS CLI's, or AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY):
//
//   bun deploy/selfhost/aws/setup.ts --region us-east-1 --server-private-ip 172.26.1.23
//
// Finds the default VPC (the only one Lightsail peers with) and a subnet in
// it, creates the `paradev-boxes` security group that lets only the
// Lightsail server in, and prints the AWS_BOX_* lines for deploy/selfhost/.env
// (`--write` appends them). The access key the API uses is yours to create:
// see deploy/selfhost/aws/iam-policy.json.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
	AuthorizeSecurityGroupIngressCommand,
	CreateSecurityGroupCommand,
	DescribeSecurityGroupsCommand,
	DescribeSubnetsCommand,
	DescribeVpcsCommand,
	EC2Client,
} from "@aws-sdk/client-ec2";

const GROUP_NAME = "paradev-boxes";
/** Lightsail's own VPC in every region. */
const LIGHTSAIL_CIDR = "172.26.0.0/16";

const { values: args } = parseArgs({
	options: {
		region: { type: "string" },
		"server-private-ip": { type: "string" },
		"lightsail-cidr": { type: "string", default: LIGHTSAIL_CIDR },
		env: {
			type: "string",
			default: join(
				import.meta.dir,
				"..",
				"..",
				"..",
				"..",
				"..",
				"..",
				"..",
				"deploy",
				"selfhost",
				".env",
			),
		},
		write: { type: "boolean", default: false },
	},
});

if (!args.region || !args["server-private-ip"]) {
	console.error(
		"Usage: bun deploy/selfhost/aws/setup.ts --region <region> --server-private-ip <Lightsail private IP> [--write]",
	);
	process.exit(1);
}

const ec2 = new EC2Client({ region: args.region });

const vpcs = await ec2.send(
	new DescribeVpcsCommand({
		Filters: [{ Name: "is-default", Values: ["true"] }],
	}),
);
const vpc = vpcs.Vpcs?.[0];
if (!vpc?.VpcId) {
	console.error(
		`No default VPC in ${args.region}. Lightsail peers only with it: aws ec2 create-default-vpc --region ${args.region}`,
	);
	process.exit(1);
}

const subnets = await ec2.send(
	new DescribeSubnetsCommand({
		Filters: [
			{ Name: "vpc-id", Values: [vpc.VpcId] },
			{ Name: "default-for-az", Values: ["true"] },
		],
	}),
);
const subnet = (subnets.Subnets ?? []).sort((a, b) =>
	(a.AvailabilityZone ?? "").localeCompare(b.AvailabilityZone ?? ""),
)[0];
if (!subnet?.SubnetId) {
	console.error(`No default subnet in ${vpc.VpcId}`);
	process.exit(1);
}

const existing = await ec2.send(
	new DescribeSecurityGroupsCommand({
		Filters: [
			{ Name: "group-name", Values: [GROUP_NAME] },
			{ Name: "vpc-id", Values: [vpc.VpcId] },
		],
	}),
);
let groupId = existing.SecurityGroups?.[0]?.GroupId;
if (!groupId) {
	const created = await ec2.send(
		new CreateSecurityGroupCommand({
			GroupName: GROUP_NAME,
			Description: "Paradev cloud workspace boxes: only the server gets in",
			VpcId: vpc.VpcId,
		}),
	);
	groupId = created.GroupId;
	console.log(`Created security group ${groupId}`);
}
try {
	// The agent (4870), host-service (4879) and whatever else a box serves,
	// for the server only. Outbound stays open: boxes reach the internet direct.
	await ec2.send(
		new AuthorizeSecurityGroupIngressCommand({
			GroupId: groupId,
			IpPermissions: [
				{
					IpProtocol: "tcp",
					FromPort: 0,
					ToPort: 65535,
					IpRanges: [
						{
							CidrIp: args["lightsail-cidr"],
							Description: "Lightsail server over VPC peering",
						},
					],
				},
			],
		}),
	);
} catch (error) {
	if ((error as { name?: string }).name !== "InvalidPermission.Duplicate") {
		throw error;
	}
}

const lines = [
	"SANDBOX_PROVIDER=aws",
	`AWS_BOX_REGION=${args.region}`,
	`AWS_BOX_SUBNET_ID=${subnet.SubnetId}`,
	`AWS_BOX_SECURITY_GROUP_ID=${groupId}`,
	`AWS_BOX_EGRESS_PROXY=${args["server-private-ip"]}:8443`,
];

console.log(`
Default VPC ${vpc.VpcId} (${vpc.CidrBlock}), subnet ${subnet.SubnetId} (${subnet.AvailabilityZone}).

In Lightsail:
  - Account > Advanced > VPC peering: enable it for ${args.region}.
  - Your instance > Networking > IPv4 firewall: allow TCP 8443 from ${vpc.CidrBlock} only.

For deploy/selfhost/.env:
${lines.join("\n")}
AWS_BOX_ACCESS_KEY_ID=<access key of the IAM user with deploy/selfhost/aws/iam-policy.json>
AWS_BOX_SECRET_ACCESS_KEY=<its secret>
AWS_BOX_AMI_ID=<printed by deploy/selfhost/aws/build-box-ami.ts>
`);

if (args.write) {
	const current = readFileSync(args.env, "utf8");
	const missing = lines.filter(
		(line) => !new RegExp(`^${line.split("=")[0]}=`, "m").test(current),
	);
	appendFileSync(args.env, `\n# AWS boxes (setup.ts)\n${missing.join("\n")}\n`);
	console.log(`Appended ${missing.length} lines to ${args.env}`);
}
