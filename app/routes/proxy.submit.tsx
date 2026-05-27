/**
 * POST /proxy/submit — Shopify-signed App Proxy endpoint.
 *
 * Storefront URL: /apps/customizer/submit
 *
 * Receives a multipart form from the storefront widget:
 *   - photo (file)
 *   - productId, variantId, themeKey, name, school, standard, rollNo (text)
 *
 * Steps:
 *   1. validate (name + image type + size)
 *   2. upload the photo via Shopify Files (uploadCustomerPhoto)
 *   3. upsert a ShopConfig row (defaults if missing)
 *   4. create a Personalisation row with a fresh `token`
 *   5. if AI is enabled: create an AiJob row, fire-and-forget the KIE.ai
 *      pipeline, and return { token, photoUrl, aiPending: true } immediately
 *      so the widget can start polling /proxy/ai-status without blocking.
 *   6. return { token, photoUrl, aiPending: false } when AI is disabled.
 */

import type { ActionFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import db from "../db.server";
import { DEFAULT_SHOP_CONFIG } from "../lib/defaults.server";
import { uploadCustomerPhoto } from "../lib/shopifyFiles.server";
import sharp from "sharp";

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

// KIE.ai upload base — separate host from the API host.
const KIE_UPLOAD_ENDPOINTS = [
  "https://kieai.redpandaai.co/api/file-stream-upload",
  "https://kieai.redpandaai.co/api/file-base64-upload",
];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Upload a reference image to KIE.ai's file host.
 * Returns { fileId, fileUrl } from data.fileId / data.fileUrl.
 */
async function uploadToKie(
  buffer: Buffer,
  filename: string,
  apiKey: string,
): Promise<{ fileId: string; fileUrl: string }> {
  let lastErr: unknown = null;

  for (const endpoint of KIE_UPLOAD_ENDPOINTS) {
    try {
      console.log(`[myskoolbox-ai] Uploading reference image to: ${endpoint}`);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(buffer)], { type: "image/jpeg" }), filename);
      form.append("uploadPath", "images/user-uploads");

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });

      if (!res.ok) {
        console.warn(`[myskoolbox-ai] KIE upload to ${endpoint} failed HTTP ${res.status}`);
        continue;
      }

      const data: any = await res.json();
      if (!data?.success) {
        console.warn(`[myskoolbox-ai] KIE upload to ${endpoint} returned success:false`);
        continue;
      }

      const fileId: string | undefined = data?.data?.fileId;
      const fileUrl: string | undefined = data?.data?.fileUrl;
      if (!fileId || !fileUrl) {
        console.warn(`[myskoolbox-ai] KIE upload missing fileId/fileUrl in response`);
        continue;
      }

      console.log(`[myskoolbox-ai] KIE upload success — fileId: ${fileId}`);
      return { fileId, fileUrl };
    } catch (err) {
      console.warn(`[myskoolbox-ai] KIE upload to ${endpoint} network error:`, err);
      lastErr = err;
    }
  }

  throw lastErr || new Error("Failed to upload file to KIE.ai.");
}

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
  // Verify the App Proxy signature.
  // NOTE: authenticate.public.appProxy can throw a Response (redirect/error)
  // when the HMAC is invalid. We catch it below so we always return JSON.
  let proxy: Awaited<ReturnType<typeof authenticate.public.appProxy>>;
  try {
    proxy = await authenticate.public.appProxy(request);
  } catch (authErr) {
    // If Shopify threw a Response (e.g. redirect), re-throw it so React Router
    // handles it correctly. Otherwise return a JSON 401.
    if (authErr instanceof Response) throw authErr;
    console.error("proxy.submit auth failed", authErr);
    return json({ error: "unauthorized" }, 401);
  }

  const shop = proxy.session?.shop;
  if (!shop) return json({ error: "unauthorized" }, 401);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_request" }, 400);
  }

  const productId = String(form.get("productId") || "").trim();
  const variantId = String(form.get("variantId") || "").trim();
  const themeKey = String(form.get("themeKey") || "").trim();
  const bundleKey = String(form.get("bundleKey") || "name-slip").trim();
  const name = String(form.get("name") || "").trim();
  const school = String(form.get("school") || "").trim();
  const standard = String(form.get("standard") || "").trim();
  const rollNo = String(form.get("rollNo") || "").trim();
  const photo = form.get("photo");

  // ---- validation ----
  if (!productId || !variantId || !themeKey) {
    return json({ error: "missing_field" }, 400);
  }
  if (!name) {
    return json({ error: "name_required" }, 400);
  }
  if (name.length > 60) {
    return json({ error: "name_required" }, 400);
  }

  let fileId = "";
  let url = "";
  let localCompressedBuffer: Buffer | null = null;

  try {
    // ---- upload photo via Shopify Files (only if photo is provided) ----
    const hasPhoto = photo instanceof File && photo.size > 0;

    if (hasPhoto) {
      if (!ALLOWED_MIMES.has(photo.type)) {
        return json({ error: "invalid_image_type" }, 400);
      }
      if (photo.size > MAX_BYTES) {
        return json({ error: "image_too_large" }, 413);
      }

      const { admin } = await unauthenticated.admin(shop);

      const arrayBuf = await photo.arrayBuffer();
      const rawBuffer = Buffer.from(arrayBuf);

      // Server-side high-quality print compression (max 2400px, 90% JPEG).
      const compressedBuffer = await sharp(rawBuffer)
        .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 90, progressive: true, mozjpeg: true })
        .toBuffer();

      localCompressedBuffer = compressedBuffer;

      const uploaded = await uploadCustomerPhoto(admin, {
        buffer: compressedBuffer,
        filename: "personalized_photo.jpg",
        mimeType: "image/jpeg",
      });
      fileId = uploaded.fileId;
      url = uploaded.url;
    }

    // ---- read shop / bundle config ----
    const existingConfig = await db.shopConfig.findUnique({ where: { shop } });
    const bundles = (existingConfig?.bundles as unknown as any[]) || [];
    const activeBundle = bundles.find((b) => b && b.key === bundleKey);

    const globalAiEnabled = existingConfig?.aiEnabled || false;
    const categoryAiEnabled = activeBundle?.aiEnabled || false;
    const kieApiKey = existingConfig?.kieApiKey || "";
    const aiModel = activeBundle?.aiModel || "gpt-image-2-image-to-image";

    const themesList = Array.isArray(activeBundle?.themes) ? activeBundle.themes : [];
    const activeTheme = themesList.find((t: any) => t && t.key === themeKey);
    const themeImageUrl = activeTheme?.imageUrl || "";
    const themeLabel = activeTheme?.label || "";

    // Theme-level prompt takes priority over category-level prompt.
    // This allows each theme to have its own tailored AI cartoonization style.
    const systemPrompt = (activeTheme?.aiPrompt || "").trim() || (activeBundle?.aiSystemPrompt || "").trim();

    console.log("[myskoolbox-ai] submit config check:", {
      shop,
      bundleKey,
      themeKey,
      globalAiEnabled,
      categoryAiEnabled,
      hasKieKey: !!kieApiKey,
      hasSystemPrompt: !!systemPrompt,
      hasPhoto,
      aiModel,
      bundleFound: !!activeBundle,
      themeFound: !!activeTheme,
    });

    // ---- Parse the system prompt (plain text or JSON with {{parameter}} placeholders) ----
    //
    // JSON format (recommended):
    //   {
    //     "prompt": "...text with {{name}}, {{school}}, {{standard}}, {{rollNo}}, {{themeLabel}}, {{themeImageUrl}}...",
    //     "aspect_ratio": "16:9",
    //     "resolution": "1024x576"
    //   }
    //
    // Plain text format (legacy): treated as the prompt string directly.
    //
    // Supported parameters (all optional — missing values are replaced with ""):
    //   {{name}}          — child's name
    //   {{school}}        — school name
    //   {{standard}}      — class / standard
    //   {{rollNo}}        — roll number
    //   {{themeLabel}}    — selected theme display name (e.g. "Animal")
    //   {{themeImageUrl}} — selected theme artwork URL

    let parsedJsonPrompt: Record<string, any> | null = null;
    const trimmedPrompt = systemPrompt.trim();
    if (trimmedPrompt.startsWith("{") || trimmedPrompt.startsWith("[")) {
      try {
        parsedJsonPrompt = JSON.parse(trimmedPrompt);
      } catch {
        /* treat as plain text */
      }
    }

    // Parameter map — values used to substitute {{placeholders}} in the prompt.
    const paramMap: Record<string, string> = {
      name:          name,
      school:        school,
      standard:      standard,
      rollNo:        rollNo,
      themeLabel:    themeLabel,
      themeImageUrl: themeImageUrl,
    };

    /**
     * Replace all {{key}} placeholders in a string with their values.
     * Unknown placeholders are left as-is so merchants can debug typos.
     * Empty values produce an empty string (no placeholder text leaks into the prompt).
     */
    function substitutePlaceholders(text: string): string {
      return text.replace(/\{\{(\w+)\}\}/g, (match, key) => {
        return key in paramMap ? paramMap[key] : match;
      });
    }

    // Extract the base prompt string and substitute parameters.
    const rawPromptText = parsedJsonPrompt
      ? (parsedJsonPrompt.prompt || parsedJsonPrompt.text || systemPrompt)
      : systemPrompt;

    const enhancedPrompt = substitutePlaceholders(rawPromptText);

    const isTextToImage = aiModel === "gpt-image-2-text-to-image";
    // AI runs when: the bundle has AI enabled, a KIE API key is set, a prompt
    // exists, and either a photo was uploaded (image-to-image) or the model
    // is text-to-image. The global aiEnabled toggle is an additional gate —
    // both the global switch AND the per-bundle switch must be on.
    const shouldRunAI =
      globalAiEnabled &&
      categoryAiEnabled &&
      kieApiKey &&
      systemPrompt &&
      (hasPhoto || isTextToImage);

    console.log("[myskoolbox-ai] shouldRunAI:", shouldRunAI, {
      globalAiEnabled,
      categoryAiEnabled,
      hasKieKey: !!kieApiKey,
      hasSystemPrompt: !!systemPrompt,
      hasPhoto,
      isTextToImage,
    });

    // ---- ensure ShopConfig row exists, then create Personalisation ----
    const config = await db.shopConfig.upsert({
      where: { shop },
      update: {},
      create: {
        shop,
        ...DEFAULT_SHOP_CONFIG,
        themes: DEFAULT_SHOP_CONFIG.themes as any,
      },
    });

    const personalisation = await db.personalisation.create({
      data: {
        shop,
        shopConfigId: config.id,
        productId,
        variantId,
        themeKey,
        bundleKey,
        childName: name,
        school: school || null,
        standard: standard || null,
        rollNo: rollNo || null,
        photoUrl: url,
        photoFileId: fileId,
      },
    });

    // ---- async AI pipeline (fire-and-forget) ----
    if (shouldRunAI) {
      console.log(
        `[myskoolbox-ai] Scheduling async AI generation — model: ${aiModel}, bundle: ${bundleKey}, theme: ${themeKey}`,
      );

      // Create the AiJob row synchronously so the polling endpoint can find it
      // immediately after the widget receives this response.
      const aiJob = await db.aiJob.create({
        data: { personalisationId: personalisation.id, status: "pending" },
      });

      // Fire-and-forget: intentionally NOT awaited so the HTTP response is
      // sent before any KIE.ai network calls are made.
      (async () => {
        try {
          // 1. Upload reference image to KIE.ai.
          let kieFileUrl = url; // fallback to Shopify CDN URL
          if (!isTextToImage && localCompressedBuffer) {
            try {
              const kieUpload = await uploadToKie(
                localCompressedBuffer,
                "personalized_photo.jpg",
                kieApiKey,
              );
              kieFileUrl = kieUpload.fileUrl;
            } catch (uploadErr) {
              console.warn("[myskoolbox-ai] KIE upload failed, falling back to Shopify CDN URL.", uploadErr);
            }
          }

          // 2. Build the input payload per model contract.
          // Use aspect_ratio from the JSON prompt if provided.
          // NOTE: gpt-image-2-image-to-image does NOT accept a resolution field —
          // only aspect_ratio. Including resolution causes a 500 from KIE.
          // gpt-image-2-text-to-image uses resolution (1K/2K/4K) instead.
          const aspectRatio: string = parsedJsonPrompt?.aspect_ratio || "1:1";

          const inputPayload = isTextToImage
            ? {
                prompt: enhancedPrompt,
                aspect_ratio: aspectRatio,
                resolution: parsedJsonPrompt?.resolution || "1K",
              }
            : {
                prompt: enhancedPrompt,
                input_urls: [kieFileUrl],
                aspect_ratio: aspectRatio,
                // resolution intentionally omitted — not supported by image-to-image model
              };

          // 3. Submit createTask to KIE.ai.
          const createRes = await fetch("https://api.kie.ai/api/v1/jobs/createTask", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${kieApiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ model: aiModel, input: inputPayload }),
          });

          if (!createRes.ok) {
            const errText = await createRes.text();
            throw new Error(`KIE createTask HTTP ${createRes.status}: ${errText}`);
          }

          const createData: any = await createRes.json();
          if (createData.code !== 200 || !createData.data?.taskId) {
            throw new Error(`KIE createTask error: ${JSON.stringify(createData).slice(0, 200)}`);
          }

          const taskId: string = createData.data.taskId;
          console.log(`[myskoolbox-ai] KIE task created — taskId: ${taskId}`);

          // 4. Update AiJob to "processing" with the taskId.
          await db.aiJob.update({
            where: { id: aiJob.id },
            data: { taskId, status: "processing" },
          });
        } catch (err) {
          console.error("[myskoolbox-ai] Background AI pipeline failed:", err);
          await db.aiJob.update({
            where: { id: aiJob.id },
            data: { status: "failed", error: String(err) },
          }).catch(() => { /* best-effort */ });
        }
      })(); // intentionally not awaited

      return json({ token: personalisation.token, photoUrl: url, aiPending: true }, 200);
    }

    return json({ token: personalisation.token, photoUrl: url, aiPending: false }, 200);
  } catch (err) {
    console.error("proxy.submit inner failed", err);
    return json({ error: "submit_failed" }, 500);
  }
  } catch (outerErr) {
    // Re-throw Response objects (Shopify auth redirects) so React Router
    // handles them correctly. All other errors return JSON so the storefront
    // widget always gets a parseable response.
    if (outerErr instanceof Response) throw outerErr;
    console.error("proxy.submit outer failed", outerErr);
    return json({ error: "server_error" }, 500);
  }
};
