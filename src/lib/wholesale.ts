import { db, type Product, type ProductUnit, type PriceTier, type StockBatch } from './db';

// ============================================================
// Feature 1: Multi Unit Conversion
// ============================================================

/**
 * Get all available units for a product, including the base unit.
 * Returns array sorted with base unit first.
 */
export async function getProductUnits(productId: number): Promise<ProductUnit[]> {
  const units = await db.productUnits
    .where('productId')
    .equals(productId)
    .sortBy('isBase');
  return units;
}

/**
 * Get a specific product unit by name.
 */
export async function getProductUnit(productId: number, unitName: string): Promise<ProductUnit | undefined> {
  return db.productUnits
    .where({ productId, unitName })
    .first();
}

/**
 * Convert quantity from a given unit to the base unit.
 * e.g. 2 dus * 48 = 96 pcs
 */
export async function convertToBaseUnit(
  productId: number,
  qty: number,
  unitName: string,
  product?: Product,
): Promise<{ baseQty: number; unit: ProductUnit | null }> {
  const prod = product ?? await db.products.get(productId);
  if (!prod) return { baseQty: qty, unit: null };

  // If the unit matches the product's base unit, no conversion needed
  if (unitName === prod.unit) {
    return { baseQty: qty, unit: null };
  }

  const unit = await getProductUnit(productId, unitName);
  if (!unit) return { baseQty: qty, unit: null };

  return { baseQty: qty * unit.conversionQty, unit };
}

/**
 * Get the effective price for a given unit.
 * If the unit has a specific price, use it; otherwise use product base price.
 */
export async function getUnitPrice(
  productId: number,
  unitName: string,
  product?: Product,
): Promise<number> {
  const prod = product ?? await db.products.get(productId);
  if (!prod) return 0;

  if (unitName === prod.unit) return prod.price;

  const unit = await getProductUnit(productId, unitName);
  return unit?.price ?? prod.price;
}

/**
 * Format display string for a quantity with its unit.
 */
export function formatQtyWithUnit(qty: number, unitName: string): string {
  return `${qty} ${unitName}`;
}

// ============================================================
// Feature 2: Tiered / Wholesale Pricing
// ============================================================

/**
 * Get all price tiers for a product, sorted by minQty ascending.
 */
export async function getPriceTiers(productId: number): Promise<PriceTier[]> {
  return db.priceTiers
    .where('productId')
    .equals(productId)
    .sortBy('minQty');
}

/**
 * Get the best applicable price for a given quantity and customer type.
 * Checks tiers in order of minQty (ascending), picks the highest minQty
 * that the quantity satisfies.
 */
export async function getBestTierPrice(
  productId: number,
  qty: number,
  customerType?: string,
): Promise<{ price: number; tierName?: string }> {
  const tiers = await getPriceTiers(productId);
  if (tiers.length === 0) return { price: 0 };

  // Filter tiers by customer type if specified
  const applicable = customerType
    ? tiers.filter(t => t.tierName === customerType || t.tierName === 'wholesale')
    : tiers;

  // Pick the tier with highest minQty that the qty satisfies
  let best: PriceTier | null = null;
  for (const tier of applicable) {
    if (qty >= tier.minQty) {
      if (!best || tier.minQty > best.minQty) {
        best = tier;
      }
    }
  }

  if (best) {
    return { price: best.price, tierName: best.tierName };
  }

  return { price: 0 };
}

/**
 * Calculate the effective price for a product considering:
 * 1. Unit-specific pricing (if non-base unit)
 * 2. Tier pricing (if quantity meets tier threshold)
 * Falls back to product.basePrice
 */
export async function calculateEffectivePrice(
  productId: number,
  qty: number,
  unitName: string,
  customerType?: string,
  product?: Product,
): Promise<{ price: number; tierName?: string; unitName: string }> {
  const prod = product ?? await db.products.get(productId);
  if (!prod) return { price: 0, unitName };

  // First check tier pricing
  const tierResult = await getBestTierPrice(productId, qty, customerType);
  if (tierResult.price > 0) {
    return { ...tierResult, unitName };
  }

  // Then check unit-specific pricing
  const unitPrice = await getUnitPrice(productId, unitName, prod);
  return { price: unitPrice, unitName };
}

// ============================================================
// Feature 5: Expiry Date / Batch Stock (FEFO)
// ============================================================

/**
 * Get all stock batches for a product, sorted by expiry date (FEFO order).
 */
export async function getStockBatches(productId: number): Promise<StockBatch[]> {
  return db.stockBatches
    .where('productId')
    .equals(productId)
    .filter(b => b.quantity > 0)
    .sortBy('expiryDate');
}

/**
 * Deduct stock using FEFO (First Expiry First Out) method.
 * Returns the batches that were deducted from.
 */
