-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopConfig" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "themes" JSONB NOT NULL,
    "maxThemes" INTEGER NOT NULL DEFAULT 4,
    "showHowItWorks" BOOLEAN NOT NULL DEFAULT true,
    "showPhotoTips" BOOLEAN NOT NULL DEFAULT true,
    "requirePhoto" BOOLEAN NOT NULL DEFAULT false,
    "buttonLabel" TEXT NOT NULL DEFAULT 'PLACE YOUR ORDER',
    "nameLabel" TEXT NOT NULL DEFAULT 'Name',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Personalisation" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "shopConfigId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "photoUrl" TEXT NOT NULL,
    "photoFileId" TEXT NOT NULL,
    "themeKey" TEXT NOT NULL,
    "childName" TEXT NOT NULL,
    "school" TEXT,
    "standard" TEXT,
    "rollNo" TEXT,
    "orderId" TEXT,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Personalisation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Session_shop_idx" ON "Session"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "ShopConfig_shop_key" ON "ShopConfig"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "Personalisation_token_key" ON "Personalisation"("token");

-- CreateIndex
CREATE INDEX "Personalisation_shop_productId_idx" ON "Personalisation"("shop", "productId");

-- CreateIndex
CREATE INDEX "Personalisation_shop_orderId_idx" ON "Personalisation"("shop", "orderId");

-- AddForeignKey
ALTER TABLE "Personalisation" ADD CONSTRAINT "Personalisation_shopConfigId_fkey" FOREIGN KEY ("shopConfigId") REFERENCES "ShopConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE;
