import {
	CreateImageCommand,
	DeleteSnapshotCommand,
	DeregisterImageCommand,
	DescribeImagesCommand,
	DescribeInstancesCommand,
	EC2Client,
	type Image,
	type Instance,
	ModifyInstanceAttributeCommand,
	RunInstancesCommand,
	StartInstancesCommand,
	StopInstancesCommand,
	type Tag,
	TerminateInstancesCommand,
} from "@aws-sdk/client-ec2";
import { env } from "../../../env";
import {
	BOX_AGENT_PORT,
	type BoxUserData,
	deriveBoxKey,
} from "./box-agent/protocol";
import {
	instanceTypeFor,
	isBurstable,
	parseInstanceTypes,
} from "./instance-types";

export const NAME_TAG = "paradev:box";
export const KIND_TAG = "paradev:kind";
export const GOLDEN_TAG = "paradev:golden";

export interface AwsBoxConfig {
	region: string;
	amiId: string;
	subnetId: string;
	securityGroupId: string;
	controlSecret: string;
	egressProxy: string;
	instanceTypes: Record<number, string>;
	spot: boolean;
	diskGb: number;
}

export function awsConfig(): AwsBoxConfig {
	const missing = (
		[
			"AWS_BOX_REGION",
			"AWS_BOX_AMI_ID",
			"AWS_BOX_SUBNET_ID",
			"AWS_BOX_SECURITY_GROUP_ID",
			"AWS_BOX_CONTROL_SECRET",
			"AWS_BOX_EGRESS_PROXY",
		] as const
	).filter((name) => !env[name]);
	if (missing.length > 0) {
		throw new Error(
			`SANDBOX_PROVIDER=aws needs ${missing.join(", ")} (deploy/selfhost/aws)`,
		);
	}
	return {
		region: env.AWS_BOX_REGION as string,
		amiId: env.AWS_BOX_AMI_ID as string,
		subnetId: env.AWS_BOX_SUBNET_ID as string,
		securityGroupId: env.AWS_BOX_SECURITY_GROUP_ID as string,
		controlSecret: env.AWS_BOX_CONTROL_SECRET as string,
		egressProxy: env.AWS_BOX_EGRESS_PROXY as string,
		instanceTypes: parseInstanceTypes(env.AWS_BOX_INSTANCE_TYPES),
		spot: env.AWS_BOX_SPOT === "true",
		diskGb: env.AWS_BOX_DISK_GB,
	};
}

let client: EC2Client | null = null;

export function ec2(): EC2Client {
	if (!client) {
		const config = awsConfig();
		client = new EC2Client({
			region: config.region,
			...(env.AWS_BOX_ACCESS_KEY_ID && env.AWS_BOX_SECRET_ACCESS_KEY
				? {
						credentials: {
							accessKeyId: env.AWS_BOX_ACCESS_KEY_ID,
							secretAccessKey: env.AWS_BOX_SECRET_ACCESS_KEY,
						},
					}
				: {}),
		});
	}
	return client;
}

export function tagValue(
	tags: Tag[] | undefined,
	key: string,
): string | undefined {
	return tags?.find((tag) => tag.Key === key)?.Value;
}

const GONE_STATES = ["shutting-down", "terminated"];

/** The live instance named `name`; null when there is none. */
export async function findInstance(name: string): Promise<Instance | null> {
	const result = await ec2().send(
		new DescribeInstancesCommand({
			Filters: [
				{ Name: `tag:${NAME_TAG}`, Values: [name] },
				{
					Name: "instance-state-name",
					Values: ["pending", "running", "stopping", "stopped"],
				},
			],
		}),
	);
	const instances = (result.Reservations ?? []).flatMap(
		(reservation) => reservation.Instances ?? [],
	);
	return (
		instances
			.filter((instance) => !GONE_STATES.includes(instance.State?.Name ?? ""))
			.sort(
				(a, b) =>
					(b.LaunchTime?.getTime() ?? 0) - (a.LaunchTime?.getTime() ?? 0),
			)[0] ?? null
	);
}

export async function describeInstance(
	instanceId: string,
): Promise<Instance | null> {
	try {
		const result = await ec2().send(
			new DescribeInstancesCommand({ InstanceIds: [instanceId] }),
		);
		return result.Reservations?.[0]?.Instances?.[0] ?? null;
	} catch (error) {
		if ((error as { name?: string }).name === "InvalidInstanceID.NotFound") {
			return null;
		}
		throw error;
	}
}

