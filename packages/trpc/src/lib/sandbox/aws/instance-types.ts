/**
 * The cheapest x86 instance with the box's vCPUs and about 2 GB per vCPU
 * (MEMORY_MB_PER_VCPU). Burstable t3a run in standard credit mode, so an agent
 * that spins a CPU is throttled rather than billed for surplus credits; the
 * bigger sizes are compute-optimized c6a. The sandbox image is amd64-only.
 */
export const DEFAULT_INSTANCE_TYPES: Record<number, string> = {
	1: "t3a.small",
	2: "t3a.medium",
	4: "c6a.xlarge",
	8: "c6a.2xlarge",
	16: "c6a.4xlarge",
	32: "c6a.8xlarge",
};

export function parseInstanceTypes(
	json: string | undefined,
): Record<number, string> {
	if (!json) return DEFAULT_INSTANCE_TYPES;
	const parsed = JSON.parse(json) as Record<string, string>;
	const types: Record<number, string> = { ...DEFAULT_INSTANCE_TYPES };
	for (const [vcpus, type] of Object.entries(parsed)) {
		types[Number(vcpus)] = type;
	}
	return types;
}

/** The type for `vcpus`, or the smallest one with at least that many. */
export function instanceTypeFor(
	vcpus: number,
	types: Record<number, string> = DEFAULT_INSTANCE_TYPES,
): string {
	const sizes = Object.keys(types)
		.map(Number)
		.sort((a, b) => a - b);
	const size = sizes.find((candidate) => candidate >= vcpus) ?? sizes.at(-1);
	const type = size === undefined ? undefined : types[size];
	if (!type) throw new Error(`no instance type configured for ${vcpus} vCPUs`);
	return type;
}

export function isBurstable(instanceType: string): boolean {
	return /^t\d/.test(instanceType);
}
