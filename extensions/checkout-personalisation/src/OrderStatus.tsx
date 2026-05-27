/**
 * TADA Personalisation Summary — customer-account order status surface.
 *
 * Target: customer-account.order-status.cart-line-item.render-after
 *
 * Same render contract as the checkout/thank-you targets, but lives under
 * the customer-account SDK module because the customer-account surface has
 * its own typed target list.
 */

import {
  reactExtension,
  useTarget,
  BlockStack,
  InlineStack,
  Text,
  Image,
} from "@shopify/ui-extensions-react/customer-account";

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
  const line = useTarget();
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

export default reactExtension(
  "customer-account.order-status.cart-line-item.render-after",
  () => <Personalisation />,
);
