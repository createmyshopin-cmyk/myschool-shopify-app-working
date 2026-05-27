/**
 * GET /proxy/ai-status?token=<token> — Shopify-signed App Proxy endpoint.
 *
 * Storefront URL: /apps/customizer/ai-status
 *
 * The storefront widget polls this endpoint every 3 s after a submit that
 * returned `aiPending: true`. We look up the linked AiJob and, if it is still
 * "processing", call KIE.ai's recordInfo to check whether the task finished.
 * On success we download the result, upload it to Shopify Files, and update
 * both the AiJob and the Personalisation rows.
 *
 * Response shapes:
 *   { status: "pending",    resultUrl: null }   — still generating
 *   { status: "success",    resultUrl: string }  — done, swap the preview
 *   { status: "failed",     resultUrl: null }   — gave up, keep original photo
 *   { status: "none",       resultUrl: null }   — no AI job linked
 *   { error: "unauthorized" }                   — 401
 *   { error: "token_required" }                 — 400
 *   { error: "not_found" }                      — 404
 */

import type { LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import db from "../db.server";
import { uploadCustomerPhoto } from "../lib/shopifyFiles.server";

function json(body: unknown, status = 200) {
  const res = new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
  return res;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // Verify the App Proxy HMAC signature.
  let proxy: Awaited<ReturnType<typeof authenticate.public.appProxy>>;
  try {
    proxy = await authenticate.public.appProxy(request);
  } catch (authErr) {
    if (authErr instanceof Response) throw authErr;
    return json({ error: "unauthorized" }, 401);
  }
  const shop = proxy.session?.shop;
  if (!shop) return json({ error: "unauthorized" }, 401);

  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim();
  if (!token) return json({ error: "token_required" }, 400);

  const personalisation = await db.personalisation.findFirst({
    where: { token, shop },
    include: { aiJob: true },
  });
  if (!personalisation) return json({ error: "not_found" }, 404);

  const aiJob = personalisation.aiJob;

  // No AI job was ever created for this submission.
  if (!aiJob) return json({ status: "none", resultUrl: null });

  // Already resolved — return cached result immediately.
  if (aiJob.status === "success") {
    return json({ status: "success", resultUrl: aiJob.resultUrl });
  }
  if (aiJob.status === "failed") {
    return json({ status: "failed", resultUrl: null });
  }

  // Still pending (background task hasn't called createTask yet).
  if (aiJob.status === "pending") {
    return json({ status: "pending", resultUrl: null });
  }

  // status === "processing" — check KIE.ai for the result.
  try {
    const config = await db.shopConfig.findUnique({ where: { shop } });
    const kieApiKey = config?.kieApiKey || "";

    if (!kieApiKey) {
      // Config error — can't poll without a key; don't burn retries.
      return json({ status: "pending", resultUrl: null });
    }

    const checkRes = await fetch(
      `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(aiJob.taskId || "")}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${kieApiKey}` },
      },
    );

    if (!checkRes.ok) {
      throw new Error(`KIE recordInfo HTTP ${checkRes.status}`);
    }

    const checkData: any = await checkRes.json();
    if (checkData.code !== 200 || !checkData.data) {
      throw new Error(`KIE recordInfo bad response: ${JSON.stringify(checkData).slice(0, 200)}`);
    }

    const state = checkData.data.state || "";

    if (state === "success") {
      // Parse the result URL from KIE's response.
      let resultJson: any = {};
      try {
        resultJson = JSON.parse(checkData.data.resultJson || "{}");
      } catch {
        resultJson = {};
      }
      const kieResultUrl: string | undefined = resultJson?.resultUrls?.[0];
      if (!kieResultUrl) {
        throw new Error("KIE success but no resultUrls in resultJson");
      }

      // Download the generated image from KIE's CDN.
      const imgRes = await fetch(kieResultUrl);
      if (!imgRes.ok) {
        throw new Error(`Failed to download KIE result image (HTTP ${imgRes.status})`);
      }
      const imgBuf = Buffer.from(await imgRes.arrayBuffer());

      // Upload permanently to Shopify Files.
      const { admin } = await unauthenticated.admin(shop);
      const uploaded = await uploadCustomerPhoto(admin, {
        buffer: imgBuf,
        filename: "ai_generated_photo.jpg",
        mimeType: "image/jpeg",
      });

      // Persist the result.
      await db.aiJob.update({
        where: { id: aiJob.id },
        data: { status: "success", resultUrl: uploaded.url },
      });
      await db.personalisation.update({
        where: { id: personalisation.id },
        data: { photoUrl: uploaded.url, photoFileId: uploaded.fileId },
      });

      return json({ status: "success", resultUrl: uploaded.url });
    }

    if (state === "fail") {
      const errMsg = checkData.data.failMsg || "unknown error";
      await db.aiJob.update({
        where: { id: aiJob.id },
        data: { status: "failed", error: errMsg },
      });
      return json({ status: "failed", resultUrl: null });
    }

    // Still processing on KIE's side — tell the widget to keep polling.
    return json({ status: "pending", resultUrl: null });
  } catch (err) {
    // Increment retry counter; give up after 5 consecutive errors.
    const newCount = aiJob.retryCount + 1;
    if (newCount >= 5) {
      await db.aiJob.update({
        where: { id: aiJob.id },
        data: { status: "failed", error: "max retries exceeded", retryCount: newCount },
      });
      return json({ status: "failed", resultUrl: null });
    }
    await db.aiJob.update({
      where: { id: aiJob.id },
      data: { retryCount: newCount },
    });
    console.error("[myskoolbox-ai] proxy.ai-status poll error (retry", newCount, "):", err);
    return json({ status: "pending", resultUrl: null });
  }
};
