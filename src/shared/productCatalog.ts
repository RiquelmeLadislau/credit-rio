import { round2 } from './finance.js';
import type { Product, ProductStockStatus } from './types.js';

export interface ProductMarginSummary {
  profit: number;
  marginPercent: number;
}

export interface ProductInventorySummary {
  totalSkus: number;
  totalUnits: number;
  inventoryCostValue: number;
  potentialRevenue: number;
  lowStockCount: number;
  outOfStockCount: number;
}

export function getProductStockStatus(stockQty: number, minStock: number): ProductStockStatus {
  if (stockQty <= 0) return 'esgotado';
  if (stockQty <= Math.max(0, minStock)) return 'baixo';
  return 'normal';
}

export function calculateProductMargin(cashPrice: number, costPrice: number): ProductMarginSummary {
  const safePrice = Number.isFinite(cashPrice) && cashPrice > 0 ? cashPrice : 0;
  const safeCost = Number.isFinite(costPrice) && costPrice >= 0 ? costPrice : 0;
  const profit = round2(safePrice - safeCost);
  const marginPercent = safePrice > 0 ? round2((profit / safePrice) * 100) : 0;
  return { profit, marginPercent };
}

export function summarizeProductsInventory(products: Product[]): ProductInventorySummary {
  let totalUnits = 0;
  let inventoryCostValue = 0;
  let potentialRevenue = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  for (const p of products) {
    const qty = Math.max(0, Math.trunc(p.stock_qty || 0));
    totalUnits += qty;
    inventoryCostValue = round2(inventoryCostValue + qty * (p.cost_price || 0));
    potentialRevenue = round2(potentialRevenue + qty * (p.cash_price || 0));

    const status = getProductStockStatus(qty, p.min_stock ?? 3);
    if (status === 'esgotado') outOfStockCount++;
    else if (status === 'baixo') lowStockCount++;
  }

  return {
    totalSkus: products.length,
    totalUnits,
    inventoryCostValue,
    potentialRevenue,
    lowStockCount,
    outOfStockCount,
  };
}

export function filterProducts(
  products: Product[],
  opts: {
    search?: string;
    category?: string;
    stockStatus?: 'todos' | 'disponivel' | ProductStockStatus;
  },
): Product[] {
  const q = (opts.search ?? '').trim().toLowerCase();
  const cat = (opts.category ?? 'todas').trim();
  const statusFilter = opts.stockStatus ?? 'todos';

  return products.filter((p) => {
    if (cat && cat !== 'todas' && p.category !== cat) {
      return false;
    }

    const effStatus = getProductStockStatus(p.stock_qty, p.min_stock);
    if (statusFilter === 'disponivel' && effStatus === 'esgotado') return false;
    if (statusFilter === 'normal' && effStatus !== 'normal') return false;
    if (statusFilter === 'baixo' && effStatus !== 'baixo') return false;
    if (statusFilter === 'esgotado' && effStatus !== 'esgotado') return false;

    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.brand.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      (p.sku ?? '').toLowerCase().includes(q) ||
      (p.description ?? '').toLowerCase().includes(q)
    );
  });
}
