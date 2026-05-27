/**
 * /app/settings — admin Settings page.
 *
 * Upgraded to support Category-Based Theme Bundles (CRUD operations).
 * Allowing merchants to add, customize, and delete categories (e.g. Name Slip, Name Card, Bottle, Book Cover).
 * Each category contains its own specific themes list, buttons copy, limits, and flow switches.
 *
 * Senior UX Patterns:
 *   - Category Sidebar Navigation: Clean visual list of categories with emojis, stats, and delete capabilities.
 *   - Create Category Dialog: Visual inline form with auto-slugify and duplicate verification.
 *   - Scoped Settings Workspace: General Copy, Theme Catalog Grid, and Live Storefront Simulator scoped to the active category.
 *   - Backwards Compatibility: Saves default Category settings into root ShopConfig columns so uncached legacy widgets work perfectly.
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
import { DEFAULT_SHOP_CONFIG, DEFAULT_BUNDLES, type BundleRow, type ThemeRow } from "../lib/defaults.server";

type ActionData = { ok: true } | { ok: false; error: string };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const config = await db.shopConfig.findUnique({ where: { shop } });
  if (config) {
    return {
      themes: config.themes as unknown as ThemeRow[],
      maxThemes: config.maxThemes,
      showHowItWorks: config.showHowItWorks,
      showPhotoTips: config.showPhotoTips,
      requirePhoto: config.requirePhoto,
      buttonLabel: config.buttonLabel,
      nameLabel: config.nameLabel,
      bundles: (config.bundles as unknown as BundleRow[]) || DEFAULT_BUNDLES,
    };
  }
  return {
    themes: DEFAULT_SHOP_CONFIG.themes,
    maxThemes: DEFAULT_SHOP_CONFIG.maxThemes,
    showHowItWorks: DEFAULT_SHOP_CONFIG.showHowItWorks,
    showPhotoTips: DEFAULT_SHOP_CONFIG.showPhotoTips,
    requirePhoto: DEFAULT_SHOP_CONFIG.requirePhoto,
    buttonLabel: DEFAULT_SHOP_CONFIG.buttonLabel,
    nameLabel: DEFAULT_SHOP_CONFIG.nameLabel,
    bundles: DEFAULT_BUNDLES,
  };
};

export const action = async ({
  request,
}: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const form = await request.formData();
  const bundlesJson = String(form.get("bundlesJson") || "[]");

  let bundles: BundleRow[];
  try {
    bundles = JSON.parse(bundlesJson);
    if (!Array.isArray(bundles)) throw new Error("Bundles must be an array");
  } catch {
    return jsonResponse({ ok: false, error: "Bundles payload is invalid" }, 400);
  }

  // Validate bundles
  const seenKeys = new Set<string>();
  for (const b of bundles) {
    if (!b || typeof b !== "object") {
      return jsonResponse({ ok: false, error: "Each category bundle must be an object" }, 400);
    }
    const bKey = String(b.key || "").trim();
    const bLabel = String(b.label || "").trim();
    if (!bKey) return jsonResponse({ ok: false, error: "Category Key (slug) is required" }, 400);
    if (!bLabel) return jsonResponse({ ok: false, error: `Category "${bKey}" requires a label` }, 400);
    
    if (seenKeys.has(bKey.toLowerCase())) {
      return jsonResponse({ ok: false, error: `Duplicate Category Key "${bKey}" detected` }, 400);
    }
    seenKeys.add(bKey.toLowerCase());

    // Validate category-level configs
    const maxThemes = Number(b.maxThemes || 4);
    const buttonLabel = String(b.buttonLabel || "").trim();
    const nameLabel = String(b.nameLabel || "").trim();

    if (!Number.isInteger(maxThemes) || maxThemes < 1 || maxThemes > 10) {
      return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Max themes must be 1-10` }, 400);
    }
    if (buttonLabel.length < 1 || buttonLabel.length > 60) {
      return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Button label must be 1-60 characters` }, 400);
    }
    if (nameLabel.length < 1 || nameLabel.length > 60) {
      return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Name input label must be 1-60 characters` }, 400);
    }

    // Validate theme catalog
    const seenThemeKeys = new Set<string>();
    const themesList = Array.isArray(b.themes) ? b.themes : [];
    for (const t of themesList) {
      if (!t || typeof t !== "object") {
        return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Each theme must be an object` }, 400);
      }
      const key = String(t.key || "").trim();
      const label = String(t.label || "").trim();
      const imageUrl = String(t.imageUrl || "").trim();

      if (!key) return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Theme Key is required` }, 400);
      if (!label) return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Theme "${key}" requires a label` }, 400);
      if (!/^https:\/\//i.test(imageUrl)) {
        return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Theme "${key}" artwork image URL must use secure https://` }, 400);
      }

      const lower = key.toLowerCase();
      if (seenThemeKeys.has(lower)) {
        return jsonResponse({ ok: false, error: `[Category: ${bLabel}] Duplicate theme key "${key}" detected` }, 400);
      }
      seenThemeKeys.add(lower);
    }
  }

  // kieApiKey and aiEnabled are managed on the dedicated API Key page.
  // Read the existing values from DB so this save doesn't overwrite them.
  const existingConfig = await db.shopConfig.findUnique({ where: { shop } });
  const kieApiKey = existingConfig?.kieApiKey || "";
  const aiEnabled = existingConfig?.aiEnabled || false;

  // Normalise payload
  const normalisedBundles = bundles.map((b) => ({
    key: String(b.key).trim().toLowerCase(),
    label: String(b.label).trim(),
    maxThemes: Number(b.maxThemes || 4),
    showHowItWorks: Boolean(b.showHowItWorks),
    showPhotoTips: Boolean(b.showPhotoTips),
    requirePhoto: Boolean(b.requirePhoto),
    buttonLabel: String(b.buttonLabel).trim(),
    nameLabel: String(b.nameLabel).trim(),
    aiEnabled: Boolean(b.aiEnabled),
    aiSystemPrompt: String(b.aiSystemPrompt || "").trim(),
    aiModel: String(b.aiModel || "gpt-image-2-image-to-image").trim(),
    themes: (b.themes || []).map((t: any) => ({
      key: String(t.key).trim(),
      label: String(t.label).trim(),
      imageUrl: String(t.imageUrl).trim(),
      enabled: Boolean(t.enabled),
      aiPrompt: String(t.aiPrompt || "").trim(),
    })),
  }));

  // Backwards compatibility: Copy settings of the default "name-slip" bundle 
  // (or first bundle if not found) into the root ShopConfig columns so legacy widgets still load correctly.
  const defaultBundle = normalisedBundles.find((b) => b.key === "name-slip") || normalisedBundles[0];

  await db.shopConfig.upsert({
    where: { shop },
    update: {
      bundles: normalisedBundles as any,
      themes: defaultBundle.themes as any,
      maxThemes: defaultBundle.maxThemes,
      showHowItWorks: defaultBundle.showHowItWorks,
      showPhotoTips: defaultBundle.showPhotoTips,
      requirePhoto: defaultBundle.requirePhoto,
      buttonLabel: defaultBundle.buttonLabel,
      nameLabel: defaultBundle.nameLabel,
      kieApiKey,
      aiEnabled,
    },
    create: {
      shop,
      bundles: normalisedBundles as any,
      themes: defaultBundle.themes as any,
      maxThemes: defaultBundle.maxThemes,
      showHowItWorks: defaultBundle.showHowItWorks,
      showPhotoTips: defaultBundle.showPhotoTips,
      requirePhoto: defaultBundle.requirePhoto,
      buttonLabel: defaultBundle.buttonLabel,
      nameLabel: defaultBundle.nameLabel,
      kieApiKey,
      aiEnabled,
    },
  });

  // Dynamic Shopify App Block File Generation
  try {
    const fs = await import("fs");
    const path = await import("path");
    const blocksDir = path.join(process.cwd(), "extensions", "customizer", "blocks");

    if (fs.existsSync(blocksDir)) {
      const activeFilenames = new Set<string>();

      const generateLiquidContent = (label: string, key: string, btnLabel: string) => `{%- comment -%}
  TADA Customizer — ${label} product page app block.
{%- endcomment -%}

{%- assign default_heading = 'Choose Upto [n] Theme' -%}
<div
  id="tada-customizer-root"
  data-product-id="{{ product.id }}"
  data-variant-id="{{ product.selected_or_first_available_variant.id }}"
  data-product-handle="{{ product.handle }}"
  data-proxy-base="/apps/customizer"
  data-button-label="{{ block.settings.button_label | escape }}"
  data-cart-redirect="{{ block.settings.cart_redirect }}"
  data-themes-heading="{{ block.settings.themes_heading | default: default_heading | escape }}"
  data-bundle-key="${key}"
  {{ block.shopify_attributes }}
>
  <div class="tada-cust__themes" id="tada-pdp-themes" hidden>
    <h3 class="tada-cust__themes-title" data-themes-title>Choose Upto 4 Theme</h3>
    <div class="tada-cust__strip-wrap">
      <div class="tada-cust__strip" data-themes-strip role="list"></div>
      <div
        class="tada-cust__popup"
        data-themes-popup
        role="dialog"
        aria-label="Theme preview"
        hidden
      >
        <span
          role="button"
          tabindex="0"
          class="tada-cust__popup-close"
          data-popup-close
          aria-label="Close preview"
        >×</span>
        <img class="tada-cust__popup-img" data-popup-img alt="" loading="lazy" width="300" height="300">
        <div class="tada-cust__popup-label" data-popup-label></div>
      </div>
    </div>
  </div>

  <button type="button" class="tada-cust__cta" id="tada-cust-open">
    <span>{{ block.settings.button_label | default: '${btnLabel.replace(/'/g, "\\'")}' | escape }}</span>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  </button>

  <div class="tada-cust__trust">
    <span>✓ {{ block.settings.feature_1_label | default: 'Durable' | escape }}</span>
    <span>✓ {{ block.settings.feature_2_label | default: 'Waterproof' | escape }}</span>
    <span>✓ {{ block.settings.feature_3_label | default: 'Tear Free' | escape }}</span>
  </div>
</div>

{{ 'customizer.css' | asset_url | stylesheet_tag }}
<script src="{{ 'customizer.js' | asset_url }}" defer></script>

{% schema %}
{
  "name": "Name: ${label}",
  "target": "section",
  "settings": [
    {
      "type": "text",
      "id": "button_label",
      "label": "Order button label",
      "default": "${btnLabel.replace(/"/g, '\\"')}"
    },
    {
      "type": "text",
      "id": "themes_heading",
      "label": "Themes strip heading",
      "info": "Use [n] for the max-themes number from app settings.",
      "default": "Choose Upto [n] Theme"
    },
    {
      "type": "text",
      "id": "feature_1_label",
      "label": "Feature 1",
      "default": "Durable"
    },
    {
      "type": "text",
      "id": "feature_2_label",
      "label": "Feature 2",
      "default": "Waterproof"
    },
    {
      "type": "text",
      "id": "feature_3_label",
      "label": "Feature 3",
      "default": "Tear Free"
    },
    {
      "type": "checkbox",
      "id": "cart_redirect",
      "label": "Redirect to cart after adding",
      "default": false
    }
  ]
}
{% endschema %}
`;

      for (const b of normalisedBundles) {
        const snakeKey = b.key.replace(/-/g, "_");
        const filename = `${snakeKey}.liquid`;
        activeFilenames.add(filename);

        const filePath = path.join(blocksDir, filename);
        const fileContent = generateLiquidContent(b.label, b.key, b.buttonLabel);

        fs.writeFileSync(filePath, fileContent, "utf-8");
        console.log(`[myskoolbox] Generated/updated category theme block: ${filePath}`);
      }

      // Automatically prune / delete obsolete block files for deleted categories
      const protectedFiles = new Set([
        "personaliser.liquid",
        "tada_embed.liquid",
        "embed.liquid"
      ]);

      const files = fs.readdirSync(blocksDir);
      for (const file of files) {
        if (file.endsWith(".liquid") && !activeFilenames.has(file) && !protectedFiles.has(file)) {
          const filePath = path.join(blocksDir, file);
          fs.unlinkSync(filePath);
          console.log(`[myskoolbox] Pruned obsolete category theme block file: ${filePath}`);
        }
      }
    }
  } catch (err) {
    console.error("[myskoolbox] Error dynamically generating block files:", err);
  }

  return jsonResponse({ ok: true });
};

function jsonResponse(body: ActionData, status = 200) {
  return data(body, { status });
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// Category icons helper based on key
function getCategoryEmoji(key: string) {
  const k = key.toLowerCase();
  if (k.includes("slip")) return "🏷️";
  if (k.includes("card")) return "📇";
  if (k.includes("bottle")) return "🍼";
  if (k.includes("cover") || k.includes("book")) return "📚";
  if (k.includes("box") || k.includes("lunch")) return "🍱";
  if (k.includes("bag")) return "🎒";
  return "✨";
}

export default function Settings() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>() as ActionData | undefined;
  const navigation = useNavigation();
  const isSaving = navigation.state === "submitting";
  const shopify = useAppBridge();

  // Category State
  const [bundles, setBundles] = useState<BundleRow[]>(data.bundles);
  const [activeBundleKey, setActiveBundleKey] = useState<string>("name-slip");

  // Create Category UI State
  const [isCreating, setIsCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");

  // Sub-Tab Workspace State
  const [activeSubTab, setActiveSubTab] = useState<"general" | "themes" | "preview">("general");

  // Controlled Storefront Simulation State
  const [activePreviewTheme, setActivePreviewTheme] = useState<ThemeRow | null>(null);

  // File Picker Modal State
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [filePickerTargetIdx, setFilePickerTargetIdx] = useState<number | null>(null);
  const [filePickerImages, setFilePickerImages] = useState<{ id: string; url: string; alt: string; width: number; height: number }[]>([]);
  const [filePickerLoading, setFilePickerLoading] = useState(false);
  const [filePickerError, setFilePickerError] = useState<string | null>(null);
  const [filePickerSearch, setFilePickerSearch] = useState("");
  const [filePickerCursor, setFilePickerCursor] = useState<string | null>(null);
  const [filePickerHasMore, setFilePickerHasMore] = useState(false);
  const [filePickerSearchTimeout, setFilePickerSearchTimeout] = useState<ReturnType<typeof setTimeout> | null>(null);

  async function openFilePicker(themeIdx: number) {
    setFilePickerTargetIdx(themeIdx);
    setFilePickerOpen(true);
    setFilePickerSearch("");
    setFilePickerCursor(null);
    setFilePickerImages([]);
    await fetchFiles(null, "");
  }

  async function fetchFiles(cursor: string | null, search: string) {
    setFilePickerLoading(true);
    setFilePickerError(null);
    try {
      const params = new URLSearchParams();
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/app/files?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      if (cursor) {
        setFilePickerImages((prev) => [...prev, ...json.images]);
      } else {
        setFilePickerImages(json.images || []);
      }
      setFilePickerHasMore(json.pageInfo?.hasNextPage || false);
      setFilePickerCursor(json.pageInfo?.endCursor || null);
    } catch (err: any) {
      setFilePickerError(err?.message || "Failed to load files");
    } finally {
      setFilePickerLoading(false);
    }
  }

  function handleFilePickerSearch(val: string) {
    setFilePickerSearch(val);
    if (filePickerSearchTimeout) clearTimeout(filePickerSearchTimeout);
    const t = setTimeout(() => {
      setFilePickerCursor(null);
      fetchFiles(null, val);
    }, 400);
    setFilePickerSearchTimeout(t);
  }

  function handleFilePickerSelect(url: string) {
    if (filePickerTargetIdx !== null) {
      updateTheme(filePickerTargetIdx, { imageUrl: url });
    }
    setFilePickerOpen(false);
    setFilePickerTargetIdx(null);
  }

  // Retrieve Active Category Bundle
  const activeBundle = bundles.find((b) => b.key === activeBundleKey) || bundles[0];

  useEffect(() => {
    if (actionData?.ok) {
      shopify.toast.show("Category bundles saved successfully");
    } else if (actionData && !actionData.ok) {
      shopify.toast.show(actionData.error || "Save failed", { isError: true });
    }
  }, [actionData, shopify]);

  // Sync active category key if bundles array changes and current doesn't exist
  useEffect(() => {
    if (!bundles.some((b) => b.key === activeBundleKey)) {
      setActiveBundleKey(bundles[0]?.key || "name-slip");
    }
  }, [bundles, activeBundleKey]);

  // CRUD Operations: Bundles
  function handleAddBundle(e?: any) {
    if (e && typeof e.preventDefault === "function") {
      e.preventDefault();
    }
    const slug = newSlug.trim().toLowerCase();
    const title = newTitle.trim();

    if (!title || !slug) return;
    if (bundles.some((b) => b.key === slug)) {
      shopify.toast.show(`Category key "${slug}" already exists`, { isError: true });
      return;
    }

    const created: BundleRow = {
      key: slug,
      label: title,
      themes: [],
      maxThemes: 4,
      showHowItWorks: true,
      showPhotoTips: true,
      requirePhoto: false,
      buttonLabel: "PLACE YOUR ORDER",
      nameLabel: "Name",
      aiEnabled: false,
      aiSystemPrompt: "",
      aiModel: "gpt-image-2-image-to-image",
    };

    setBundles((prev) => [...prev, created]);
    setActiveBundleKey(slug);
    setIsCreating(false);
    setNewTitle("");
    setNewSlug("");
    shopify.toast.show(`Created category "${title}"`);
  }

  function handleDeleteBundle(key: string, label: string) {
    if (key === "name-slip") {
      shopify.toast.show("Default 'Name Slip' category cannot be deleted", { isError: true });
      return;
    }
    if (confirm(`Are you sure you want to delete the "${label}" category? All themes inside this category will be removed.`)) {
      setBundles((prev) => prev.filter((b) => b.key !== key));
      shopify.toast.show(`Deleted "${label}" category`);
    }
  }

  // Scoped Category Config Updates
  function updateActiveBundle(patch: Partial<BundleRow>) {
    setBundles((prev) =>
      prev.map((b) => (b.key === activeBundleKey ? { ...b, ...patch } : b))
    );
  }

  function updateTheme(themeIdx: number, patch: Partial<ThemeRow>) {
    const updatedThemes = activeBundle.themes.map((t, i) =>
      i === themeIdx ? { ...t, ...patch } : t
    );
    updateActiveBundle({ themes: updatedThemes });
  }

  function removeTheme(themeIdx: number) {
    const themeToRemove = activeBundle.themes[themeIdx];
    const updatedThemes = activeBundle.themes.filter((_, i) => i !== themeIdx);
    updateActiveBundle({ themes: updatedThemes });
    if (activePreviewTheme && themeToRemove && themeToRemove.key === activePreviewTheme.key) {
      setActivePreviewTheme(null);
    }
  }

  function addTheme() {
    const updatedThemes = [
      ...activeBundle.themes,
      { key: "", label: "", imageUrl: "", enabled: true },
    ];
    updateActiveBundle({ themes: updatedThemes });
  }

  const enabledThemes = activeBundle.themes.filter((t) => t.enabled);
  const enabledCount = enabledThemes.length;

  return (
    <s-page heading="Settings">
      {/* SCOPED STYLINGS */}
      <style dangerouslySetInnerHTML={{ __html: `
        /* ── Layout ── */
        .admin-workspace {
          display: grid;
          grid-template-columns: 248px 1fr;
          gap: 20px;
          align-items: start;
          margin-top: 16px;
        }

        /* ── Sidebar ── */
        .sidebar-panel {
          background: #ffffff;
          border: 1px solid #e1e3e5;
          border-radius: 12px;
          overflow: hidden;
          box-shadow: 0 1px 4px rgba(0,0,0,0.04);
          position: sticky;
          top: 16px;
        }

        .sidebar-header {
          padding: 12px 14px 10px;
          border-bottom: 1px solid #f1f2f4;
          background: #fafafb;
        }

        .sidebar-title {
          font-size: 10px;
          font-weight: 700;
          color: #8c9196;
          text-transform: uppercase;
          letter-spacing: 1px;
          margin: 0;
        }

        .category-list {
          display: flex;
          flex-direction: column;
          padding: 6px;
          gap: 2px;
        }

        .category-item {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 9px 10px;
          border-radius: 8px;
          cursor: pointer;
          border: none;
          background: transparent;
          width: 100%;
          text-align: left;
          transition: background 0.15s ease;
          position: relative;
        }

        .category-item::before {
          content: '';
          position: absolute;
          left: 0;
          top: 50%;
          transform: translateY(-50%);
          width: 3px;
          height: 0;
          background: #008060;
          border-radius: 0 2px 2px 0;
          transition: height 0.2s ease;
        }

        .category-item:hover {
          background: #f6f6f7;
        }

        .category-item.active {
          background: #f0faf6;
        }

        .category-item.active::before {
          height: 60%;
        }

        .category-item-label {
          display: flex;
          align-items: center;
          gap: 8px;
          font-weight: 600;
          font-size: 13px;
          color: #202223;
        }

        .category-item.active .category-item-label {
          color: #008060;
        }

        .category-item-emoji {
          font-size: 15px;
          line-height: 1;
          flex-shrink: 0;
        }

        .category-item-right {
          display: flex;
          align-items: center;
          gap: 4px;
          flex-shrink: 0;
        }

        .category-item-badge {
          font-size: 11px;
          font-weight: 700;
          color: #6d7175;
          background: #f1f2f4;
          padding: 1px 7px;
          border-radius: 20px;
          min-width: 22px;
          text-align: center;
        }

        .category-item.active .category-item-badge {
          background: #d4edda;
          color: #1a4d1a;
        }

        .category-item-delete {
          opacity: 0;
          background: transparent;
          border: none;
          cursor: pointer;
          color: #bf0711;
          font-size: 16px;
          line-height: 1;
          transition: opacity 0.15s ease;
          padding: 2px 5px;
          border-radius: 4px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .category-item:hover .category-item-delete {
          opacity: 1;
        }

        .category-item-delete:hover {
          background: #fce8e6;
        }

        /* Sidebar footer */
        .sidebar-footer {
          padding: 8px;
          border-top: 1px solid #f1f2f4;
        }

        .add-category-btn {
          width: 100%;
          padding: 8px 12px;
          border-radius: 7px;
          border: 1.5px dashed #babfc3;
          background: transparent;
          color: #5c5f62;
          font-weight: 600;
          font-size: 12px;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          transition: all 0.15s ease;
        }

        .add-category-btn:hover {
          border-color: #008060;
          color: #008060;
          background: #f0faf6;
        }

        /* Inline Create Dialog Form */
        .create-dialog {
          background: #f0faf6;
          border: 1.5px solid #008060;
          border-radius: 10px;
          padding: 14px;
          animation: slideDown 0.18s ease-out;
        }

        @keyframes slideDown {
          from { opacity: 0; transform: translateY(-6px); }
          to { opacity: 1; transform: translateY(0); }
        }

        .create-dialog-actions {
          display: flex;
          gap: 8px;
          justify-content: flex-end;
          margin-top: 12px;
        }

        /* ── Workspace Panel ── */
        .workspace-panel {
          background: #ffffff;
          border: 1px solid #e1e3e5;
          border-radius: 12px;
          box-shadow: 0 1px 4px rgba(0,0,0,0.04);
          overflow: hidden;
        }

        .workspace-header {
          padding: 16px 20px;
          border-bottom: 1px solid #e1e3e5;
          background: #fafafb;
        }

        .workspace-header-top {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          margin-bottom: 10px;
        }

        .workspace-title {
          font-size: 17px;
          font-weight: 700;
          color: #202223;
          margin: 0 0 4px 0;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .workspace-slug {
          font-family: monospace;
          background: #f1f2f4;
          padding: 2px 7px;
          border-radius: 4px;
          font-size: 11px;
          color: #5c5f62;
          border: 1px solid #e1e3e5;
        }

        .workspace-meta-row {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }

        .meta-pill {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 11px;
          font-weight: 600;
          padding: 3px 9px;
          border-radius: 20px;
          border: 1px solid transparent;
        }

        .meta-pill.themes {
          background: #f1f2f4;
          color: #5c5f62;
          border-color: #e1e3e5;
        }

        .meta-pill.enabled {
          background: #d4edda;
          color: #1a4d1a;
          border-color: #b3dfc0;
        }

        .meta-pill.ai-on {
          background: #fff3cd;
          color: #7a5c00;
          border-color: #ffd966;
        }

        .meta-pill.ai-off {
          background: #f1f2f4;
          color: #8c9196;
          border-color: #e1e3e5;
        }

        /* ── Tabs ── */
        .workspace-tabs {
          display: flex;
          border-bottom: 1px solid #e1e3e5;
          padding: 0 12px;
          background: #ffffff;
          gap: 2px;
        }

        .workspace-tab-btn {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 12px 14px;
          font-size: 13px;
          font-weight: 600;
          color: #6d7175;
          background: transparent;
          border: none;
          border-bottom: 2.5px solid transparent;
          cursor: pointer;
          transition: color 0.15s ease, border-color 0.15s ease;
          white-space: nowrap;
        }

        .workspace-tab-btn:hover {
          color: #202223;
        }

        .workspace-tab-btn.active {
          color: #008060;
          border-bottom-color: #008060;
        }

        .tab-count {
          font-size: 10px;
          font-weight: 700;
          background: #f1f2f4;
          color: #5c5f62;
          padding: 1px 6px;
          border-radius: 10px;
        }

        .workspace-tab-btn.active .tab-count {
          background: #d4edda;
          color: #1a4d1a;
        }

        .workspace-body {
          padding: 20px;
        }

        /* ── Config Section Cards ── */
        .config-card {
          background: #ffffff;
          border: 1px solid #e1e3e5;
          border-radius: 10px;
          margin-bottom: 16px;
          overflow: hidden;
        }

        .config-card:last-child {
          margin-bottom: 0;
        }

        .config-card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 14px 16px;
          background: #fafafb;
          border-bottom: 1px solid #e1e3e5;
        }

        .config-card-title {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 13px;
          font-weight: 700;
          color: #202223;
          margin: 0;
        }

        .config-card-icon {
          width: 28px;
          height: 28px;
          border-radius: 7px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 14px;
          flex-shrink: 0;
        }

        .config-card-icon.blue { background: #e8f0fe; }
        .config-card-icon.green { background: #e3f1df; }
        .config-card-icon.purple { background: #f3e8ff; }
        .config-card-icon.orange { background: #fff3e0; }

        .config-card-body {
          padding: 16px;
        }

        .config-card-desc {
          font-size: 12px;
          color: #6d7175;
          margin: 0 0 14px 0;
          line-height: 1.5;
        }

        /* ── Toggle rows ── */
        .toggle-row {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 0;
          border-bottom: 1px solid #f1f2f4;
        }

        .toggle-row:last-child {
          border-bottom: none;
          padding-bottom: 0;
        }

        .toggle-row:first-child {
          padding-top: 0;
        }

        .toggle-info {
          flex: 1;
        }

        .toggle-label {
          font-size: 13px;
          font-weight: 600;
          color: #202223;
          margin: 0 0 2px 0;
        }

        .toggle-desc {
          font-size: 11px;
          color: #8c9196;
          margin: 0;
          line-height: 1.4;
        }

        /* ── Fields grid ── */
        .fields-grid-2 {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 14px;
        }

        .fields-grid-3 {
          display: grid;
          grid-template-columns: 1fr 1fr 1fr;
          gap: 14px;
        }

        /* ── AI Card ── */
        .ai-card {
          background: #ffffff;
          border: 1px solid #e1e3e5;
          border-radius: 10px;
          overflow: hidden;
        }

        .ai-card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 14px 16px;
          cursor: pointer;
          user-select: none;
          transition: background 0.15s ease;
        }

        .ai-card-header:hover {
          background: #fafafb;
        }

        .ai-card-header-left {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .ai-badge {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 10px;
          font-weight: 700;
          padding: 2px 8px;
          border-radius: 20px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }

        .ai-badge.on {
          background: #fff3cd;
          color: #7a5c00;
          border: 1px solid #ffd966;
        }

        .ai-badge.off {
          background: #f1f2f4;
          color: #8c9196;
          border: 1px solid #e1e3e5;
        }

        .ai-card-body {
          padding: 16px;
          border-top: 1px solid #e1e3e5;
          background: #fffdf5;
        }

        /* ── Visual Catalog Grids ── */
        .themes-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
          gap: 16px;
        }

        .theme-card {
          background: #ffffff;
          border: 1px solid #e1e3e5;
          border-radius: 10px;
          overflow: hidden;
          box-shadow: 0 1px 3px rgba(0,0,0,0.03);
          transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
          display: flex;
          flex-direction: column;
          position: relative;
        }

        .theme-card:hover {
          transform: translateY(-3px);
          border-color: #008060;
          box-shadow: 0 8px 20px rgba(0,0,0,0.07);
        }

        .theme-card-header {
          position: relative;
          height: 110px;
          background: #fafafb;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          border-bottom: 1px solid #e1e3e5;
        }

        .theme-card-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          transition: transform 0.35s ease;
        }

        .theme-card:hover .theme-card-img {
          transform: scale(1.04);
        }

        .theme-card-img-placeholder {
          width: 100%;
          height: 100%;
          background: linear-gradient(135deg, #008060 0%, #004b35 100%);
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-weight: 700;
          font-size: 18px;
        }

        .theme-card-badge {
          position: absolute;
          top: 8px;
          right: 8px;
          padding: 2px 7px;
          border-radius: 10px;
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.5px;
          text-transform: uppercase;
          z-index: 2;
        }

        .theme-card-badge.enabled {
          background: #d4edda;
          color: #1a4d1a;
          border: 1px solid #b3dfc0;
        }

        .theme-card-badge.disabled {
          background: #f1f2f4;
          color: #5c5f62;
          border: 1px solid #e1e3e5;
        }

        .theme-card-body {
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          flex-grow: 1;
        }

        .theme-card-footer {
          padding: 10px 12px;
          border-top: 1px solid #e1e3e5;
          background: #fafafb;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        /* ── Preview Pane ── */
        .preview-pane {
          display: flex;
          flex-direction: column;
          align-items: center;
          padding: 24px 0;
          background: #f6f6f7;
          border-radius: 10px;
          border: 1px solid #e1e3e5;
        }

        .simulated-phone {
          width: 340px;
          background: #ffffff;
          border: 9px solid #1a1a1a;
          border-radius: 30px;
          box-shadow: 0 20px 48px rgba(0,0,0,0.14);
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
          position: relative;
        }

        .phone-notch {
          width: 100px;
          height: 14px;
          background: #1a1a1a;
          border-bottom-left-radius: 10px;
          border-bottom-right-radius: 10px;
          position: absolute;
          top: 0;
          left: 50%;
          transform: translateX(-50%);
          z-index: 10;
        }

        .phone-body {
          padding: 26px 14px 18px 14px;
          height: 460px;
          overflow-y: auto;
          scrollbar-width: none;
        }

        .phone-body::-webkit-scrollbar {
          display: none;
        }

        .sim-pdp-meta {
          font-size: 10px;
          color: #8c9196;
          text-transform: uppercase;
          letter-spacing: 0.8px;
          margin-bottom: 2px;
        }

        .sim-pdp-title {
          font-size: 17px;
          font-weight: 800;
          color: #202223;
          margin: 0 0 4px 0;
        }

        .sim-pdp-price {
          font-size: 14px;
          font-weight: 600;
          color: #5c5f62;
          margin-bottom: 14px;
        }

        /* Simulated Customizer block widget */
        .sim-widget {
          border: 1.5px dashed #008060;
          border-radius: 10px;
          padding: 12px;
          background: #f4fbf9;
          position: relative;
          margin-bottom: 16px;
        }

        .sim-widget-badge {
          position: absolute;
          top: -8px;
          right: 12px;
          background: #008060;
          color: #ffffff;
          font-size: 8px;
          font-weight: 700;
          padding: 1px 5px;
          border-radius: 3px;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }

        .sim-heading {
          font-size: 12px;
          font-weight: 700;
          color: #202223;
          margin: 0 0 8px 0;
        }

        .sim-strip {
          display: flex;
          gap: 6px;
          overflow-x: auto;
          padding-bottom: 4px;
          margin-bottom: 10px;
          scrollbar-width: none;
        }

        .sim-strip::-webkit-scrollbar {
          display: none;
        }

        .sim-chip {
          flex: 0 0 auto;
          width: 48px;
          height: 48px;
          border-radius: 6px;
          border: 2px solid transparent;
          overflow: hidden;
          cursor: pointer;
          position: relative;
          background: #e1e3e5;
          transition: all 0.2s ease;
        }

        .sim-chip:hover {
          transform: scale(1.04);
        }

        .sim-chip.active {
          border-color: #008060;
          box-shadow: 0 0 0 1px #008060;
        }

        .sim-chip-fallback {
          width: 100%;
          height: 100%;
          background: linear-gradient(135deg, #008060 0%, #004b35 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-size: 9px;
          font-weight: 700;
          text-transform: uppercase;
        }

        /* Interactive Popup preview card */
        .sim-popup {
          background: #ffffff;
          border: 1px solid #e1e3e5;
          border-radius: 8px;
          padding: 8px;
          position: relative;
          box-shadow: 0px 4px 12px rgba(0, 0, 0, 0.08);
          margin-bottom: 10px;
          display: flex;
          flex-direction: column;
          align-items: center;
          animation: popupSlideUp 0.15s ease-out;
        }

        .sim-popup-close {
          position: absolute;
          top: 2px;
          right: 5px;
          background: transparent;
          border: none;
          font-size: 12px;
          color: #8c9196;
          cursor: pointer;
          font-weight: bold;
        }

        .sim-popup-img {
          width: 72px;
          height: 72px;
          object-fit: cover;
          border-radius: 4px;
          margin-bottom: 4px;
          border: 1px solid #e1e3e5;
        }

        .sim-popup-label {
          font-size: 10px;
          font-weight: 600;
          color: #202223;
        }

        /* CTA */
        .sim-cta {
          width: 100%;
          background: #202223;
          color: #ffffff;
          border: none;
          border-radius: 6px;
          padding: 10px;
          font-weight: 600;
          font-size: 12px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          cursor: pointer;
          margin-bottom: 10px;
        }

        .sim-trust {
          display: flex;
          justify-content: center;
          gap: 10px;
          font-size: 9px;
          color: #6d7175;
          font-weight: 500;
        }
      ` }} />

      <Form method="post">
        {/* Serialised Categories state for single Form submission */}
        <input type="hidden" name="bundlesJson" value={JSON.stringify(bundles)} />

        <div className="admin-workspace">
          
          {/* SIDEBAR: CATEGORY NAVIGATION PANEL */}
          <div className="sidebar-panel">
            <div className="sidebar-header">
              <p className="sidebar-title">Categories / Products</p>
            </div>

            <div className="category-list">
              {bundles.map((b) => {
                const isActive = b.key === activeBundleKey;
                const emoji = getCategoryEmoji(b.key);
                return (
                  <button
                    key={b.key}
                    type="button"
                    className={`category-item ${isActive ? "active" : ""}`}
                    onClick={() => {
                      if (!isCreating) setActiveBundleKey(b.key);
                    }}
                  >
                    <span className="category-item-label">
                      <span className="category-item-emoji">{emoji}</span>
                      <span>{b.label}</span>
                    </span>
                    <div className="category-item-right">
                      <span className="category-item-badge">{b.themes.length}</span>
                      {b.key !== "name-slip" ? (
                        <button
                          type="button"
                          className="category-item-delete"
                          title="Delete Category"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteBundle(b.key, b.label);
                          }}
                          aria-label={`Delete ${b.label}`}
                        >
                          ×
                        </button>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Inline Creation Trigger Dialog */}
            <div className="sidebar-footer">
              {isCreating ? (
                <div className="create-dialog">
                  <s-stack direction="block" gap="small">
                    <s-text><strong>New Category</strong></s-text>
                    <s-text-field
                      label="Name"
                      value={newTitle}
                      onChange={(e: any) => {
                        const title = e.currentTarget.value;
                        setNewTitle(title);
                        setNewSlug(slugify(title));
                      }}
                      placeholder="e.g. Lunch Box"
                      maxLength={30}
                    />
                    <s-text-field
                      label="Slug Key"
                      value={newSlug}
                      onChange={(e: any) => setNewSlug(slugify(e.currentTarget.value))}
                      placeholder="e.g. lunch-box"
                      maxLength={30}
                    />
                    <div className="create-dialog-actions">
                      <s-button
                        type="button"
                        variant="tertiary"
                        onClick={() => {
                          setIsCreating(false);
                          setNewTitle("");
                          setNewSlug("");
                        }}
                      >
                        Cancel
                      </s-button>
                      <s-button
                        type="button"
                        variant="primary"
                        onClick={handleAddBundle}
                        disabled={!newTitle.trim() || !newSlug.trim()}
                      >
                        Create
                      </s-button>
                    </div>
                  </s-stack>
                </div>
              ) : (
                <button
                  type="button"
                  className="add-category-btn"
                  onClick={() => setIsCreating(true)}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14"/>
                  </svg>
                  Add Category Bundle
                </button>
              )}
            </div>
          </div>

          {/* MAIN COLUMN: WORKSPACE CONTAINER FOR THE SELECTED CATEGORY */}
          <div className="workspace-panel">
            <div className="workspace-header">
              <div className="workspace-header-top">
                <div>
                  <h2 className="workspace-title">
                    <span>{getCategoryEmoji(activeBundle.key)}</span>
                    <span>{activeBundle.label} Workspace</span>
                  </h2>
                  <span className="workspace-slug">{activeBundle.key}</span>
                </div>
              </div>
              <div className="workspace-meta-row">
                <span className="meta-pill themes">
                  🎨 {activeBundle.themes.length} theme{activeBundle.themes.length !== 1 ? "s" : ""}
                </span>
                {enabledCount > 0 && (
                  <span className="meta-pill enabled">
                    ✓ {enabledCount} live
                  </span>
                )}
                <span className={`meta-pill ${activeBundle.aiEnabled ? "ai-on" : "ai-off"}`}>
                  {activeBundle.aiEnabled ? "✨ AI on" : "AI off"}
                </span>
              </div>
            </div>

            {/* Visual Navigation Tabs within Selected Category */}
            <div className="workspace-tabs">
              <button
                type="button"
                className={`workspace-tab-btn ${activeSubTab === "general" ? "active" : ""}`}
                onClick={() => setActiveSubTab("general")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/></svg>
                Configurations
              </button>
              <button
                type="button"
                className={`workspace-tab-btn ${activeSubTab === "themes" ? "active" : ""}`}
                onClick={() => setActiveSubTab("themes")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="10.5" r="2.5"/><circle cx="8.5" cy="7.5" r="2.5"/><circle cx="6.5" cy="12.5" r="2.5"/><path d="M12 20v-8.5a4.5 4.5 0 0 0-4.5-4.5H6"/></svg>
                Theme Catalog
                <span className="tab-count">{activeBundle.themes.length}</span>
              </button>
              <button
                type="button"
                className={`workspace-tab-btn ${activeSubTab === "preview" ? "active" : ""}`}
                onClick={() => setActiveSubTab("preview")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
                Live Simulator
              </button>
            </div>

            <div className="workspace-body">
              
              {/* SUB TAB 1: WORKSPACE CONFIGS */}
              <div style={{ display: activeSubTab === "general" ? "block" : "none" }}>

                {/* Card 1: Personalisation Flow */}
                <div className="config-card">
                  <div className="config-card-header">
                    <h3 className="config-card-title">
                      <span className="config-card-icon blue">📋</span>
                      Personalisation Flow Steps
                    </h3>
                  </div>
                  <div className="config-card-body">
                    <p className="config-card-desc">
                      Toggle which guide panels customers see in the storefront widget for this category.
                    </p>
                    <div className="toggle-row">
                      <div className="toggle-info">
                        <p className="toggle-label">Show 'How it works' guidelines</p>
                        <p className="toggle-desc">Concise onboarding steps displaying how personalization fits.</p>
                      </div>
                      <s-switch
                        checked={activeBundle.showHowItWorks}
                        onChange={(e: any) => updateActiveBundle({ showHowItWorks: e.currentTarget.checked })}
                      />
                    </div>
                    <div className="toggle-row">
                      <div className="toggle-info">
                        <p className="toggle-label">Show 'Photo upload guidelines'</p>
                        <p className="toggle-desc">Comparative 6-photo panel detailing lighting, distance, and blurry filters.</p>
                      </div>
                      <s-switch
                        checked={activeBundle.showPhotoTips}
                        onChange={(e: any) => updateActiveBundle({ showPhotoTips: e.currentTarget.checked })}
                      />
                    </div>
                    <div className="toggle-row">
                      <div className="toggle-info">
                        <p className="toggle-label">Enforce photo attachment mandate</p>
                        <p className="toggle-desc">Blocks order placement unless a child photo is successfully attached.</p>
                      </div>
                      <s-switch
                        checked={activeBundle.requirePhoto}
                        onChange={(e: any) => updateActiveBundle({ requirePhoto: e.currentTarget.checked })}
                      />
                    </div>
                  </div>
                </div>

                {/* Card 2: CTA & Labels */}
                <div className="config-card">
                  <div className="config-card-header">
                    <h3 className="config-card-title">
                      <span className="config-card-icon green">✏️</span>
                      CTA Copy, Field Labels &amp; Limits
                    </h3>
                  </div>
                  <div className="config-card-body">
                    <div className="fields-grid-3">
                      <s-text-field
                        label="Order button CTA text"
                        value={activeBundle.buttonLabel}
                        onChange={(e: any) => updateActiveBundle({ buttonLabel: e.currentTarget.value })}
                        maxLength={60}
                      />
                      <s-text-field
                        label="Name textfield input label"
                        value={activeBundle.nameLabel}
                        onChange={(e: any) => updateActiveBundle({ nameLabel: e.currentTarget.value })}
                        maxLength={60}
                      />
                      <s-number-field
                        label="Max themes a user can choose"
                        value={String(activeBundle.maxThemes)}
                        onChange={(e: any) => updateActiveBundle({ maxThemes: Number(e.currentTarget.value) })}
                        min={1}
                        max={10}
                        step={1}
                      />
                    </div>
                  </div>
                </div>

                {/* Card 3: AI Cartoonization — collapsible */}
                <div className="ai-card">
                  <div
                    className="ai-card-header"
                    onClick={() => {
                      if (!activeBundle.aiEnabled) {
                        updateActiveBundle({ aiEnabled: true });
                      }
                    }}
                    style={{ cursor: activeBundle.aiEnabled ? "default" : "pointer" }}
                  >
                    <div className="ai-card-header-left">
                      <span style={{ fontSize: 20 }}>🎨</span>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "#202223" }}>AI Photo Cartoonization (Kie.ai)</div>
                        <div style={{ fontSize: 11, color: "#6d7175", marginTop: 2 }}>
                          Automatic high-fidelity cartoon transformation for uploaded photos.
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className={`ai-badge ${activeBundle.aiEnabled ? "on" : "off"}`}>
                        {activeBundle.aiEnabled ? "✨ Enabled" : "Disabled"}
                      </span>
                      <s-switch
                        checked={activeBundle.aiEnabled || false}
                        onChange={(e: any) => updateActiveBundle({ aiEnabled: e.currentTarget.checked })}
                      />
                    </div>
                  </div>

                  {activeBundle.aiEnabled ? (
                    <div className="ai-card-body">
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 16 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <label style={{ fontSize: 13, fontWeight: 600, color: "#202223" }}>AI Cartoonization System Prompt</label>
                          {(() => {
                            const val = (activeBundle.aiSystemPrompt || "").trim();
                            if (!val) return null;
                            if (val.startsWith("{") || val.startsWith("[")) {
                              try {
                                JSON.parse(val);
                                return (
                                  <span style={{ fontSize: 11, fontWeight: 600, color: "#008060", background: "#e3f5ef", borderRadius: 4, padding: "2px 7px" }}>
                                    ✓ Valid JSON
                                  </span>
                                );
                              } catch {
                                return (
                                  <span style={{ fontSize: 11, fontWeight: 600, color: "#d72c0d", background: "#fdf0ed", borderRadius: 4, padding: "2px 7px" }}>
                                    ✗ Invalid JSON
                                  </span>
                                );
                              }
                            }
                            return null;
                          })()}
                        </div>
                            <textarea
                              style={{
                                width: "100%",
                                minHeight: "120px",
                                padding: "8px 12px",
                                borderRadius: "8px",
                                border: (() => {
                                  const val = (activeBundle.aiSystemPrompt || "").trim();
                                  if (val.startsWith("{") || val.startsWith("[")) {
                                    try { JSON.parse(val); return "1px solid #008060"; } catch { return "1px solid #d72c0d"; }
                                  }
                                  return "1px solid #babfc3";
                                })(),
                                fontFamily: (activeBundle.aiSystemPrompt || "").trim().startsWith("{") || (activeBundle.aiSystemPrompt || "").trim().startsWith("[") ? "monospace" : "inherit",
                                fontSize: "13px",
                                color: "#202223",
                                boxSizing: "border-box",
                                outline: "none",
                                resize: "vertical",
                                transition: "border-color 0.2s ease"
                              }}
                              value={activeBundle.aiSystemPrompt || ""}
                              onChange={(e: any) => updateActiveBundle({ aiSystemPrompt: e.currentTarget.value })}
                              placeholder={`Plain text:\ne.g. Convert this child photo into a cartoon avatar with a cute, bright look.\n\nJSON format:\n{\n  "prompt": "Convert this child photo into a Pixar-style cartoon",\n  "style": "pixar_3d",\n  "negative_prompt": "blurry, low quality"\n}`}
                            />
                            {(() => {
                              const SUPPORTED_PARAMS = ["{{name}}", "{{school}}", "{{standard}}", "{{rollNo}}", "{{themeLabel}}"];
                              const promptVal = (activeBundle.aiSystemPrompt || "").trim();
                              let scanText = promptVal;
                              if (promptVal.startsWith("{") || promptVal.startsWith("[")) {
                                try { JSON.parse(promptVal); scanText = promptVal; } catch { scanText = promptVal; }
                              }
                              const usedParams = SUPPORTED_PARAMS.filter((p) => scanText.includes(p));
                              const missingParams = SUPPORTED_PARAMS.filter((p) => !scanText.includes(p));
                              return (
                                <div style={{ fontSize: 11, color: "#6d7175" }}>
                                  <span>Supports <strong>plain text</strong> or <strong>JSON format</strong> for advanced control (fields like <code>style</code>, <code>negative_prompt</code>, <code>aspect_ratio</code>, etc.).</span>
                                  <div style={{ marginTop: 6 }}>
                                    <span style={{ marginRight: 4 }}>Parameters:</span>
                                    {SUPPORTED_PARAMS.map((param, pi) => {
                                      const isUsed = usedParams.includes(param);
                                      return (
                                        <span key={param}>
                                          <code style={{
                                            background: isUsed ? "#e3f5ef" : "#f1f2f4",
                                            color: isUsed ? "#008060" : "#5c5f62",
                                            padding: "0 3px",
                                            borderRadius: 3,
                                            fontWeight: isUsed ? 700 : 400,
                                            border: isUsed ? "1px solid #b3e0d0" : "1px solid transparent",
                                          }}>{param}</code>
                                          {pi < SUPPORTED_PARAMS.length - 1 && <span style={{ marginRight: 3 }}>,</span>}
                                        </span>
                                      );
                                    })}
                                  </div>
                                  {promptVal && missingParams.length > 0 && (
                                    <div style={{ marginTop: 5, color: "#b98900", fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>
                                      <span>⚠️</span>
                                      <span>Please add the Supporting parameter{missingParams.length > 1 ? "s" : ""}: {missingParams.map((p) => (
                                        <code key={p} style={{ background: "#fdf0c0", color: "#7a5c00", padding: "0 3px", borderRadius: 3, marginLeft: 3 }}>{p}</code>
                                      ))}</span>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12 }}>
                            <label style={{ fontSize: 13, fontWeight: 600, color: "#202223" }}>Select AI Generation Model</label>
                            <select
                              style={{
                                width: "100%",
                                padding: "8px 12px",
                                borderRadius: "8px",
                                border: "1px solid #babfc3",
                                fontFamily: "inherit",
                                fontSize: "13px",
                                color: "#202223",
                                backgroundColor: "#ffffff",
                                outline: "none",
                                cursor: "pointer"
                              }}
                              value={activeBundle.aiModel || "gpt-image-2-image-to-image"}
                              onChange={(e: any) => updateActiveBundle({ aiModel: e.currentTarget.value })}
                            >
                              <option value="gpt-image-2-image-to-image">Image-to-Image (gpt-image-2-image-to-image)</option>
                              <option value="gpt-image-2-text-to-image">Text-to-Image (gpt-image-2-text-to-image)</option>
                            </select>
                            <span style={{ fontSize: 11, color: "#6d7175" }}>
                              <strong>Image-to-Image</strong> cartoonizes the uploaded photo. <strong>Text-to-Image</strong> generates a fresh illustration from scratch based purely on the prompt (no photo upload required).
                            </span>
                          </div>
                    </div>
                  ) : null}
                  </div>
                </div>
              </div>

              {/* SUB TAB 2: THEME CATALOG GRID */}
              <div style={{ display: activeSubTab === "themes" ? "block" : "none" }}>
                <div style={{ marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <p style={{ margin: 0, fontSize: 13, color: "#6d7175" }}>
                    Manage design theme chips. Upload artwork to{" "}
                    <a href="shopify://admin/content/files" target="_blank" rel="noopener noreferrer" style={{ color: "#008060" }}>Shopify Files</a>{" "}
                    and paste the secure HTTPS CDN links below.
                  </p>
                </div>

                  <div className="themes-grid">
                    {activeBundle.themes.map((t, idx) => {
                      const initials = t.label ? t.label.trim().slice(0, 2) : (t.key ? t.key.slice(0, 2) : "?");
                      return (
                        <div className="theme-card" key={idx}>
                          <div className={`theme-card-badge ${t.enabled ? "enabled" : "disabled"}`}>
                            {t.enabled ? "Live" : "Inactive"}
                          </div>

                          <div className="theme-card-header">
                            {t.imageUrl ? (
                              <img className="theme-card-img" src={t.imageUrl} alt={t.label || "Theme cover"} loading="lazy" />
                            ) : (
                              <div className="theme-card-img-placeholder">
                                <span style={{ fontSize: 20, marginBottom: 2 }}>{initials}</span>
                                <span style={{ fontSize: 9, opacity: 0.8, fontWeight: 500 }}>Artwork Empty</span>
                              </div>
                            )}
                          </div>

                          <div className="theme-card-body">
                            <s-text-field
                              label="Friendly Name"
                              value={t.label}
                              onChange={(e: any) => {
                                const val = e.currentTarget.value;
                                updateTheme(idx, {
                                  label: val,
                                  key: t.key ? t.key : slugify(val),
                                });
                              }}
                              maxLength={40}
                              placeholder="e.g. Classic Vintage"
                            />
                            <s-text-field
                              label="System Key (slug)"
                              value={t.key}
                              onChange={(e: any) => updateTheme(idx, { key: slugify(e.currentTarget.value) })}
                              maxLength={40}
                              placeholder="e.g. classic-vintage"
                            />
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              <label style={{ fontSize: 12, fontWeight: 600, color: "#202223" }}>Image CDN URL (HTTPS)</label>
                              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                <input
                                  type="url"
                                  value={t.imageUrl}
                                  onChange={(e: any) => updateTheme(idx, { imageUrl: e.currentTarget.value.trim() })}
                                  placeholder="https://cdn.shopify.com/..."
                                  style={{
                                    flex: 1,
                                    padding: "7px 10px",
                                    borderRadius: 6,
                                    border: t.imageUrl && !/^https:\/\//i.test(t.imageUrl) ? "1px solid #d72c0d" : "1px solid #babfc3",
                                    fontSize: 12,
                                    color: "#202223",
                                    outline: "none",
                                    background: "#fafafb",
                                    boxSizing: "border-box" as const,
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => openFilePicker(idx)}
                                  title="Browse Shopify Files"
                                  style={{
                                    flexShrink: 0,
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 5,
                                    padding: "7px 11px",
                                    borderRadius: 6,
                                    border: "1px solid #babfc3",
                                    background: "#ffffff",
                                    color: "#202223",
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: "pointer",
                                    whiteSpace: "nowrap" as const,
                                    transition: "all 0.15s ease",
                                  }}
                                  onMouseEnter={(e: any) => { e.currentTarget.style.background = "#f1f2f4"; e.currentTarget.style.borderColor = "#008060"; }}
                                  onMouseLeave={(e: any) => { e.currentTarget.style.background = "#ffffff"; e.currentTarget.style.borderColor = "#babfc3"; }}
                                >
                                  <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                                    <rect x="2" y="4" width="16" height="12" rx="2" stroke="#5c5f62" strokeWidth="1.5"/>
                                    <circle cx="7" cy="9" r="1.5" fill="#5c5f62"/>
                                    <path d="M2 14l4-4 3 3 3-3 6 6" stroke="#5c5f62" strokeWidth="1.5" strokeLinejoin="round"/>
                                  </svg>
                                  Browse
                                </button>
                              </div>
                              {t.imageUrl && !/^https:\/\//i.test(t.imageUrl) && (
                                <span style={{ fontSize: 10, color: "#d72c0d" }}>URL must start with https://</span>
                              )}
                            </div>

                            {/* Per-theme AI Cartoonization Prompt */}
                            {activeBundle.aiEnabled && (
                              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                <label style={{ fontSize: 12, fontWeight: 600, color: "#202223", display: "flex", alignItems: "center", gap: 6 }}>
                                  <span>🎨</span> AI Prompt
                                  <span style={{ fontSize: 10, fontWeight: 400, color: "#6d7175", background: "#f1f2f4", padding: "1px 6px", borderRadius: 4 }}>
                                    overrides category prompt
                                  </span>
                                </label>
                                {(() => {
                                  const val = (t.aiPrompt || "").trim();
                                  if (!val) return null;
                                  if (val.startsWith("{") || val.startsWith("[")) {
                                    try {
                                      JSON.parse(val);
                                      return <span style={{ fontSize: 10, color: "#008060", fontWeight: 600 }}>✓ Valid JSON prompt</span>;
                                    } catch {
                                      return <span style={{ fontSize: 10, color: "#d72c0d", fontWeight: 600 }}>✗ Invalid JSON — check syntax</span>;
                                    }
                                  }
                                  return <span style={{ fontSize: 10, color: "#6d7175" }}>Plain text prompt</span>;
                                })()}
                                <textarea
                                  rows={5}
                                  style={{
                                    width: "100%",
                                    padding: "8px 10px",
                                    borderRadius: "6px",
                                    border: (() => {
                                      const val = (t.aiPrompt || "").trim();
                                      if (val.startsWith("{") || val.startsWith("[")) {
                                        try { JSON.parse(val); return "1px solid #008060"; } catch { return "1px solid #d72c0d"; }
                                      }
                                      return "1px solid #babfc3";
                                    })(),
                                    fontFamily: (t.aiPrompt || "").trim().startsWith("{") ? "monospace" : "inherit",
                                    fontSize: "12px",
                                    color: "#202223",
                                    resize: "vertical",
                                    outline: "none",
                                    boxSizing: "border-box",
                                    transition: "border-color 0.2s ease",
                                    background: "#fafafb",
                                  }}
                                  value={t.aiPrompt || ""}
                                  onChange={(e: any) => updateTheme(idx, { aiPrompt: e.currentTarget.value })}
                                  placeholder={`Leave empty to use category prompt.\n\nJSON format:\n{\n  "prompt": "Convert this child photo into a {{themeLabel}} cartoon...",\n  "aspect_ratio": "16:9",\n  "resolution": "1024x576"\n}`}
                                />
                                {(() => {
                                  const SUPPORTED_PARAMS = ["{{name}}", "{{school}}", "{{standard}}", "{{rollNo}}", "{{themeLabel}}"];
                                  const promptVal = (t.aiPrompt || "").trim();
                                  // Determine the text to scan: if valid JSON, scan the whole JSON string; otherwise scan plain text
                                  let scanText = promptVal;
                                  if (promptVal.startsWith("{") || promptVal.startsWith("[")) {
                                    try { JSON.parse(promptVal); scanText = promptVal; } catch { scanText = promptVal; }
                                  }
                                  const usedParams = SUPPORTED_PARAMS.filter((p) => scanText.includes(p));
                                  const missingParams = SUPPORTED_PARAMS.filter((p) => !scanText.includes(p));
                                  return (
                                    <div style={{ fontSize: 10, color: "#6d7175", margin: 0 }}>
                                      <span style={{ marginRight: 4 }}>Supports</span>
                                      {SUPPORTED_PARAMS.map((param, pi) => {
                                        const isUsed = usedParams.includes(param);
                                        return (
                                          <span key={param}>
                                            <code style={{
                                              background: isUsed ? "#e3f5ef" : "#f1f2f4",
                                              color: isUsed ? "#008060" : "#5c5f62",
                                              padding: "0 3px",
                                              borderRadius: 3,
                                              fontWeight: isUsed ? 700 : 400,
                                              border: isUsed ? "1px solid #b3e0d0" : "1px solid transparent",
                                            }}>{param}</code>
                                            {pi < SUPPORTED_PARAMS.length - 1 && <span style={{ marginRight: 3 }}>,</span>}
                                          </span>
                                        );
                                      })}
                                      {promptVal && missingParams.length > 0 && (
                                        <div style={{ marginTop: 4, color: "#b98900", fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>
                                          <span>⚠️</span>
                                          <span>Please add the Supporting parameter{missingParams.length > 1 ? "s" : ""}: {missingParams.map((p) => (
                                            <code key={p} style={{ background: "#fdf0c0", color: "#7a5c00", padding: "0 3px", borderRadius: 3, marginLeft: 3 }}>{p}</code>
                                          ))}</span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                            )}
                          </div>

                          <div className="theme-card-footer">
                            <s-switch
                              label={t.enabled ? "Active" : "Paused"}
                              checked={t.enabled}
                              onChange={(e: any) => updateTheme(idx, { enabled: e.currentTarget.checked })}
                            />
                            <s-button
                              type="button"
                              variant="tertiary"
                              tone="critical"
                              onClick={() => removeTheme(idx)}
                            >
                              Delete
                            </s-button>
                          </div>
                        </div>
                      );
                    })}

                    {/* Add Theme Card inside category */}
                    <div 
                      className="theme-card" 
                      onClick={addTheme} 
                      style={{ 
                        cursor: "pointer", 
                        borderStyle: "dashed", 
                        borderColor: "#008060",
                        minHeight: "330px", 
                        justifyContent: "center", 
                        alignItems: "center", 
                        background: "#f4fbf9",
                        boxShadow: "none"
                      }}
                    >
                      <s-stack direction="block" gap="base" alignItems="center">
                        <div style={{ 
                          width: 48, 
                          height: 48, 
                          borderRadius: "50%", 
                          background: "#e3f1df", 
                          display: "flex", 
                          alignItems: "center", 
                          justifyContent: "center" 
                        }}>
                          <svg viewBox="0 0 24 24" width="24" height="24" style={{ color: "#008060" }}>
                            <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
                          </svg>
                        </div>
                        <div style={{ textAlign: "center" }}>
                          <s-text><strong>Add Theme Card</strong></s-text>
                          <div style={{ fontSize: 11, color: "#5c5f62", marginTop: 2 }}>Add design chip inside {activeBundle.label}</div>
                        </div>
                      </s-stack>
                    </div>
                  </div>
              </div>

              {/* SUB TAB 3: LIVE PREVIEW SIMULATOR */}
              <div style={{ display: activeSubTab === "preview" ? "block" : "none" }}>
                <div className="preview-pane">
                  <div className="simulated-phone">
                    <div className="phone-notch" />
                    
                    <div className="phone-body">
                      <div className="sim-pdp-meta">Themeprov2 Custom Store</div>
                      <h1 className="sim-pdp-title">{activeBundle.label} Portrait Gift</h1>
                      <div className="sim-pdp-price">$39.99 USD</div>

                      {/* Customizer App Block Widget Mockup */}
                      <div className="sim-widget">
                        <div className="sim-widget-badge">Customizer Block</div>
                        <h2 className="sim-heading">Choose Upto {activeBundle.maxThemes} Theme</h2>

                        {enabledThemes.length > 0 ? (
                          <div className="sim-strip" role="list">
                            {enabledThemes.map((theme, i) => {
                              const initials = theme.label ? theme.label.trim().slice(0, 2) : "?";
                              const isActive = activePreviewTheme?.key === theme.key;
                              return (
                                <div 
                                  className={`sim-chip ${isActive ? "active" : ""}`}
                                  key={theme.key || i}
                                  role="listitem"
                                  title={theme.label}
                                  onClick={() => {
                                    if (isActive) setActivePreviewTheme(null);
                                    else setActivePreviewTheme(theme);
                                  }}
                                >
                                  {theme.imageUrl ? (
                                    <img src={theme.imageUrl} alt={theme.label} />
                                  ) : (
                                    <div className="sim-chip-fallback">{initials}</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div style={{ padding: "8px", color: "#8c9196", fontSize: 10, textAlign: "center", border: "1px dashed #e1e3e5", borderRadius: 6, marginBottom: 10 }}>
                            ⚠️ No active themes configured. Go to Catalog to add or activate theme cards.
                          </div>
                        )}

                        {activePreviewTheme ? (
                          <div className="sim-popup" role="dialog">
                            <button type="button" className="sim-popup-close" onClick={() => setActivePreviewTheme(null)}>×</button>
                            {activePreviewTheme.imageUrl ? (
                              <img className="sim-popup-img" src={activePreviewTheme.imageUrl} alt={activePreviewTheme.label} width="72" height="72" />
                            ) : (
                              <div style={{ width: 72, height: 72, display: "flex", alignItems: "center", justifyContent: "center", background: "#f1f2f4", borderRadius: 4, marginBottom: 4, fontSize: 9, color: "#8c9196" }}>No Image</div>
                            )}
                            <div className="sim-popup-label">{activePreviewTheme.label || "Unnamed Theme"}</div>
                          </div>
                        ) : null}

                        <button type="button" className="sim-cta">
                          <span>{activeBundle.buttonLabel || "PLACE YOUR ORDER"}</span>
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M5 12h14M13 6l6 6-6 6"/>
                          </svg>
                        </button>

                        <div className="sim-trust">
                          <span>✓ Durable</span>
                          <span>✓ Waterproof</span>
                          <span>✓ Tear Free</span>
                        </div>
                      </div>

                      <div style={{ marginTop: 20, borderTop: "1px solid #e1e3e5", paddingTop: 12 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6 }}>Variant Context Instructions</div>
                        <p style={{ fontSize: 10, color: "#6d7175", lineHeight: 1.4, margin: 0 }}>
                          Configure the block settings in your theme editor to pass the key <strong>{activeBundle.key}</strong>. 
                          The customizer will automatically load this dynamic setup!
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

        {/* SAVE BUTTON */}
        <div style={{ marginTop: 20, display: "flex", justifyContent: "flex-end" }}>
          <s-button
            type="submit"
            variant="primary"
            {...(isSaving ? { loading: true } : {})}
          >
            {isSaving ? "Saving..." : "Save settings"}
          </s-button>
        </div>

      </Form>

      {/* ── Shopify File Picker Modal ── */}
      {filePickerOpen && (
        <div
          style={{
            position: "fixed", inset: 0, zIndex: 9999,
            background: "rgba(0,0,0,0.45)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: 16,
          }}
          onClick={(e: any) => { if (e.target === e.currentTarget) setFilePickerOpen(false); }}
        >
          <div style={{
            background: "#ffffff",
            borderRadius: 12,
            width: "100%",
            maxWidth: 780,
            maxHeight: "85vh",
            display: "flex",
            flexDirection: "column",
            boxShadow: "0 20px 60px rgba(0,0,0,0.18)",
            overflow: "hidden",
          }}>
            {/* Modal Header */}
            <div style={{
              padding: "16px 20px",
              borderBottom: "1px solid #e1e3e5",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              background: "#fafafb",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect x="2" y="4" width="16" height="12" rx="2" stroke="#008060" strokeWidth="1.5"/>
                  <circle cx="7" cy="9" r="1.5" fill="#008060"/>
                  <path d="M2 14l4-4 3 3 3-3 6 6" stroke="#008060" strokeWidth="1.5" strokeLinejoin="round"/>
                </svg>
                <span style={{ fontSize: 15, fontWeight: 700, color: "#202223" }}>Shopify Files — Pick an Image</span>
              </div>
              <button
                type="button"
                onClick={() => setFilePickerOpen(false)}
                style={{
                  background: "transparent", border: "none", cursor: "pointer",
                  color: "#5c5f62", fontSize: 20, lineHeight: 1, padding: "2px 6px",
                  borderRadius: 4,
                }}
                aria-label="Close file picker"
              >×</button>
            </div>

            {/* Search Bar */}
            <div style={{ padding: "12px 20px", borderBottom: "1px solid #e1e3e5" }}>
              <div style={{ position: "relative" }}>
                <svg
                  width="14" height="14" viewBox="0 0 20 20" fill="none"
                  style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}
                  aria-hidden="true"
                >
                  <circle cx="8.5" cy="8.5" r="5.5" stroke="#8c9196" strokeWidth="1.5"/>
                  <path d="M13 13l4 4" stroke="#8c9196" strokeWidth="1.5" strokeLinecap="round"/>
                </svg>
                <input
                  type="text"
                  value={filePickerSearch}
                  onChange={(e: any) => handleFilePickerSearch(e.currentTarget.value)}
                  placeholder="Search by filename..."
                  style={{
                    width: "100%",
                    padding: "8px 10px 8px 32px",
                    borderRadius: 6,
                    border: "1px solid #babfc3",
                    fontSize: 13,
                    color: "#202223",
                    outline: "none",
                    boxSizing: "border-box" as const,
                    background: "#ffffff",
                  }}
                  autoFocus
                />
              </div>
              <p style={{ margin: "6px 0 0", fontSize: 11, color: "#8c9196" }}>
                Showing images from your Shopify Files. Upload new images via{" "}
                <a
                  href="https://admin.shopify.com/content/files"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "#008060", textDecoration: "underline" }}
                >
                  Content → Files
                </a>{" "}
                then come back here.
              </p>
            </div>

            {/* Image Grid */}
            <div style={{ flex: 1, overflowY: "auto", padding: 20 }}>
              {filePickerLoading && filePickerImages.length === 0 ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "40px 0", gap: 12, color: "#8c9196" }}>
                  <div style={{
                    width: 28, height: 28, border: "3px solid #e1e3e5",
                    borderTopColor: "#008060", borderRadius: "50%",
                    animation: "spin 0.7s linear infinite",
                  }} />
                  <span style={{ fontSize: 13 }}>Loading images...</span>
                </div>
              ) : filePickerError ? (
                <div style={{ textAlign: "center", padding: "40px 0", color: "#d72c0d", fontSize: 13 }}>
                  <div style={{ fontSize: 24, marginBottom: 8 }}>⚠️</div>
                  <div style={{ fontWeight: 600 }}>Failed to load files</div>
                  <div style={{ color: "#5c5f62", marginTop: 4 }}>{filePickerError}</div>
                  <button
                    type="button"
                    onClick={() => fetchFiles(null, filePickerSearch)}
                    style={{
                      marginTop: 12, padding: "6px 14px", borderRadius: 6,
                      border: "1px solid #babfc3", background: "#ffffff",
                      cursor: "pointer", fontSize: 12, fontWeight: 600,
                    }}
                  >
                    Retry
                  </button>
                </div>
              ) : filePickerImages.length === 0 ? (
                <div style={{ textAlign: "center", padding: "40px 0", color: "#8c9196", fontSize: 13 }}>
                  <div style={{ fontSize: 32, marginBottom: 8 }}>🖼️</div>
                  <div style={{ fontWeight: 600 }}>No images found</div>
                  {filePickerSearch && <div style={{ marginTop: 4 }}>Try a different search term</div>}
                </div>
              ) : (
                <>
                  <div style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))",
                    gap: 10,
                  }}>
                    {filePickerImages.map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => handleFilePickerSelect(img.url)}
                        title={img.alt || img.url}
                        style={{
                          border: "2px solid #e1e3e5",
                          borderRadius: 8,
                          background: "#fafafb",
                          cursor: "pointer",
                          padding: 0,
                          overflow: "hidden",
                          display: "flex",
                          flexDirection: "column",
                          transition: "all 0.15s ease",
                          textAlign: "left",
                        }}
                        onMouseEnter={(e: any) => {
                          e.currentTarget.style.borderColor = "#008060";
                          e.currentTarget.style.boxShadow = "0 4px 12px rgba(0,128,96,0.15)";
                          e.currentTarget.style.transform = "translateY(-2px)";
                        }}
                        onMouseLeave={(e: any) => {
                          e.currentTarget.style.borderColor = "#e1e3e5";
                          e.currentTarget.style.boxShadow = "none";
                          e.currentTarget.style.transform = "translateY(0)";
                        }}
                      >
                        <div style={{
                          width: "100%",
                          aspectRatio: "1",
                          background: "#f1f2f4",
                          overflow: "hidden",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}>
                          <img
                            src={img.url}
                            alt={img.alt || ""}
                            loading="lazy"
                            style={{ width: "100%", height: "100%", objectFit: "cover" }}
                          />
                        </div>
                        {img.alt && (
                          <div style={{
                            padding: "4px 6px",
                            fontSize: 10,
                            color: "#5c5f62",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            borderTop: "1px solid #e1e3e5",
                            background: "#ffffff",
                          }}>
                            {img.alt}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>

                  {/* Load More */}
                  {filePickerHasMore && (
                    <div style={{ textAlign: "center", marginTop: 16 }}>
                      <button
                        type="button"
                        onClick={() => fetchFiles(filePickerCursor, filePickerSearch)}
                        disabled={filePickerLoading}
                        style={{
                          padding: "8px 20px",
                          borderRadius: 6,
                          border: "1px solid #babfc3",
                          background: filePickerLoading ? "#f1f2f4" : "#ffffff",
                          cursor: filePickerLoading ? "not-allowed" : "pointer",
                          fontSize: 12,
                          fontWeight: 600,
                          color: "#202223",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        {filePickerLoading ? (
                          <>
                            <div style={{
                              width: 12, height: 12, border: "2px solid #e1e3e5",
                              borderTopColor: "#008060", borderRadius: "50%",
                              animation: "spin 0.7s linear infinite",
                            }} />
                            Loading...
                          </>
                        ) : "Load more images"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div style={{
              padding: "12px 20px",
              borderTop: "1px solid #e1e3e5",
              background: "#fafafb",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}>
              <span style={{ fontSize: 11, color: "#8c9196" }}>
                {filePickerImages.length > 0 && `${filePickerImages.length} image${filePickerImages.length !== 1 ? "s" : ""} loaded`}
              </span>
              <button
                type="button"
                onClick={() => setFilePickerOpen(false)}
                style={{
                  padding: "7px 16px", borderRadius: 6,
                  border: "1px solid #babfc3", background: "#ffffff",
                  cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#202223",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spinner keyframe */}
      <style dangerouslySetInnerHTML={{ __html: `@keyframes spin { to { transform: rotate(360deg); } }` }} />

    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
