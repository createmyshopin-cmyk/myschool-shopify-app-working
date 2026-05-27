/**
 * TADA Personalisation Summary — checkout + thank-you UI extension.
 *
 * Targets:
 *   - purchase.checkout.cart-line-item.render-after  (Plus only)
 *   - purchase.thank-you.cart-line-item.render-after  (any plan)
 *
 * Each target runs once per cart line. Reads the line's `attributes`
 * (Storefront API name for what the AJAX cart calls "line item properties")
 * and renders the personalisation fields the customer entered in the
 * storefront customizer modal.
 *
 * Why this exists: the new Shopify checkout / thank-you pages do not auto-
 * render custom line item properties. Without this extension the customer
 * sees only the product title + price post-purchase, even though the data
 * is correctly attached to the line.
 *
 * Note: the customer-account/order-status target uses a different SDK module
 * (./customer-account), so it lives in OrderStatus.tsx alongside this file.
 */

import {
  reactExtension,
  useCartLineTarget,
  BlockStack,
  InlineStack,
  Text,
  Image,
} from "@shopify/ui-extensions-react/checkout";

// Visible attribute keys we know about, in render order. Must match the keys
// the storefront widget writes in customizer.js. Underscore-prefixed keys
// (_pid, _token) are intentionally ignored — those are merchant-only join
// keys and Shopify already hides them in checkout.
const VISIBLE_KEYS = [
  "Theme",
  "Name",
  "School",
  "Standard",
  "Roll No",
  "Also Picked",
] as const;

const PHOTO_KEY = "Photo";

function Personalisation() {
  const line = useCartLineTarget();
  const attrs = line?.attributes ?? [];

  const map = new Map<string, string>();
  for (const a of attrs) {
    if (!a || !a.key || a.value == null) continue;
    const v = String(a.value).trim();
    if (!v) continue;
    map.set(a.key, v);
  }

  const hasAny =
    VISIBLE_KEYS.some((k) => map.has(k)) || map.has(PHOTO_KEY);
  if (!hasAny) return null;

  const photo = map.get(PHOTO_KEY);

  return (
    <BlockStack
      spacing="tight"
      padding="tight"
      border="base"
      cornerRadius="base"
    >
      <Text size="small" emphasis="bold">
        Personalisation
      </Text>

      <BlockStack spacing="extraTight">
        {VISIBLE_KEYS.map((key) => {
          const value = map.get(key);
          if (!value) return null;
          return (
            <InlineStack key={key} spacing="tight" blockAlignment="center">
              <Text size="small" appearance="subdued">
                {key}:
              </Text>
              <Text size="small">{value}</Text>
            </InlineStack>
          );
        })}
      </BlockStack>

      {photo ? (
        <InlineStack spacing="tight" blockAlignment="center">
          <Image source={photo} accessibilityDescription="Customer photo" />
        </InlineStack>
      ) : null}
    </BlockStack>
  );
}

export const checkout = reactExtension(
  "purchase.checkout.cart-line-item.render-after",
  () => <Personalisation />,
);

export const thankYou = reactExtension(
  "purchase.thank-you.cart-line-item.render-after",
  () => <Personalisation />,
);

export default checkout;
