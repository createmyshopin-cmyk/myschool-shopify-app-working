/**
 * GET /app/files — Admin-authenticated endpoint.
 *
 * Queries the Shopify Admin GraphQL `files` API to return image files
 * from the merchant's Files section. Used by the settings page file picker modal.
 *
 * Query params:
 *   ?cursor=<endCursor>   — for pagination (optional)
 *   ?search=<query>       — filter by filename (optional)
 */

import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

const FILES_QUERY = `
  query GetFiles($first: Int!, $after: String, $query: String) {
    files(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ... on MediaImage {
          id
          alt
          createdAt
          image {
            url
            width
            height
          }
          fileStatus
        }
      }
    }
  }
`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") || null;
  const search = url.searchParams.get("search") || null;

  // Build query string for Shopify files search
  const queryParts: string[] = ["media_type:IMAGE"];
  if (search) queryParts.push(`filename:*${search}*`);
  const queryString = queryParts.join(" ");

  try {
    const response = await admin.graphql(FILES_QUERY, {
      variables: {
        first: 24,
        after: cursor,
        query: queryString,
      },
    });

    const json = await response.json();
    const filesData = json?.data?.files;

    if (!filesData) {
      return new Response(JSON.stringify({ error: "No files data returned", raw: json }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Filter out non-READY files and nodes without an image URL
    const images = (filesData.nodes || [])
      .filter((n: any) => n?.image?.url && n?.fileStatus === "READY")
      .map((n: any) => ({
        id: n.id,
        url: n.image.url,
        alt: n.alt || "",
        width: n.image.width,
        height: n.image.height,
        createdAt: n.createdAt,
      }));

    return new Response(
      JSON.stringify({
        images,
        pageInfo: filesData.pageInfo,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || "Unknown error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
