/**
 * /app/orders — customer Personalisation submissions.
 *
 * Layout:
 *  - Completed orders are grouped under a Shopify Order ID header.
 *  - Each session row shows: uploaded photo + AI-generated image side-by-side,
 *    then name / theme / school / std / roll / submitted — all in one row.
 *  - Cart-only (no order yet) sessions appear in a separate section below.
 */

import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import type { ThemeRow } from "../lib/defaults.server";
import { reconcileRecentOrders } from "../lib/orders.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const reconciled = await reconcileRecentOrders(admin, shop);

  const [rows, config] = await Promise.all([
    db.personalisation.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { aiJob: true } as any,
    }) as any,
    db.shopConfig.findUnique({ where: { shop } }),
  ]);

  const bundlesList = ((config as any)?.bundles as unknown as any[]) || [];
  const bundleLabels = bundlesList.reduce((acc, b) => {
    if (b?.key) acc[b.key] = b.label;
    return acc;
  }, {} as Record<string, string>);

  const defaultThemeLabels = ((config?.themes as unknown as ThemeRow[]) || []).reduce((acc, t) => {
    if (t?.key) acc[t.key] = t.label;
    return acc;
  }, {} as Record<string, string>);

  const themeLabels = bundlesList.reduce((acc, b) => {
    if (b && Array.isArray(b.themes)) {
      b.themes.forEach((t: any) => {
        if (t?.key) acc[`${b.key}_${t.key}`] = t.label;
      });
    }
    return acc;
  }, {} as Record<string, string>);

  const summary = {
    total: rows.length,
    awaiting: rows.filter((r: any) => !r.orderId).length,
    ordered: rows.filter((r: any) => r.orderId).length,
  };

  const mapped = rows.map((r: any) => {
    let themeLabel = r.themeKey;
    let themeImageUrl: string | null = null;

    if (r.bundleKey) {
      themeLabel = themeLabels[`${r.bundleKey}_${r.themeKey}`] ?? r.themeKey;
      // Find the theme image URL from the bundle
      const bundle = bundlesList.find((b: any) => b?.key === r.bundleKey);
      if (bundle && Array.isArray(bundle.themes)) {
        const theme = bundle.themes.find((t: any) => t?.key === r.themeKey);
        themeImageUrl = theme?.imageUrl ?? null;
      }
    } else {
      themeLabel = defaultThemeLabels[r.themeKey] ?? r.themeKey;
      // Find from default themes
      const defaultThemes = (config?.themes as unknown as ThemeRow[]) || [];
      const theme = defaultThemes.find((t) => t?.key === r.themeKey);
      themeImageUrl = theme?.imageUrl ?? null;
    }
    const categoryLabel = r.bundleKey ? (bundleLabels[r.bundleKey] ?? r.bundleKey) : "Name Slip";

    return {
      id: r.id,
      photoUrl: r.photoUrl,
      themeImageUrl,
      generatedUrl: r.aiJob?.resultUrl ?? null,
      aiStatus: r.aiJob?.status ?? null,
      childName: r.childName,
      themeLabel: `${themeLabel} (${categoryLabel})`,
      school: r.school,
      standard: r.standard,
      rollNo: r.rollNo,
      orderId: r.orderId,
      createdAt: r.createdAt.toISOString(),
    };
  });

  // Group by orderId
  const orderMap = new Map<string, typeof mapped>();
  const cartOnly: typeof mapped = [];

  for (const row of mapped) {
    if (row.orderId) {
      const existing = orderMap.get(row.orderId) ?? [];
      existing.push(row);
      orderMap.set(row.orderId, existing);
    } else {
      cartOnly.push(row);
    }
  }

  // Convert map to sorted array (most recent first by first session's createdAt)
  const orders = Array.from(orderMap.entries()).map(([orderId, sessions]) => ({
    orderId,
    sessions,
    createdAt: sessions[0]?.createdAt ?? "",
  }));

  return { orders, cartOnly, summary, reconciled: reconciled.stamped };
};

function fmtDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function extractOrderNumber(gid: string) {
  const m = gid.match(/Order\/(\d+)$/);
  return m ? `#${m[1]}` : gid;
}

function orderAdminPath(gid: string) {
  const m = gid.match(/Order\/(\d+)$/);
  return m ? `shopify://admin/orders/${m[1]}` : null;
}

// ── Sub-components ────────────────────────────────────────────────────────────

type SessionRow = {
  id: string;
  photoUrl: string;
  themeImageUrl: string | null;
  generatedUrl: string | null;
  aiStatus: string | null;
  childName: string;
  themeLabel: string;
  school: string | null;
  standard: string | null;
  rollNo: string | null;
  orderId: string | null;
  createdAt: string;
};

