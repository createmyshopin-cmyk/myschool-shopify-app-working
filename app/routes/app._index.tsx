/**
 * /app — admin home / onboarding dashboard.
 *
 * UX goals:
 *  - Tell the merchant what to do next without making them count.
 *  - Show real numbers (themes enabled, awaiting design, total submissions)
 *    in a four-up KPI grid so they're scannable from across a 27" monitor.
 *  - Surface the most useful destinations as explicit buttons, not "tap-text".
 */

import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { DEFAULT_SHOP_CONFIG, type ThemeRow } from "../lib/defaults.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  // Lazily create a ShopConfig so the home page works on a fresh install.
  let config = await db.shopConfig.findUnique({ where: { shop } });
  if (!config) {
    config = await db.shopConfig.create({
      data: {
        shop,
        ...DEFAULT_SHOP_CONFIG,
        themes: DEFAULT_SHOP_CONFIG.themes as any,
      },
    });
  }

  const themes = (config.themes as unknown as ThemeRow[]) || [];
  const enabledCount = themes.filter((t) => t && t.enabled).length;
  const totalThemes = themes.length;

  const [awaitingCount, totalCount, orderedCount] = await Promise.all([
    db.personalisation.count({ where: { shop, orderId: null } }),
    db.personalisation.count({ where: { shop } }),
    db.personalisation.count({ where: { shop, orderId: { not: null } } }),
  ]);

  return {
    shop,
    enabledCount,
    totalThemes,
    awaitingCount,
    totalCount,
    orderedCount,
  };
};

function KpiCard({
  label,
  value,
  helper,
  tone,
}: {
  label: string;
  value: number | string;
  helper?: string;
  tone?: "info" | "success" | "warning" | "caution";
}) {
  return (
    <s-box
      padding="large"
      borderWidth="base"
      borderRadius="base"
      background="subdued"
    >
      <s-stack direction="block" gap="small">
        <s-text color="subdued">{label}</s-text>
        <span style={{ fontSize: 32, fontWeight: 700, lineHeight: 1.1 }}>
          {value}
        </span>
        {helper ? (
          tone ? (
            <s-badge tone={tone}>{helper}</s-badge>
          ) : (
            <s-text color="subdued">{helper}</s-text>
          )
        ) : null}
      </s-stack>
    </s-box>
  );
}

export default function Index() {
  const { enabledCount, totalThemes, awaitingCount, totalCount, orderedCount } =
    useLoaderData<typeof loader>();

  const themesDone = enabledCount > 0;
  const submissionsExist = totalCount > 0;

  return (
    <s-page heading="Myskool Box">
      <s-button slot="primary-action" href="/app/orders" variant="primary">
        Review submissions
      </s-button>
      <s-button slot="secondary-actions" href="/app/settings">
        Edit themes
      </s-button>

      {!themesDone ? (
        <s-banner tone="warning" heading="Add at least one enabled theme">
          <s-paragraph>
            You currently have {enabledCount} enabled theme
            {enabledCount === 1 ? "" : "s"}. Customers can&apos;t see the
            personaliser without one. Open Settings to add or enable a theme.
          </s-paragraph>
          <s-button slot="primary-action" href="/app/settings">
            Open settings
          </s-button>
        </s-banner>
      ) : null}

      <s-section heading="At a glance">
        <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
          <KpiCard
            label="Themes enabled"
            value={enabledCount}
            helper={`${totalThemes} configured`}
          />
          <KpiCard
            label="Awaiting design"
            value={awaitingCount}
            helper={awaitingCount > 0 ? "Action needed" : "All caught up"}
            tone={awaitingCount > 0 ? "caution" : "success"}
          />
          <KpiCard
            label="Ordered"
            value={orderedCount}
            helper="Paid orders"
            tone="info"
          />
          <KpiCard
            label="Total submissions"
            value={totalCount}
          />
        </s-grid>
      </s-section>

      <s-section heading="Setup checklist">
        <s-stack direction="block" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-badge tone={themesDone ? "success" : "warning"}>
                {themesDone ? "Done" : "To do"}
              </s-badge>
              <s-stack direction="block" gap="small-300">
                <s-text>
                  <strong>1. Configure themes</strong>
                </s-text>
                <s-text color="subdued">
                  Replace the placeholder image URLs with your real artwork.
                  Enabled themes show up in the storefront chip picker.
                </s-text>
              </s-stack>
              <s-button href="/app/settings" variant="tertiary">
                Open settings
              </s-button>
            </s-stack>
          </s-box>

          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-badge tone="info">Manual</s-badge>
              <s-stack direction="block" gap="small-300">
                <s-text>
                  <strong>2. Add the storefront block</strong>
                </s-text>
                <s-text color="subdued">
                  Online Store → Themes → Customize → product template → add
                  section &quot;Photo Personaliser&quot;.
                </s-text>
              </s-stack>
            </s-stack>
          </s-box>

          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-badge tone={awaitingCount > 0 ? "caution" : "info"}>
                {awaitingCount > 0
                  ? `${awaitingCount} awaiting`
                  : submissionsExist
                  ? "All linked"
                  : "Waiting"}
              </s-badge>
              <s-stack direction="block" gap="small-300">
                <s-text>
                  <strong>3. Review submissions</strong>
                </s-text>
                <s-text color="subdued">
                  Each submission has the photo, child name, and chosen themes
                  so your design team can produce artwork.
                </s-text>
              </s-stack>
              <s-button
                href="/app/orders"
                variant={awaitingCount > 0 ? "primary" : "tertiary"}
              >
                Open list
              </s-button>
            </s-stack>
          </s-box>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Resources">
        <s-stack direction="block" gap="small">
          <s-link
            href="https://shopify.dev/docs/apps/online-store/theme-app-extensions"
            target="_blank"
          >
            Theme app extensions
          </s-link>
          <s-link
            href="https://shopify.dev/docs/api/admin-graphql/latest/mutations/fileCreate"
            target="_blank"
          >
            Files API reference
          </s-link>
          <s-link
            href="https://shopify.dev/docs/apps/build/online-store/display-dynamic-data"
            target="_blank"
          >
            App proxy guide
          </s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