export async function deductStockFefo(
  productId: number,
  qty: number,
): Promise<{ batches: StockBatch[]; totalHpp: number }> {
  const batches = await getStockBatches(productId);
  let remaining = qty;
  const usedBatches: StockBatch[] = [];
  let totalHpp = 0;

  for (const batch of batches) {
    if (remaining <= 0) break;

    const deduct = Math.min(remaining, batch.quantity);
    remaining -= deduct;

    const newQty = batch.quantity - deduct;
    await db.stockBatches.update(batch.id!, {
      quantity: newQty,
      dateOut: newQty === 0 ? new Date() : batch.dateOut,
    });

    totalHpp += deduct * batch.buyPrice;
    usedBatches.push({ ...batch, quantity: deduct });
  }

  return { batches: usedBatches, totalHpp };
}

/**
 * Get products that are expiring within a given number of days.
 */
export async function getExpiringProducts(days: number = 30): Promise<{ product: Product; batch: StockBatch }[]> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + days);

  const batches = await db.stockBatches
    .filter(b => b.expiryDate != null && b.expiryDate <= cutoff && b.quantity > 0)
    .toArray();

  const result: { product: Product; batch: StockBatch }[] = [];
  for (const batch of batches) {
    const product = await db.products.get(batch.productId);
    if (product && !product.isDeleted) {
      result.push({ product, batch });
    }
  }

  return result;
}

/**
 * Get dead stock (products with stock > 0 but no sales in N days).
 */
export async function getDeadStock(days: number = 90): Promise<Product[]> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);

  // Get all products with stock > 0
  const products = await db.products
    .filter(p => p.stock > 0 && !p.isDeleted)
    .toArray();

  // Get completed transaction IDs since cutoff
  const recentTxIds = new Set(
    (await db.transactions
      .where('date')
      .above(cutoff)
      .filter(t => t.status === 'completed')
      .toArray()).map(t => t.id!)
  );

  // Check which products have no sales in those transactions
  const deadStock: Product[] = [];
  for (const product of products) {
    const recentSales = await db.transactionItems
      .where('productId')
      .equals(product.id!)
      .filter(item => recentTxIds.has(item.transactionId))
      .count();

    if (recentSales === 0) {
      deadStock.push(product);
    }
  }

  return deadStock;
}

// ============================================================
// Feature 3: Receivables / Piutang
// ============================================================

/**
 * Create a receivable from a transaction.
 */
export async function createReceivable(
  transactionId: number,
  customerId: number,
  customerName: string,
  totalAmount: number,
  dueDate: Date,
  createdBy?: number,
): Promise<number> {
  const id = await db.receivables.add({
    transactionId,
    customerId,
    customerName,
    totalAmount,
    remainingAmount: totalAmount,
    dueDate,
    status: 'active',
    createdAt: new Date(),
    createdBy,
  });
  return id as number;
}

/**
 * Record a payment against a receivable.
 */
export async function payReceivable(
  receivableId: number,
  amount: number,
  paymentMethodId: number,
  notes?: string,
  createdBy?: number,
): Promise<void> {
  const receivable = await db.receivables.get(receivableId);
  if (!receivable) throw new Error('Receivable not found');

  await db.receivablePayments.add({
    receivableId,
    amount,
    paymentMethodId,
    paymentDate: new Date(),
    notes,
    createdBy,
  });

  const newRemaining = receivable.remainingAmount - amount;
  const newStatus = newRemaining <= 0 ? 'paid' : 'active';
  await db.receivables.update(receivableId, {
    remainingAmount: Math.max(0, newRemaining),
    status: newStatus,
  });
}

// ============================================================
// Feature 4: Payables / Hutang Supplier
// ============================================================

/**
 * Create a payable from a stock-in with invoice.
 */
export async function createPayable(
  supplierId: number,
  supplierName: string,
  invoiceRef: string,
  totalAmount: number,
  dueDate: Date,
  notes?: string,
  createdBy?: number,
): Promise<number> {
  const id = await db.payables.add({
    supplierId,
    supplierName,
    invoiceRef,
    totalAmount,
    remainingAmount: totalAmount,
    dueDate,
    status: 'active',
    notes,
    createdAt: new Date(),
    createdBy,
  });
  return id as number;
}

/**
 * Record a payment against a payable.
 */
export async function payPayable(
  payableId: number,
  amount: number,
  paymentMethodId: number,
  notes?: string,
  createdBy?: number,
): Promise<void> {
  const payable = await db.payables.get(payableId);
  if (!payable) throw new Error('Payable not found');

  await db.payablePayments.add({
    payableId,
    amount,
    paymentMethodId,
    paymentDate: new Date(),
    notes,
    createdBy,
  });

  const newRemaining = payable.remainingAmount - amount;
  const newStatus = newRemaining <= 0 ? 'paid' : 'active';
  await db.payables.update(payableId, {
    remainingAmount: Math.max(0, newRemaining),
    status: newStatus,
  });
}
