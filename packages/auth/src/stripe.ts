import Stripe from "stripe";
import { billingDisabled } from "./autumn";
import { env } from "./env";

// With billing off nothing calls Stripe, but the SDK refuses to start keyless.
export const stripeClient = new Stripe(
	env.STRIPE_SECRET_KEY || (billingDisabled ? "sk_billing_disabled" : ""),
);

export async function syncCustomerName(customerId: string, name: string) {
	const [customer, taxIds] = await Promise.all([
		stripeClient.customers.retrieve(customerId),
		stripeClient.customers.listTaxIds(customerId, { limit: 1 }),
	]);
	if (customer.deleted || customer.business_name || taxIds.data.length > 0) {
		return;
	}

	await stripeClient.customers.update(customerId, { name });
}
