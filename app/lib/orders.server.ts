/**
 * Order reconciliation — stamps Personalisation rows with their orderId by
 * querying the Admin API instead of subscribing to `orders/create`.
 *
 * Why not the webhook? Shopify classifies the orders/create payload as
 * "protected customer data" and requires a Partner Dashboard approval toggle
 * before any app can subscribe. To keep the dev loop unblocked we instead
 * pull the latest orders on demand from the admin Personalisations page.
 *
 * What we query:
 *   - Last 100 orders updated in the last 7 days.
 *   - For each line item, look at `customAttributes` (the GraphQL name for
 *     line item properties). Pick out the `_token` we minted in /proxy/submit.
 *   - For every unstamped Personalisation row whose token matches, set
 *     orderId to gid://shopify/Order/<id>.
 *
 * This deliberately reads only order id / line items / customAttributes — no
 * customer PII fields are requested, so the read_orders scope is sufficient
 * and no protected-customer-data toggle is needed.
 *
 * Phase 2: re-enable the webhook in shopify.app.toml once the merchant has
 * the dashboard approval. The DB schema already supports it.
 */

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";

const ORDERS_QUERY = `#graphql
  query myskoolboxRecentOrders($query: String!, $first: Int!) {
    orders(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) {
      nodes {
        id
        lineItems(first: 50) {
          nodes {
            customAttributes { key value }
          }
        }
      }
    }
  }
`;

type OrderNode = {
  id: string;
  lineItems: {
    nodes: Array<{ customAttributes: Array<{ key: string; value: string }> }>;
  };
};

/**
 * Look at the most recent orders in the shop and stamp any matching unstamped
 * Personalisation rows. Returns how many rows were updated.
 */
export async function reconcileRecentOrders(
  admin: AdminApiContext,
  shop: string,
  { lookbackDays = 7, max = 100 }: { lookbackDays?: number; max?: number } = {},
): Promise<{ stamped: number }> {
  // Cheap pre-flight: if there's nothing to stamp, skip the API call.
  const pendingCount = await db.personalisation.count({
    where: { shop, orderId: null },
  });
  if (pendingCount === 0) return { stamped: 0 };

  const since = new Date(Date.now() - lookbackDays * 86_400_000)
    .toISOString()
    .slice(0, 10);

  let stamped = 0;
  try {
    const res = await admin.graphql(ORDERS_QUERY, {
      variables: { query: `updated_at:>=${since}`, first: max },
    });
    const json: any = await res.json();
    const nodes: OrderNode[] = json?.data?.orders?.nodes ?? [];

    for (const order of nodes) {
      for (const item of order.lineItems?.nodes ?? []) {
        const tokenAttr = (item.customAttributes ?? []).find(
          (a) => a && a.key === "_token",
        );
        const token = tokenAttr?.value?.trim();
        if (!token) continue;

        const result = await db.personalisation.updateMany({
          where: { shop, token, orderId: null },
          data: { orderId: order.id },
        });
        stamped += result.count;
      }
    }
  } catch (err) {
    // Reconciliation is best-effort. Log and move on so the page still renders.
    console.error("reconcileRecentOrders failed", err);
  }

  return { stamped };
}
