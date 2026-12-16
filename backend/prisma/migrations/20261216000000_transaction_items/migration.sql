-- Carrito multi-producto: los productos de una transacción viven en TransactionItem.

CREATE TABLE "TransactionItem" (
    "id" UUID NOT NULL,
    "transactionId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "unitPriceCents" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "lineTotalCents" BIGINT NOT NULL,
    CONSTRAINT "TransactionItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TransactionItem_quantity_positive" CHECK ("quantity" > 0),
    CONSTRAINT "TransactionItem_unitPrice_positive" CHECK ("unitPriceCents" > 0),
    CONSTRAINT "TransactionItem_lineTotal_positive" CHECK ("lineTotalCents" > 0),
    CONSTRAINT "TransactionItem_lineTotal_matches" CHECK ("lineTotalCents" = "unitPriceCents" * "quantity")
);

-- Migración de datos existentes (una transacción antigua = una línea).
INSERT INTO "TransactionItem" ("id", "transactionId", "productId", "name", "unitPriceCents", "quantity", "lineTotalCents")
SELECT
    gen_random_uuid(),
    t."id",
    t."productId",
    p."name",
    CASE WHEN t."quantity" > 0 THEN t."productAmountCents" / t."quantity" ELSE t."productAmountCents" END,
    t."quantity",
    t."productAmountCents"
FROM "Transaction" t
JOIN "Product" p ON p."id" = t."productId";

ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_productId_fkey";
ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_quantity_positive";
ALTER TABLE "Transaction" DROP COLUMN "productId";
ALTER TABLE "Transaction" DROP COLUMN "quantity";

CREATE INDEX "TransactionItem_transactionId_idx" ON "TransactionItem"("transactionId");
CREATE INDEX "TransactionItem_productId_idx" ON "TransactionItem"("productId");

ALTER TABLE "TransactionItem" ADD CONSTRAINT "TransactionItem_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TransactionItem" ADD CONSTRAINT "TransactionItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