function AiStatusDot({ status }: { status: string | null }) {
  if (!status) return null;
  const map: Record<string, { color: string; label: string }> = {
    success:    { color: "#008060", label: "AI done" },
    processing: { color: "#b98900", label: "AI processing" },
    pending:    { color: "#8c9196", label: "AI pending" },
    failed:     { color: "#d72c0d", label: "AI failed" },
  };
  const s = map[status] ?? { color: "#8c9196", label: status };
  return (
    <span
      title={s.label}
      style={{
        display: "inline-block",
        width: 7,
        height: 7,
        borderRadius: "50%",
        background: s.color,
        flexShrink: 0,
      }}
    />
  );
}

function PhotoPair({ row }: { row: SessionRow }) {
  // Left: theme template image (or uploaded photo as fallback)
  const leftSrc = row.themeImageUrl || row.photoUrl;
  const leftTitle = row.themeImageUrl ? "Theme template" : "Uploaded photo";

  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      {/* Left: theme template */}
      <a href={leftSrc} target="_blank" rel="noreferrer" title={leftTitle}>
        <img
          src={leftSrc}
          alt={leftTitle}
          width={64}
          height={64}
          style={{
            width: 64,
            height: 64,
            objectFit: "cover",
            borderRadius: 10,
            border: "1.5px solid #e1e3e5",
            display: "block",
            background: "#f1f2f4",
          }}
        />
      </a>

      {/* Arrow */}
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#babfc3"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{ flexShrink: 0 }}
      >
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>

      {/* Right: AI-generated result */}
      {row.generatedUrl ? (
        <a href={row.generatedUrl} target="_blank" rel="noreferrer" title="AI-generated result">
          <img
            src={row.generatedUrl}
            alt={`AI result: ${row.childName}`}
            width={64}
            height={64}
            style={{
              width: 64,
              height: 64,
              objectFit: "cover",
              borderRadius: 10,
              border: "2px solid #008060",
              display: "block",
              background: "#f1f2f4",
            }}
          />
        </a>
      ) : (
        <div
          title={row.aiStatus ? `AI ${row.aiStatus}` : "No AI result yet"}
          style={{
            width: 64,
            height: 64,
            borderRadius: 10,
            border: "1.5px dashed #babfc3",
            background: "#fafafb",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            flexShrink: 0,
          }}
        >
          <AiStatusDot status={row.aiStatus} />
          {row.aiStatus && (
            <span style={{ fontSize: 9, color: "#8c9196", textTransform: "capitalize" }}>
              {row.aiStatus}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function SessionTableRow({ row }: { row: SessionRow }) {
  return (
    <tr style={{ borderBottom: "1px solid #f1f2f4" }}>
      {/* Photos */}
      <td style={tdStyle}>
        <PhotoPair row={row} />
      </td>
      {/* Name */}
      <td style={tdStyle}>
        <span style={{ fontWeight: 600, fontSize: 13, color: "#202223" }}>{row.childName}</span>
      </td>
      {/* Theme */}
      <td style={tdStyle}>
        <span style={{ fontSize: 12, color: "#5c5f62" }}>{row.themeLabel}</span>
      </td>
      {/* School */}
      <td style={tdStyle}>
        <span style={{ fontSize: 12, color: "#5c5f62" }}>{row.school || "—"}</span>
      </td>
      {/* Std */}
      <td style={{ ...tdStyle, whiteSpace: "nowrap" as const }}>
        <span style={{ fontSize: 12, color: "#5c5f62" }}>{row.standard || "—"}</span>
      </td>
      {/* Roll */}
      <td style={{ ...tdStyle, whiteSpace: "nowrap" as const }}>
        <span style={{ fontSize: 12, color: "#5c5f62" }}>{row.rollNo || "—"}</span>
      </td>
      {/* Submitted */}
      <td style={{ ...tdStyle, whiteSpace: "nowrap" as const }}>
        <span style={{ fontSize: 11, color: "#8c9196" }}>{fmtDate(row.createdAt)}</span>
      </td>
    </tr>
  );
}

const tdStyle: React.CSSProperties = {
  padding: "10px 12px",
  verticalAlign: "middle",
  fontSize: 13,
};

const thStyle: React.CSSProperties = {
  padding: "8px 12px",
  fontSize: 11,
  fontWeight: 700,
  color: "#6d7175",
  textTransform: "uppercase",
  letterSpacing: "0.6px",
  textAlign: "left",
  borderBottom: "2px solid #e1e3e5",
  whiteSpace: "nowrap",
};

function SessionTable({ sessions }: { sessions: SessionRow[] }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "auto" }}>
        <thead>
          <tr style={{ background: "#fafafb" }}>
            <th style={thStyle}>Theme → AI Result</th>
            <th style={thStyle}>Name</th>
            <th style={thStyle}>Theme</th>
            <th style={thStyle}>School</th>
            <th style={thStyle}>Std</th>
            <th style={thStyle}>Roll</th>
            <th style={thStyle}>Submitted</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((row) => (
            <SessionTableRow key={row.id} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function OrdersList() {
  const { orders, cartOnly, summary, reconciled } = useLoaderData<typeof loader>();

  if (summary.total === 0) {
    return (
      <s-page heading="Personalisations">
        <s-button slot="primary-action" href="/app/settings" variant="secondary">
          Edit themes
        </s-button>
        <s-section heading="No submissions yet">
          <s-paragraph>
            Submissions from the storefront customizer will show up here. Add
            the &quot;Photo Personaliser&quot; section to your product template
            to get started.
          </s-paragraph>
          <s-button href="shopify://admin/themes/current/editor" variant="primary">
            Open theme editor
          </s-button>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Personalisations">
      <s-button slot="primary-action" href="/app/orders" variant="secondary">
        Refresh
      </s-button>

      {reconciled > 0 && (
        <s-banner tone="success" heading={`Linked ${reconciled} new order${reconciled === 1 ? "" : "s"}`}>
          <s-paragraph>
            Matched {reconciled} pending submission{reconciled === 1 ? "" : "s"} to a Shopify order.
          </s-paragraph>
        </s-banner>
      )}

      {/* ── Summary stats ── */}
      <s-section>
        <s-grid gridTemplateColumns="repeat(3, 1fr)" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
            <s-stack direction="block" gap="small-300">
              <s-text color="subdued">Total</s-text>
              <span style={{ fontSize: 28, fontWeight: 700 }}>{summary.total}</span>
            </s-stack>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
            <s-stack direction="block" gap="small-300">
              <s-text color="subdued">Awaiting design</s-text>
              <span style={{ fontSize: 28, fontWeight: 700 }}>{summary.awaiting}</span>
            </s-stack>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
            <s-stack direction="block" gap="small-300">
              <s-text color="subdued">Ordered</s-text>
              <span style={{ fontSize: 28, fontWeight: 700 }}>{summary.ordered}</span>
            </s-stack>
          </s-box>
        </s-grid>
      </s-section>

      {/* ── Completed orders (grouped by Shopify Order ID) ── */}
      {orders.length > 0 && (
        <s-section heading={`${orders.length} completed order${orders.length === 1 ? "" : "s"}`}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {orders.map(({ orderId, sessions }) => {
              const orderNum = extractOrderNumber(orderId);
              const adminPath = orderAdminPath(orderId);
              const sessionCount = sessions.length;

              return (
                <div
                  key={orderId}
                  style={{
                    border: "1px solid #e1e3e5",
                    borderRadius: 10,
                    overflow: "hidden",
                    background: "#ffffff",
                  }}
                >
                  {/* Order header row */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 16px",
                      background: "#f0faf6",
                      borderBottom: "1px solid #d4edda",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      {/* Green checkmark */}
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: "#008060",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      </span>
                      <span style={{ fontWeight: 700, fontSize: 14, color: "#1a4d1a" }}>
                        Order {orderNum}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          color: "#6d7175",
                          background: "#ffffff",
                          border: "1px solid #e1e3e5",
                          borderRadius: 20,
                          padding: "1px 8px",
                        }}
                      >
                        {sessionCount} session{sessionCount !== 1 ? "s" : ""}
                      </span>
                    </div>
                    {adminPath && (
                      <a
                        href={adminPath}
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: "#008060",
                          textDecoration: "none",
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        View in Shopify
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3"/>
                        </svg>
                      </a>
                    )}
                  </div>

                  {/* Sessions table */}
                  <SessionTable sessions={sessions} />
                </div>
              );
            })}
          </div>
        </s-section>
      )}

      {/* ── Cart-only sessions (no order yet) ── */}
      {cartOnly.length > 0 && (
        <s-section heading={`${cartOnly.length} pending submission${cartOnly.length === 1 ? "" : "s"}`}>
          <div
            style={{
              border: "1px solid #e1e3e5",
              borderRadius: 10,
              overflow: "hidden",
              background: "#ffffff",
            }}
          >
            {/* Section header */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 16px",
                background: "#fafafb",
                borderBottom: "1px solid #e1e3e5",
              }}
            >
              <span
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: "50%",
                  background: "#f1f2f4",
                  border: "1.5px solid #babfc3",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#6d7175" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/>
                  <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>
                </svg>
              </span>
              <span style={{ fontWeight: 600, fontSize: 13, color: "#5c5f62" }}>
                Cart only — awaiting order placement
              </span>
            </div>

            <SessionTable sessions={cartOnly} />
          </div>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