/** Every live box instance with these tags. */
export async function listInstances(
	filters: Record<string, string> = {},
): Promise<Instance[]> {
	const found: Instance[] = [];
	let NextToken: string | undefined;
	do {
		const page = await ec2().send(
			new DescribeInstancesCommand({
				Filters: [
					{ Name: "tag-key", Values: [NAME_TAG] },
					...Object.entries(filters).map(([key, value]) => ({
						Name: `tag:${key}`,
						Values: [value],
					})),
					{
						Name: "instance-state-name",
						Values: ["pending", "running", "stopping", "stopped"],
					},
				],
				NextToken,
			}),
		);
		for (const reservation of page.Reservations ?? []) {
			found.push(...(reservation.Instances ?? []));
		}
		NextToken = page.NextToken;
	} while (NextToken);
	return found;
}

export function agentUrl(instance: Instance): string {
	if (!instance.PrivateIpAddress) {
		throw new Error(`${instance.InstanceId} has no private address yet`);
	}
	return `http://${instance.PrivateIpAddress}:${BOX_AGENT_PORT}`;
}

/** The server reaches a box's ports over the VPC peering; boxes publish nothing. */
export function boxPortUrl(instance: Instance, port: number): string {
	if (!instance.PrivateIpAddress) {
		throw new Error(`${instance.InstanceId} has no private address yet`);
	}
	return `http://${instance.PrivateIpAddress}:${port}`;
}

export function boxKey(name: string): string {
	return deriveBoxKey(awsConfig().controlSecret, name);
}

export async function launchInstance(args: {
	name: string;
	imageId: string;
	vcpus: number;
	tags: Record<string, string>;
	idleMs: number;
}): Promise<Instance> {
	const config = awsConfig();
	const instanceType = instanceTypeFor(args.vcpus, config.instanceTypes);
	const userData: BoxUserData = {
		name: args.name,
		key: boxKey(args.name),
		egress: config.egressProxy,
		idleMs: args.idleMs,
	};
	const root = await rootDevice(args.imageId);
	const tags = [
		{ Key: "Name", Value: args.name },
		{ Key: NAME_TAG, Value: args.name },
		...Object.entries(args.tags).map(([Key, Value]) => ({ Key, Value })),
	];
	const result = await ec2().send(
		new RunInstancesCommand({
			ImageId: args.imageId,
			InstanceType: instanceType as never,
			MinCount: 1,
			MaxCount: 1,
			// A box stops itself when idle; a stopped instance costs only its disk.
			InstanceInitiatedShutdownBehavior: "stop",
			NetworkInterfaces: [
				{
					DeviceIndex: 0,
					SubnetId: config.subnetId,
					Groups: [config.securityGroupId],
					// Egress goes direct, so no NAT gateway bills by the hour.
					AssociatePublicIpAddress: true,
				},
			],
			BlockDeviceMappings: [
				{
					DeviceName: root.device,
					Ebs: {
						VolumeSize: Math.max(config.diskGb, root.sizeGb),
						VolumeType: "gp3",
						DeleteOnTermination: true,
					},
				},
			],
			// Standard credits: a busy agent is throttled, not billed for surplus.
			...(isBurstable(instanceType)
				? { CreditSpecification: { CpuCredits: "standard" } }
				: {}),
			...(config.spot
				? {
						InstanceMarketOptions: {
							MarketType: "spot",
							SpotOptions: {
								SpotInstanceType: "persistent",
								InstanceInterruptionBehavior: "stop",
							},
						},
					}
				: {}),
			MetadataOptions: {
				HttpTokens: "required",
				HttpPutResponseHopLimit: 1,
				HttpEndpoint: "enabled",
			},
			UserData: Buffer.from(JSON.stringify(userData)).toString("base64"),
			TagSpecifications: [
				{ ResourceType: "instance", Tags: tags },
				{ ResourceType: "volume", Tags: tags },
			],
		}),
	);
	const instance = result.Instances?.[0];
	if (!instance?.InstanceId) throw new Error(`could not launch ${args.name}`);
	return instance;
}

const rootDevices = new Map<string, { device: string; sizeGb: number }>();

