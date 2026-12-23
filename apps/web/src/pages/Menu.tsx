import React, { useState, useEffect } from 'react';
import { MenuCategory, MenuItem, ItemVariant } from '@restaurant/types';
import { Plus, GripVertical, Image as ImageIcon, X, Sparkles, Share2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api, getMediaUrl } from '../utils/api';
import ItemModal from '../components/Menu/ItemModal';
import CategoryModal from '../components/Menu/CategoryModal';
import MenuIntelligenceModal from '../components/AI/MenuIntelligence';
import MenuSharingModal from '../components/Menu/MenuSharingModal';
import { useBranchStore } from '../store/branchStore';
import { toast, confirmDialog } from '../utils/feedback';
import { useCurrency } from '../context/CurrencyContext';

export default function MenuManagement() {
  const { user, accessToken } = useAuth();
  const { formatMoney } = useCurrency();
  const { selectedBranchId: branchStoreId } = useBranchStore();
  const isAllBranches = branchStoreId === 'all';
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [isAIModalOpen, setIsAIModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [editingCategory, setEditingCategory] = useState<MenuCategory | null>(null);

  const fetchData = async () => {
    try {
      const [catRes, itemRes] = await Promise.all([
        api.get('/menu/categories'),
        api.get('/menu/items')
      ]);
      setCategories(catRes.data);
      setItems(itemRes.data);
    } catch (e) {
      console.error('Failed to load menu', e);
    }
  };

  useEffect(() => {
    fetchData();
  }, [branchStoreId]);

  const handleToggleCategory = async (id: string, current: boolean) => {
    try {
      setCategories(categories.map(c => (c as any)._id === id || c.id === id ? { ...c, isAvailable: !current } : c));
      await api.patch(`/menu/categories/${id}/availability`, { isAvailable: !current });
    } catch (e) {
      console.error(e);
      fetchData(); // Revert on failure
    }
  };

  const handleToggleItem = async (id: string, current: boolean) => {
    try {
      setItems(items.map(i => (i as any)._id === id || i.id === id ? { ...i, isAvailable: !current } : i));
      await api.patch(`/menu/items/${id}/availability`, { isAvailable: !current });
    } catch (e) {
      console.error(e);
      fetchData(); // Revert on failure
    }
  };

  const filteredItems = selectedCategoryId
    ? items.filter(i => i.categoryId === selectedCategoryId)
    : items;

  return (
    <div className="flex flex-col lg:flex-row h-full gap-5">
      {/* Left Panel: Categories */}
      <div className="w-full lg:w-72 shrink-0 apple-card overflow-hidden flex flex-col">
        <div className="px-4 py-3.5 border-b border-black/[0.06] flex justify-between items-center bg-[#FBFBFD]">
          <h2 className="text-base font-bold tracking-tight text-[#1D1D1F]">Categories</h2>
          <button
            onClick={() => { setEditingCategory(null); setIsCategoryModalOpen(true); }}
            disabled={isAllBranches}
            title={isAllBranches ? "Select a specific branch to add categories" : "Add Category"}
            className={`w-8 h-8 rounded-full flex items-center justify-center text-white shadow-apple-sm transition ${isAllBranches ? 'bg-gray-400 cursor-not-allowed' : 'bg-maroon hover:bg-maroon/90'}`}
          >
            <Plus size={18} />
          </button>
        </div>
        <div className="flex flex-row lg:flex-col overflow-x-auto lg:overflow-y-auto p-2 sm:p-2.5 gap-1.5 lg:gap-0 lg:space-y-1 no-scrollbar shrink-0 lg:flex-1">
          <button
            type="button"
            onClick={() => setSelectedCategoryId(null)}
            className={`whitespace-nowrap lg:whitespace-normal shrink-0 lg:w-full text-left px-3 py-2 lg:py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
              selectedCategoryId === null
                ? 'bg-maroon/[0.1] text-maroon'
                : 'text-[#2C2C2E] hover:bg-black/[0.04]'
            }`}
          >
            All ({items.length})
          </button>
          {categories.map(cat => {
            const catId = (cat as any)._id || cat.id;
            const active = selectedCategoryId === catId;
            return (
              <div
                key={catId}
                className={`shrink-0 flex items-center justify-between gap-2 px-3 py-2 lg:py-2.5 rounded-xl cursor-pointer transition-colors ${
                  active ? 'bg-maroon/[0.1] text-maroon' : 'bg-black/[0.03] lg:bg-transparent hover:bg-black/[0.04]'
                }`}
                onClick={() => setSelectedCategoryId(catId)}
              >
                <div className="flex items-center min-w-0">
                  <GripVertical size={15} className="hidden lg:block text-gray-400 mr-2 cursor-grab shrink-0" />
                  <span className={`text-xs sm:text-sm whitespace-nowrap lg:truncate ${active ? 'font-bold text-maroon' : 'font-semibold text-[#1D1D1F]'}`}>{cat.name}</span>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <button
                    onClick={(e) => { e.stopPropagation(); setEditingCategory(cat); setIsCategoryModalOpen(true); }}
                    className="text-[11px] sm:text-xs px-2 sm:px-2.5 py-0.5 sm:py-1 text-gray-600 bg-black/[0.05] hover:bg-black/[0.08] font-semibold rounded-full transition-colors"
                  >
                    Edit
                  </button>
                  <label className="relative inline-flex items-center cursor-pointer" onClick={e => e.stopPropagation()}>
                    <input type="checkbox" className="sr-only peer" checked={cat.isAvailable} onChange={() => handleToggleCategory(catId, cat.isAvailable)} />
                    <div className="w-8 sm:w-9 h-4.5 sm:h-5 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3.5 sm:after:h-4 after:w-3.5 sm:after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Panel: Items */}
      <div className="flex-1 apple-card overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-black/[0.06] flex flex-wrap gap-3 justify-between items-center bg-[#FBFBFD]">
          <h2 className="text-lg font-bold tracking-tight text-[#1D1D1F]">
            {selectedCategoryId ? categories.find(c => ((c as any)._id || c.id) === selectedCategoryId)?.name : 'All Items'}
          </h2>
          <div className="flex flex-wrap gap-2">
            {!isAllBranches && (
              <button
                onClick={() => setIsShareModalOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-indigo-50 border border-indigo-200/80 text-indigo-700 text-[13px] font-semibold hover:bg-indigo-100 transition-colors"
                title="Share menu to other branches"
              >
                <Share2 size={15} /> Share Menu
              </button>
            )}
            <button
              onClick={() => setIsAIModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-orange-50 border border-orange-200/80 text-saffron text-[13px] font-semibold hover:bg-orange-100 transition-colors"
            >
              <Sparkles size={15} /> AI Suggestions
            </button>
            <button
              onClick={() => { setEditingItem(null); setIsItemModalOpen(true); }}
              disabled={isAllBranches}
              title={isAllBranches ? "Select a specific branch to add items" : ""}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-white text-[13px] font-bold shadow-apple-sm transition ${isAllBranches ? 'bg-gray-400 cursor-not-allowed' : 'bg-maroon hover:bg-maroon/90'}`}
            >
              <Plus size={15} /> Add Item
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
            {filteredItems.map(item => (
              <div key={(item as any)._id || item.id} className={`cv-auto rounded-2xl border border-black/[0.06] shadow-apple-sm hover:shadow-apple-card transition-all p-3.5 flex flex-col ${!item.isAvailable ? 'opacity-60 bg-black/[0.02]' : 'bg-white'}`}>
                {item.imageUrls?.[0] || item.imageUrl ? (
                  <div className="relative mb-3 rounded-xl overflow-hidden ring-1 ring-black/[0.05] aspect-[16/10] bg-gray-50">
                    <img src={getMediaUrl(item.imageUrls?.[0] || item.imageUrl)} alt={item.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                    <div className={`absolute top-2 left-2 w-4 h-4 bg-white/95 rounded border-2 flex items-center justify-center shadow-sm ${item.isVeg ? 'border-emerald-600' : 'border-rose-600'}`}>
                      <div className={`w-2 h-2 rounded-full ${item.isVeg ? 'bg-emerald-600' : 'bg-rose-600'}`}></div>
                    </div>
                  </div>
                ) : (
                  <div className="relative w-full aspect-[16/10] bg-black/[0.03] border border-dashed border-black/[0.08] rounded-xl mb-3 flex items-center justify-center text-gray-300">
                    <ImageIcon size={28} />
                    <div className={`absolute top-2 left-2 w-4 h-4 bg-white rounded border-2 flex items-center justify-center ${item.isVeg ? 'border-emerald-600' : 'border-rose-600'}`}>
                      <div className={`w-2 h-2 rounded-full ${item.isVeg ? 'bg-emerald-600' : 'bg-rose-600'}`}></div>
                    </div>
                  </div>
                )}

                <div className="flex justify-between items-start gap-2 mb-1">
                  <h3 className="font-bold text-[#1D1D1F] text-[15px] leading-snug">{item.name}</h3>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input type="checkbox" className="sr-only peer" checked={item.isAvailable} onChange={() => handleToggleItem((item as any)._id || item.id, item.isAvailable)} />
                    <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
                  </label>
                </div>
                {item.hindiName && <p className="text-xs font-medium text-gray-500 mb-2">{item.hindiName}</p>}

                <div className="mt-auto pt-2">
                  <div className="flex gap-1.5 mb-2 flex-wrap">
                    {item.zomatoItemId && <span className="bg-rose-50 text-rose-700 text-[10px] font-bold px-2 py-0.5 rounded-full tracking-wider">ZOMATO</span>}
                    {item.swiggyItemId && <span className="bg-orange-50 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-full tracking-wider">SWIGGY</span>}
                    {item.ondcItemId && <span className="bg-blue-50 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-full tracking-wider">ONDC</span>}
                  </div>
                  <div className="text-sm font-bold text-maroon mb-2.5 tabular-nums">
                    {item.variants.length === 1 ? (
                      <div className="flex items-center gap-1.5">
                        {item.variants[0].specialPriceINR && (
                          <span className="text-xs text-gray-400 line-through">{formatMoney(item.variants[0].priceINR)}</span>
                        )}
                        <span className="text-base font-bold">{formatMoney(item.variants[0].specialPriceINR || item.variants[0].priceINR)}</span>
                        {item.variants[0].name !== 'Regular' && (
                          <span className="text-xs text-gray-500 font-medium">({item.variants[0].name})</span>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {item.variants.map((v, idx) => (
                          <span key={idx} className="text-xs">
                            <span className="text-gray-500 font-medium">{v.name}:</span>{' '}
                            {v.specialPriceINR ? (
                              <>
                                <span className="text-gray-400 line-through mr-0.5">{formatMoney(v.priceINR)}</span>
                                <span className="text-maroon font-bold">{formatMoney(v.specialPriceINR)}</span>
                              </>
                            ) : (
                              <span className="text-maroon font-bold">{formatMoney(v.priceINR)}</span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => { setEditingItem(item); setIsItemModalOpen(true); }}
                    className="w-full py-1.5 text-[13px] font-bold bg-black/[0.04] text-[#1D1D1F] hover:bg-maroon hover:text-white rounded-full transition-colors"
                  >
                    Edit Item
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {isItemModalOpen && (
        <ItemModal
          item={editingItem}
          categories={categories}
          initialCategoryId={selectedCategoryId}
          onClose={() => setIsItemModalOpen(false)}
          onSave={async (item) => {
            try {
              if (editingItem) {
                await api.put(`/menu/items/${(editingItem as any)._id || editingItem.id}`, item);
              } else {
                await api.post('/menu/items', item);
              }
              fetchData();
              setIsItemModalOpen(false);
              toast.success('Menu item saved');
            } catch (e: any) {
              console.error('Failed to save item', e);
              toast.error(e?.response?.data?.error || 'Failed to save item. Please try again.');
            }
          }}
          onDelete={async (item) => {
            const ok = await confirmDialog('Are you sure you want to delete this item?', {
              title: 'Delete Menu Item',
              confirmText: 'Delete',
              destructive: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/menu/items/${(item as any)._id || item.id}`);
              fetchData();
              setIsItemModalOpen(false);
              toast.success('Menu item deleted');
            } catch (e: any) {
              console.error('Failed to delete item', e);
              toast.error(e?.response?.data?.error || 'Failed to delete item. Please try again.');
            }
          }}
        />
      )}
      {isCategoryModalOpen && (
        <CategoryModal
          category={editingCategory}
          onClose={() => setIsCategoryModalOpen(false)}
          onSave={async (cat) => {
            try {
              if (editingCategory) {
                await api.put(`/menu/categories/${(editingCategory as any)._id || editingCategory.id}`, cat);
              } else {
                await api.post('/menu/categories', cat);
              }
              fetchData();
              setIsCategoryModalOpen(false);
              toast.success('Category saved');
            } catch (e: any) {
              console.error('Failed to save category', e);
              toast.error(e?.response?.data?.error || 'Failed to save category. Please try again.');
            }
          }}
          onDelete={async (cat) => {
            const ok = await confirmDialog('Are you sure you want to delete this category?', {
              title: 'Delete Category',
              confirmText: 'Delete',
              destructive: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/menu/categories/${(cat as any)._id || cat.id}`);
              fetchData();
              setIsCategoryModalOpen(false);
              toast.success('Category deleted');
            } catch (e: any) {
              console.error('Failed to delete category', e);
              toast.error(e?.response?.data?.error || 'Failed to delete category. Please try again.');
            }
          }}
        />
      )}
      {isAIModalOpen && (
        <MenuIntelligenceModal
          onClose={() => setIsAIModalOpen(false)}
          restaurantId={user?.restaurantId}
        />
      )}
      {isShareModalOpen && !isAllBranches && (
        <MenuSharingModal
          categories={categories}
          items={items}
          currentBranchId={branchStoreId!}
          onClose={() => setIsShareModalOpen(false)}
          onSuccess={() => {
            setIsShareModalOpen(false);
            fetchData();
          }}
        />
      )}
    </div>
  );
}
