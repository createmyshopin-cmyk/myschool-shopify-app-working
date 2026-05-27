/**
 * Photo upload helper — pushes a customer photo into the shop's own Shopify
 * Files library and returns its CDN URL + File GID.
 *
 * Why Shopify Files instead of S3/R2? Three reasons:
 *  1. The image already needs to live somewhere the merchant trusts; Files is
 *     part of their Shopify account and surfaces inline in admin order detail.
 *  2. No new credentials or buckets to provision per shop.
 *  3. The CDN URL Shopify returns is automatically scoped to the shop and
 *     free-tier safe.
 *
 * Shopify's upload is a 3-step dance:
 *   stagedUploadsCreate -> POST bytes to GCS/S3 -> fileCreate
 * Critically, the multipart form to the staged URL must list every parameter
 * Shopify returned BEFORE the `file` part — Google Cloud Storage rejects the
 * upload otherwise (`POST policy missing`).
 */

import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

const MAX_BYTES = 20 * 1024 * 1024; // Shopify Files limit
const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

export type UploadInput = {
  buffer: Buffer | Uint8Array;
  filename: string;
  mimeType: string;
};

export type UploadResult = { fileId: string; url: string };

const STAGED_UPLOADS_CREATE = `#graphql
  mutation myskoolboxStagedUploadsCreate($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets {
        url
        resourceUrl
        parameters { name value }
      }
      userErrors { field message }
    }
  }
`;

const FILE_CREATE = `#graphql
  mutation myskoolboxFileCreate($files: [FileCreateInput!]!) {
    fileCreate(files: $files) {
      files {
        id
        fileStatus
        ... on MediaImage { image { url } }
      }
      userErrors { field message }
    }
  }
`;

const FILE_QUERY = `#graphql
  query myskoolboxFile($id: ID!) {
    node(id: $id) {
      ... on MediaImage {
        id
        fileStatus
        image { url }
      }
    }
  }
`;

export async function uploadCustomerPhoto(
  admin: AdminApiContext,
  { buffer, filename, mimeType }: UploadInput,
): Promise<UploadResult> {
  // ---- pre-flight validation (cheap, before we hit any APIs) ----
  const byteLength = buffer.byteLength;
  if (byteLength <= 0) {
    throw new Error("Photo is empty.");
  }
  if (byteLength > MAX_BYTES) {
    throw new Error(`Photo exceeds 20MB limit (${byteLength} bytes).`);
  }
  if (!ALLOWED_MIMES.has(mimeType)) {
    throw new Error(`Unsupported image type: ${mimeType}`);
  }
  const safeName = (filename || "photo").slice(0, 255);
  if (!safeName) {
    throw new Error("Filename is required.");
  }

  // ---- 1. ask Shopify for a signed staging slot ----
  const stagedRes = await admin.graphql(STAGED_UPLOADS_CREATE, {
    variables: {
      input: [
        {
          resource: "IMAGE" as any,
          httpMethod: "POST" as any,
          filename: safeName,
          mimeType,
          fileSize: String(byteLength),
        },
      ],
    },
  });
  const stagedJson: any = await stagedRes.json();
  const stagedErrors = stagedJson?.data?.stagedUploadsCreate?.userErrors ?? [];
  if (stagedErrors.length) {
    throw new Error(
      `stagedUploadsCreate: ${stagedErrors.map((e: any) => e.message).join("; ")}`,
    );
  }
  const target = stagedJson?.data?.stagedUploadsCreate?.stagedTargets?.[0];
  if (!target?.url || !target?.resourceUrl) {
    throw new Error("stagedUploadsCreate: no staging target returned");
  }

  // ---- 2. push the bytes to the staging URL ----
  // Shopify uses GCS, which requires the parameters in order, *then* the file.
  // Putting the file first is the most common failure mode and gives a cryptic
  // 400 from Google.
  const form = new FormData();
  for (const p of target.parameters as Array<{ name: string; value: string }>) {
    form.append(p.name, p.value);
  }
  // ArrayBuffer copy so we can hand a Blob to fetch regardless of input shape.
  const bytes = buffer instanceof Buffer ? new Uint8Array(buffer) : buffer;
  const blobAb = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(blobAb).set(bytes);
  form.append("file", new Blob([blobAb], { type: mimeType }), safeName);

  const putRes = await fetch(target.url, { method: "POST", body: form });
  if (!putRes.ok) {
    const body = await putRes.text().catch(() => "");
    throw new Error(`Staged upload failed (${putRes.status}): ${body.slice(0, 300)}`);
  }

  // ---- 3. tell Shopify the upload is finished ----
  const createRes = await admin.graphql(FILE_CREATE, {
    variables: {
      files: [
        {
          alt: "Customer personalisation photo",
          contentType: "IMAGE" as any,
          originalSource: target.resourceUrl,
        },
      ],
    },
  });
  const createJson: any = await createRes.json();
  const createErrors = createJson?.data?.fileCreate?.userErrors ?? [];
  if (createErrors.length) {
    throw new Error(
      `fileCreate: ${createErrors.map((e: any) => e.message).join("; ")}`,
    );
  }
  const file = createJson?.data?.fileCreate?.files?.[0];
  if (!file?.id) {
    throw new Error("fileCreate: no file returned");
  }

  // ---- 4. poll until the CDN URL exists (image processing is async) ----
  // Newly created MediaImage nodes report `image.url === null` for ~1-3s while
  // Shopify processes the upload. We retry up to 10 times at 1s intervals.
  let url: string | undefined = file?.image?.url ?? undefined;
  for (let attempt = 0; !url && attempt < 10; attempt++) {
    await sleep(1000);
    const pollRes = await admin.graphql(FILE_QUERY, {
      variables: { id: file.id },
    });
    const pollJson: any = await pollRes.json();
    url = pollJson?.data?.node?.image?.url ?? undefined;
  }
  if (!url) {
    throw new Error("File processed too slowly; image.url still null after 10s.");
  }

  return { fileId: file.id, url };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
