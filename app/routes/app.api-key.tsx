/**
 * /app/api-key — API Key settings page.
 *
 * Manages the global Kie.ai API key and the AI Cartoonization toggle.
 * Extracted from the main Settings page so merchants can find it quickly.
 */

import { useEffect, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { data, Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { DEFAULT_SHOP_CONFIG } from "../lib/defaults.server";

type ActionData = { ok: true } | { ok: false; error: string };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const config = await db.shopConfig.findUnique({ where: { shop } });
  return {
    kieApiKey: config?.kieApiKey || "",
    aiEnabled: config?.aiEnabled || false,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const form = await request.formData();
  const kieApiKey = String(form.get("kieApiKey") || "").trim();
  const aiEnabled = form.get("aiEnabled") === "true";

  await db.shopConfig.upsert({
    where: { shop },
    update: { kieApiKey, aiEnabled },
    create: {
      shop,
      kieApiKey,
      aiEnabled,
      // Provide required defaults for other fields
      themes: DEFAULT_SHOP_CONFIG.themes as any,
      maxThemes: DEFAULT_SHOP_CONFIG.maxThemes,
      showHowItWorks: DEFAULT_SHOP_CONFIG.showHowItWorks,
      showPhotoTips: DEFAULT_SHOP_CONFIG.showPhotoTips,
      requirePhoto: DEFAULT_SHOP_CONFIG.requirePhoto,
      buttonLabel: DEFAULT_SHOP_CONFIG.buttonLabel,
      nameLabel: DEFAULT_SHOP_CONFIG.nameLabel,
    },
  });

  return data<ActionData>({ ok: true });
};

function jsonResponse(body: ActionData, status = 200) {
  return data(body, { status });
}

export default function ApiKeyPage() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>() as ActionData | undefined;
  const navigation = useNavigation();
  const isSaving = navigation.state === "submitting";
  const shopify = useAppBridge();

  const [aiEnabled, setAiEnabled] = useState<boolean>(loaderData.aiEnabled);
  const [kieApiKey, setKieApiKey] = useState<string>(loaderData.kieApiKey);

  useEffect(() => {
    if (actionData?.ok) {
      shopify.toast.show("API Key settings saved");
    } else if (actionData && !actionData.ok) {
      shopify.toast.show((actionData as any).error || "Save failed", { isError: true });
    }
  }, [actionData, shopify]);

  return (
    <s-page heading="API Key">
      <Form method="post">
        <input type="hidden" name="aiEnabled" value={String(aiEnabled)} />

        <s-section heading="🤖 AI Cartoonization Integration (Kie.ai)">
          <s-paragraph>
            Enable advanced image-to-image cartoon processing to automatically transform
            children's portrait photos uploaded by customers into stunning cartoon character
            stickers and illustration art! Get your API keys at{" "}
            <s-link href="https://kie.ai" target="_blank">Kie.ai</s-link>.
          </s-paragraph>

          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <s-switch
              label="Enable AI Cartoonization Globally"
              details="Toggles KIE AI processing on/off globally across all active categories."
              checked={aiEnabled}
              onChange={(e: any) => setAiEnabled(e.currentTarget.checked)}
            />
            {aiEnabled ? (
              <s-text-field
                label="Kie.ai API Key (Bearer Token)"
                name="kieApiKey"
                value={kieApiKey}
                onChange={(e: any) => setKieApiKey(e.currentTarget.value)}
                placeholder="Bearer task_xxxxxxxxx..."
              />
            ) : null}
          </s-grid>
        </s-section>

        <s-section>
          <s-stack direction="inline" gap="base" alignItems="center">
            <s-button
              type="submit"
              variant="primary"
              {...(isSaving ? { loading: true } : {})}
            >
              Save
            </s-button>
            <s-text color="subdued">
              Saves your Kie.ai API key and global AI toggle.
            </s-text>
          </s-stack>
        </s-section>
      </Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
