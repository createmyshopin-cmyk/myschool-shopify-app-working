/**
 * Default ShopConfig values.
 *
 * Theme aiPrompt JSON format for gpt-image-2-image-to-image:
 *   { "prompt": "...", "aspect_ratio": "16:9" }
 *
 * NOTE: The "resolution" field is NOT supported by gpt-image-2-image-to-image.
 * Only aspect_ratio is accepted. resolution (1K/2K/4K) is only for text-to-image.
 */

export type ThemeRow = {
  key: string;
  label: string;
  imageUrl: string;
  enabled: boolean;
  aiPrompt?: string; // per-theme AI prompt (JSON: { prompt, aspect_ratio } or plain text)
};

const BASE_PORTRAIT_INSTRUCTIONS = `CHILD PORTRAIT — left 38% of the card:
- Extract the child from the uploaded reference photo
- Redraw as a soft realistic illustrated portrait (children's book illustration style — NOT cartoon, NOT anime)
- Preserve: face shape, skin tone, hair color, hair style, eye color, expression
- Show: head, neck, shoulders, upper chest
- Clothing: school uniform — light gray/white collared shirt with a dark striped tie
- Remove all original background; place portrait on the left side of the card, vertically centered, slightly overlapping the white cloud content panel

KEEP TEMPLATE INTACT:
- Preserve the card background color, cloud shapes, and all decorative elements exactly
- Preserve the TADA logo badge in the top-right corner exactly
- Preserve all layout, spacing, and visual style

FILL TEXT FIELDS:
- Name field: "{{name}}" — large bold ALL CAPS, same color as template
- Std field: "{{standard}}"
- Roll No field: "{{rollNo}}"
- School field: "{{school}}"
- Subject field: leave blank

Output: single flat composite image, landscape, print-ready 300 DPI, no extra borders or watermarks.`;

function makeThemePrompt(characterDesc: string): string {
  return JSON.stringify({
    prompt: `You are given a school name slip template image as the base. Composite a personalised child portrait into this template and fill in the text fields.\n\n${BASE_PORTRAIT_INSTRUCTIONS.replace(
      "- Preserve the TADA logo badge in the top-right corner exactly\n- Preserve all layout, spacing, and visual style",
      `- Preserve the TADA logo badge in the top-right corner exactly\n- Preserve the ${characterDesc} in the bottom-right corner exactly\n- Preserve all layout, spacing, and visual style`
    )}`,
    aspect_ratio: "16:9",
  });
}

export const DEFAULT_THEMES: ThemeRow[] = [
  {
    key: "animal",
    label: "Animal",
    imageUrl: "https://images.unsplash.com/photo-1546182990-dffeafbe841d?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("LION character illustration"),
  },
  {
    key: "dino",
    label: "Dino",
    imageUrl: "https://images.unsplash.com/photo-1559762717-99c81ac85459?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("STEGOSAURUS dinosaur illustration"),
  },
  {
    key: "jungle",
    label: "Jungle",
    imageUrl: "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("MONKEY or PARROT jungle character illustration"),
  },
  {
    key: "kinder",
    label: "Kinder",
    imageUrl: "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("ABC BLOCKS or CRAYON character illustration"),
  },
  {
    key: "mermaid",
    label: "Mermaid",
    imageUrl: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("MERMAID character illustration"),
  },
  {
    key: "sea",
    label: "Sea",
    imageUrl: "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("DOLPHIN or FISH sea character illustration"),
  },
  {
    key: "space",
    label: "Space",
    imageUrl: "https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("ROCKET or ASTRONAUT space character illustration"),
  },
  {
    key: "stationery",
    label: "Stationery",
    imageUrl: "https://images.unsplash.com/photo-1452830978618-d6feae7d0ffa?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("PENCIL and BOOK stationery character illustration"),
  },
  {
    key: "unicorn",
    label: "Unicorn",
    imageUrl: "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=800&q=80",
    enabled: true,
    aiPrompt: makeThemePrompt("UNICORN character illustration"),
  },
];

