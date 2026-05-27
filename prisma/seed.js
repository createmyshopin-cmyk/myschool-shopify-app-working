import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const DEV_SHOP = "themeprov2.myshopify.com";

const DEFAULT_THEMES = [
  { key: "animal", label: "Animal", imageUrl: "https://images.unsplash.com/photo-1546182990-dffeafbe841d?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "dino", label: "Dino", imageUrl: "https://images.unsplash.com/photo-1559762717-99c81ac85459?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "jungle", label: "Jungle", imageUrl: "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "kinder", label: "Kinder", imageUrl: "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "mermaid", label: "Mermaid", imageUrl: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "sea", label: "Sea", imageUrl: "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "space", label: "Space", imageUrl: "https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "stationery", label: "Stationery", imageUrl: "https://images.unsplash.com/photo-1452830978618-d6feae7d0ffa?auto=format&fit=crop&w=800&q=80", enabled: true },
  { key: "unicorn", label: "Unicorn", imageUrl: "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=800&q=80", enabled: true },
];

const DEFAULT_BUNDLES = [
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
  }
];

async function main() {
  console.log(`Seeding database configurations for shop: ${DEV_SHOP}...`);

  // Delete existing configurations for the dev shop to allow clean seeding
  await prisma.shopConfig.deleteMany({
    where: { shop: DEV_SHOP },
  });

  const row = await prisma.shopConfig.create({
    data: {
      shop: DEV_SHOP,
      themes: DEFAULT_THEMES,
      bundles: DEFAULT_BUNDLES,
      maxThemes: 4,
      showHowItWorks: true,
      showPhotoTips: true,
      requirePhoto: false,
      buttonLabel: "PLACE YOUR ORDER",
      nameLabel: "Name",
    },
  });

  console.log(`Successfully seeded ShopConfig for ${DEV_SHOP}:`);
  console.log(row);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
