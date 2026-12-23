import React, { useState } from 'react';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { api } from '../../utils/api';
import { toast } from '../../utils/feedback';
import { useCurrency } from '../../context/CurrencyContext';

export interface OnboardingCategory {
  _id: string;
  name: string;
}

export interface OnboardingMenuItem {
  _id: string;
  name: string;
  categoryId: string;
  isVeg?: boolean;
  gstSlab?: number;
  variants: Array<{ name: string; priceINR: number }>;
}

const STARTER_CATEGORIES = ['Starters', 'Main Course', 'Breads & Rice', 'Beverages', 'Desserts', 'Bakery'];

interface StepMenuProps {
  categories: OnboardingCategory[];
  items: OnboardingMenuItem[];
  onCategoriesChange: (next: OnboardingCategory[]) => void;
  onItemsChange: (next: OnboardingMenuItem[]) => void;
}

export default function StepMenu({
  categories,
  items,
  onCategoriesChange,
  onItemsChange,
}: StepMenuProps) {
  const { currencySymbol, formatMoney, taxConfig } = useCurrency();
  const [catName, setCatName] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemCategoryId, setItemCategoryId] = useState('');
  const [itemIsVeg, setItemIsVeg] = useState(true);
  const [itemGstSlab, setItemGstSlab] = useState(() => String(taxConfig.defaultRate ?? 5));
  const [busy, setBusy] = useState(false);

  const selectedCatId = itemCategoryId || categories[0]?._id || '';

  const createCategoryByName = async (rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) return null;
    const existing = categories.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      setItemCategoryId(existing._id);
      return existing;
    }

    setBusy(true);
    try {
      const res = await api.post('/menu/categories', {
        name: trimmed,
        order: categories.length,
      });
      const created: OnboardingCategory = res.data;
      onCategoriesChange([...categories, created]);
      setItemCategoryId(created._id);
      setCatName('');
      return created;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to add category');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    await createCategoryByName(catName);
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = itemName.trim();
    const price = Number(itemPrice);
    if (!name) return;
    if (!Number.isFinite(price) || price < 0) {
      toast.warning('Enter a valid non-negative price.');
      return;
    }

    let targetCatId = selectedCatId;
    if (!targetCatId) {
      const fallback = await createCategoryByName('Popular Dishes');
      if (!fallback) return;
      targetCatId = fallback._id;
    }

    setBusy(true);
    try {
      const res = await api.post('/menu/items', {
        categoryId: targetCatId,
        name,
        variants: [{ name: 'Regular', priceINR: price }],
        isVeg: itemIsVeg,
        gstSlab: Number(itemGstSlab) || 0,
        isAvailable: true,
      });
      onItemsChange([...items, res.data]);
      setItemName('');
      setItemPrice('');
      toast.success(`Added "${name}"`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to add item');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItem = async (id: string) => {
    setBusy(true);
    try {
      await api.delete(`/menu/items/${id}`);
      onItemsChange(items.filter((i) => i._id !== id));
    } catch {
      toast.error('Failed to remove dish');
    } finally {
      setBusy(false);
    }
  };

  const categoryNameMap = new Map(categories.map((c) => [c._id, c.name]));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-[#1D1D1F] tracking-tight">
          Add your menu
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Create categories and add starter dishes right away, or skip and import/edit your full menu later from Menu Management.
        </p>
      </div>

      {/* Category Starter Chips + Add */}
      <div className="p-4 rounded-xl bg-gray-50 border border-gray-200/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
            1. Menu Categories
          </span>
          <div className="flex flex-wrap gap-1.5">
            {STARTER_CATEGORIES.map((cName) => {
              const added = categories.some((c) => c.name.toLowerCase() === cName.toLowerCase());
              return (
                <button
                  key={cName}
                  type="button"
                  disabled={busy || added}
                  onClick={() => createCategoryByName(cName)}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                    added
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                  }`}
                >
                  {added ? `✓ ${cName}` : `+ ${cName}`}
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleAddCategory} className="flex gap-2.5">
          <input
            type="text"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            placeholder="Custom category name (e.g. South Indian)"
            className="flex-1 px-3.5 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
          />
          <button
            type="submit"
            disabled={busy || !catName.trim()}
            className="px-4 py-2 text-sm font-medium text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors disabled:opacity-50"
          >
            Add Category
          </button>
        </form>
      </div>

      {/* Quick Dish Form */}
      <form onSubmit={handleAddItem} className="p-4 rounded-xl border border-gray-200 bg-white space-y-4">
        <span className="block text-xs font-semibold text-gray-700 uppercase tracking-wider">
          2. Add Dishes
        </span>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5">
            <label className="block text-xs text-gray-600 mb-1">Dish Name</label>
            <input
              type="text"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              placeholder="e.g. Paneer Tikka"
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs text-gray-600 mb-1">Category</label>
            <select
              value={selectedCatId}
              onChange={(e) => setItemCategoryId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            >
              {categories.length === 0 ? (
                <option value="">Auto: Popular Dishes</option>
              ) : (
                categories.map((cat) => (
                  <option key={cat._id} value={cat._id}>
                    {cat.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs text-gray-600 mb-1">Price ({currencySymbol})</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={itemPrice}
              onChange={(e) => setItemPrice(e.target.value)}
              placeholder="240"
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs text-gray-600 mb-1">{taxConfig.taxLabel || 'Tax'} %</label>
            <select
              value={itemGstSlab}
              onChange={(e) => setItemGstSlab(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-maroon"
            >
              {(taxConfig.rates?.length ? taxConfig.rates : [{ rate: 0, label: '0%' }, { rate: 5, label: '5%' }, { rate: 12, label: '12%' }, { rate: 18, label: '18%' }]).map((r) => (
                <option key={r.rate} value={String(r.rate)}>
                  {r.rate}%
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setItemIsVeg(true)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                itemIsVeg
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                  : 'bg-white text-gray-600 border-gray-300'
              }`}
            >
              Veg
            </button>
            <button
              type="button"
              onClick={() => setItemIsVeg(false)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                !itemIsVeg
                  ? 'bg-rose-50 text-rose-700 border-rose-300'
                  : 'bg-white text-gray-600 border-gray-300'
              }`}
            >
              Non-Veg
            </button>
          </div>

          <button
            type="submit"
            disabled={busy || !itemName.trim() || itemPrice === ''}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-maroon hover:bg-maroon/90 rounded-lg transition-colors disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Add Dish
          </button>
        </div>
      </form>

      {/* Added Items List */}
      <div>
        <h3 className="text-xs font-semibold text-gray-600 uppercase tracking-wider mb-2">
          Added Dishes ({items.length})
        </h3>
        {items.length === 0 ? (
          <div className="p-5 text-center rounded-xl border border-dashed border-gray-300 text-sm text-gray-500">
            No dishes added yet. Add a few items above or skip to add them later.
          </div>
        ) : (
          <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl bg-white max-h-56 overflow-y-auto">
            {items.map((item) => (
              <div key={item._id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      item.isVeg === false ? 'bg-red-500' : 'bg-emerald-600'
                    }`}
                  />
                  <div className="min-w-0">
                    <span className="font-medium text-gray-900">{item.name}</span>
                    <span className="text-xs text-gray-400 ml-2">
                      {categoryNameMap.get(item.categoryId) || 'Menu'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-medium text-gray-800 tabular-nums">
                    {formatMoney(item.variants?.[0]?.priceINR ?? 0)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteItem(item._id)}
                    disabled={busy}
                    className="p-1 text-gray-400 hover:text-red-600 rounded"
                    aria-label={`Remove ${item.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
