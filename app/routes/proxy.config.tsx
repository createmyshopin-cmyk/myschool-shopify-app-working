/**
 * GET /proxy/config — Shopify-signed App Proxy endpoint.
 *
 * Storefront URL: /apps/customizer/config (Shopify forwards to us)
 *
 * Returns the public-safe portion of a shop's ShopConfig: the *enabled* themes,
 * counters, and copy. Callers are anonymous customers on the storefront, so we
 * must never expose admin-only fields and we trust nothing about the request
 * except that `authenticate.public.appProxy` succeeded.
 */

import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { DEFAULT_SHOP_CONFIG, type ThemeRow, DEFAULT_BUNDLES } from "../lib/defaults.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // Verifies the Shopify HMAC signature and gives us the calling shop.
  let session: { shop?: string } | undefined;
  try {
    const proxy = await authenticate.public.appProxy(request);
    session = proxy.session;
  } catch (authErr) {
    if (authErr instanceof Response) throw authErr;
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const shop = session?.shop;
  if (!shop) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Lazily create a ShopConfig on first hit so the merchant has something to
  // edit in /app/settings.
  let row = await db.shopConfig.findUnique({ where: { shop } });
  if (!row) {
    // Lazily create ShopConfig with pre-populated bundles list!
    row = await db.shopConfig.create({
      data: { 
        shop, 
        ...DEFAULT_SHOP_CONFIG, 
        themes: DEFAULT_SHOP_CONFIG.themes as any,
        bundles: DEFAULT_BUNDLES as any,
      },
    });
  }

  // Backwards compatibility: if bundles is not populated yet, initialize it!
  if (!row.bundles) {
    row = await db.shopConfig.update({
      where: { shop },
      data: { bundles: DEFAULT_BUNDLES as any }
    });
  }

  const url = new URL(request.url);
  const bundleKey = url.searchParams.get("bundle")?.trim() || "";

  let activeBundle: any = null;
  if (bundleKey && row.bundles) {
    const bundles = row.bundles as unknown as any[];
    activeBundle = bundles.find((b) => b && b.key === bundleKey);
  }

  const themes = activeBundle
    ? (activeBundle.themes as ThemeRow[])
    : (row.themes as unknown as ThemeRow[]) || [];

  const body = {
    themes: themes.filter((t) => t && t.enabled),
    maxThemes: activeBundle ? activeBundle.maxThemes : row.maxThemes,
    showHowItWorks: activeBundle ? activeBundle.showHowItWorks : row.showHowItWorks,
    showPhotoTips: activeBundle ? activeBundle.showPhotoTips : row.showPhotoTips,
    requirePhoto: activeBundle ? activeBundle.requirePhoto : row.requirePhoto,
    buttonLabel: activeBundle ? activeBundle.buttonLabel : row.buttonLabel,
    nameLabel: activeBundle ? activeBundle.nameLabel : row.nameLabel,
    bundleKey: activeBundle ? activeBundle.key : "name-slip",
    // aiEnabled is true only when BOTH the global toggle AND the bundle toggle are on,
    // AND a KIE API key is configured. This matches the shouldRunAI check in proxy.submit.
    aiEnabled: !!(row.aiEnabled && (activeBundle ? activeBundle.aiEnabled : false) && row.kieApiKey),
    aiModel: activeBundle ? activeBundle.aiModel : "gpt-image-2-image-to-image",
  };

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
};