/** An image's root device; a golden's disk may be bigger than the configured size. */
async function rootDevice(
	imageId: string,
): Promise<{ device: string; sizeGb: number }> {
	const cached = rootDevices.get(imageId);
	if (cached) return cached;
	const result = await ec2().send(
		new DescribeImagesCommand({ ImageIds: [imageId] }),
	);
	const image = result.Images?.[0];
	if (!image) throw new Error(`image ${imageId} does not exist`);
	const device = image.RootDeviceName ?? "/dev/xvda";
	const mapping = image.BlockDeviceMappings?.find(
		(entry) => entry.DeviceName === device,
	);
	const root = { device, sizeGb: mapping?.Ebs?.VolumeSize ?? 0 };
	rootDevices.set(imageId, root);
	return root;
}

export async function startInstance(instanceId: string): Promise<void> {
	await ec2().send(new StartInstancesCommand({ InstanceIds: [instanceId] }));
}

export async function stopInstance(instanceId: string): Promise<void> {
	await ec2().send(new StopInstancesCommand({ InstanceIds: [instanceId] }));
}

export async function terminateInstance(instanceId: string): Promise<void> {
	await ec2().send(
		new TerminateInstancesCommand({ InstanceIds: [instanceId] }),
	);
}

/** Only a stopped instance can change type. */
export async function resizeInstance(
	instanceId: string,
	vcpus: number,
): Promise<void> {
	const type = instanceTypeFor(vcpus, awsConfig().instanceTypes);
	await ec2().send(
		new ModifyInstanceAttributeCommand({
			InstanceId: instanceId,
			InstanceType: { Value: type },
		}),
	);
}

export function vcpusOf(instance: Instance): number | undefined {
	const types = awsConfig().instanceTypes;
	const entry = Object.entries(types).find(
		([, type]) => type === instance.InstanceType,
	);
	if (entry) return Number(entry[0]);
	const cores = instance.CpuOptions?.CoreCount;
	const threads = instance.CpuOptions?.ThreadsPerCore ?? 1;
	return cores ? cores * threads : undefined;
}

export async function waitForInstance(
	instanceId: string,
	states: string[],
	timeoutMs: number,
	pollMs = 2_000,
): Promise<Instance> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const instance = await describeInstance(instanceId);
		if (!instance) throw new Error(`${instanceId} no longer exists`);
		if (states.includes(instance.State?.Name ?? "")) return instance;
		await new Promise((resolve) => setTimeout(resolve, pollMs));
	}
	throw new Error(`${instanceId} did not reach ${states.join("/")} in time`);
}

/** The golden's newest image that is ready to launch from. */
export async function goldenImage(golden: string): Promise<Image | null> {
	const images = await goldenImages(golden);
	return images.find((image) => image.State === "available") ?? null;
}

/** Newest first, in every state. */
export async function goldenImages(golden: string): Promise<Image[]> {
	const result = await ec2().send(
		new DescribeImagesCommand({
			Owners: ["self"],
			Filters: [{ Name: `tag:${GOLDEN_TAG}`, Values: [golden] }],
		}),
	);
	return (result.Images ?? []).sort((a, b) =>
		(b.CreationDate ?? "").localeCompare(a.CreationDate ?? ""),
	);
}

export async function imageGoldenFrom(
	instanceId: string,
	golden: string,
	tags: Record<string, string>,
): Promise<string> {
	const allTags = [
		{ Key: "Name", Value: golden },
		{ Key: GOLDEN_TAG, Value: golden },
		...Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
	];
	const result = await ec2().send(
		new CreateImageCommand({
			InstanceId: instanceId,
			Name: `${golden}-${Date.now()}`,
			TagSpecifications: [
				{ ResourceType: "image", Tags: allTags },
				{ ResourceType: "snapshot", Tags: allTags },
			],
		}),
	);
	if (!result.ImageId) throw new Error(`could not image ${instanceId}`);
	return result.ImageId;
}

/** Deregisters the image and deletes its snapshots, which bill until they go. */
export async function deleteImage(image: Image): Promise<void> {
	if (!image.ImageId) return;
	await ec2().send(new DeregisterImageCommand({ ImageId: image.ImageId }));
	for (const mapping of image.BlockDeviceMappings ?? []) {
		const snapshotId = mapping.Ebs?.SnapshotId;
		if (!snapshotId) continue;
		await ec2()
			.send(new DeleteSnapshotCommand({ SnapshotId: snapshotId }))
			.catch((error) =>
				console.warn(
					`[aws-box] could not delete snapshot ${snapshotId}`,
					error,
				),
			);
	}
}