export const DEFAULT_SHOP_CONFIG = {
  themes: DEFAULT_THEMES,
  maxThemes: 4,
  showHowItWorks: true,
  showPhotoTips: true,
  requirePhoto: false,
  buttonLabel: "PLACE YOUR ORDER",
  nameLabel: "Name",
};

export type BundleRow = {
  key: string;
  label: string;
  themes: ThemeRow[];
  maxThemes: number;
  showHowItWorks: boolean;
  showPhotoTips: boolean;
  requirePhoto: boolean;
  buttonLabel: string;
  nameLabel: string;
  aiEnabled: boolean;
  aiSystemPrompt: string;
  aiModel: string;
};

export const DEFAULT_BUNDLES: BundleRow[] = [
  {
    key: "name-slip",
    label: "Name Slip",
    themes: DEFAULT_THEMES,
    maxThemes: 4,
    showHowItWorks: true,
    showPhotoTips: true,
    requirePhoto: false,
    buttonLabel: "PLACE YOUR ORDER",
    nameLabel: "Name",
    aiEnabled: false,
    aiSystemPrompt: JSON.stringify({
      prompt: `You are given a school name slip template image as the base. Composite a personalised child portrait into this template and fill in the text fields.\n\n${BASE_PORTRAIT_INSTRUCTIONS}`,
      aspect_ratio: "16:9",
    }),
    aiModel: "gpt-image-2-image-to-image",
  },
  {
    key: "name-card",
    label: "Name Card",
    themes: [
      { key: "card-classic", label: "Classic Card", imageUrl: "https://images.unsplash.com/photo-1542744094-3a31f103e35f?auto=format&fit=crop&w=800&q=80", enabled: true },
      { key: "card-modern", label: "Modern Card", imageUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=800&q=80", enabled: true },
    ],
    maxThemes: 2,
    showHowItWorks: true,
    showPhotoTips: true,
    requirePhoto: false,
    buttonLabel: "ORDER NAME CARDS",
    nameLabel: "Full Name",
    aiEnabled: false,
    aiSystemPrompt: "Generate a highly professional, clean business headshot cartoon from this photo. Keep the background plain and formal.",
    aiModel: "gpt-image-2-image-to-image",
  },
  {
    key: "bottle",
    label: "Bottle Label",
    themes: [
      { key: "bottle-dino", label: "Dino Bottle", imageUrl: "https://images.unsplash.com/photo-1569336415962-a4bd9f69cd83?auto=format&fit=crop&w=800&q=80", enabled: true },
      { key: "bottle-unicorn", label: "Unicorn Bottle", imageUrl: "https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?auto=format&fit=crop&w=800&q=80", enabled: true },
    ],
    maxThemes: 3,
    showHowItWorks: true,
    showPhotoTips: true,
    requirePhoto: true,
    buttonLabel: "ORDER BOTTLE LABEL",
    nameLabel: "Child Name",
    aiEnabled: false,
    aiSystemPrompt: "Convert this child photo into a cute, colorful cartoon sticker suitable for water bottle labels. Ensure a white outline sticker border style and vibrant colors.",
    aiModel: "gpt-image-2-image-to-image",
  },
  {
    key: "book-cover",
    label: "Book Cover",
    themes: [
      { key: "cover-jungle", label: "Jungle Book", imageUrl: "https://images.unsplash.com/photo-1534067783941-51c9c23ecefd?auto=format&fit=crop&w=800&q=80", enabled: true },
      { key: "cover-mermaid", label: "Mermaid Book", imageUrl: "https://images.unsplash.com/photo-1505118380757-91f5f5632de0?auto=format&fit=crop&w=800&q=80", enabled: true },
    ],
    maxThemes: 4,
    showHowItWorks: true,
    showPhotoTips: true,
    requirePhoto: false,
    buttonLabel: "ORDER BOOK COVER",
    nameLabel: "Book Title",
    aiEnabled: false,
    aiSystemPrompt: "Convert this child photo into a whimsical fantasy illustration suitable for a children's storybook cover.",
    aiModel: "gpt-image-2-image-to-image",
  },
];
