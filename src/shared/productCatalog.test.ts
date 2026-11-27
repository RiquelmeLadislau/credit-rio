import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateProductMargin,
  filterProducts,
  getProductStockStatus,
  summarizeProductsInventory,
} from './productCatalog.js';
import type { Product } from './types.js';

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 1,
    name: 'Carregador Turbo USB-C 25W',
    category: 'Carregadores e Cabos',
    brand: 'Samsung',
    sku: 'SAM-25W-USB',
    cash_price: 120,
    cost_price: 60,
    stock_qty: 10,
    min_stock: 3,
    photo_url: null,
    description: 'Compatível com Galaxy A e S',
    created_at: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-20T10:00:00.000Z',
  },
  {
    id: 2,
    name: 'Película 3D Privacidade iPhone 13/14',
    category: 'Películas',
    brand: 'HPrime',
    sku: 'HP-IP14-3D',
    cash_price: 50,
    cost_price: 15,
    stock_qty: 2,
    min_stock: 3,
    photo_url: null,
    description: null,
    created_at: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-20T10:00:00.000Z',
  },
  {
    id: 3,
    name: 'Fone Bluetooth Tune 520BT',
    category: 'Fones e Áudio',
    brand: 'JBL',
    sku: 'JBL-520BT',
    cash_price: 280,
    cost_price: 180,
    stock_qty: 0,
    min_stock: 2,
    photo_url: null,
    description: 'Preto',
    created_at: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-20T10:00:00.000Z',
  },
];

test('getProductStockStatus distinguishes normal, low, and out-of-stock', () => {
  assert.equal(getProductStockStatus(0, 3), 'esgotado');
  assert.equal(getProductStockStatus(3, 3), 'baixo');
  assert.equal(getProductStockStatus(2, 3), 'baixo');
  assert.equal(getProductStockStatus(4, 3), 'normal');
});

test('calculateProductMargin returns exact unit profit and margin percentage', () => {
  assert.deepEqual(calculateProductMargin(120, 60), { profit: 60, marginPercent: 50 });
  assert.deepEqual(calculateProductMargin(0, 10), { profit: -10, marginPercent: 0 });
});

test('summarizeProductsInventory aggregates SKUs, units, cost value, revenue, and alerts', () => {
  const summary = summarizeProductsInventory(SAMPLE_PRODUCTS);
  assert.equal(summary.totalSkus, 3);
  assert.equal(summary.totalUnits, 12);
  assert.equal(summary.inventoryCostValue, 630);
  assert.equal(summary.potentialRevenue, 1300);
  assert.equal(summary.lowStockCount, 1);
  assert.equal(summary.outOfStockCount, 1);
});

test('filterProducts filters by search text, SKU, category, and stock status', () => {
  assert.equal(filterProducts(SAMPLE_PRODUCTS, { search: 'jbl-520' }).length, 1);
  assert.equal(filterProducts(SAMPLE_PRODUCTS, { category: 'Películas' }).length, 1);
  assert.equal(filterProducts(SAMPLE_PRODUCTS, { stockStatus: 'baixo' }).length, 1);
  assert.equal(filterProducts(SAMPLE_PRODUCTS, { stockStatus: 'esgotado' }).length, 1);
  assert.equal(filterProducts(SAMPLE_PRODUCTS, { stockStatus: 'disponivel' }).length, 2);
});
