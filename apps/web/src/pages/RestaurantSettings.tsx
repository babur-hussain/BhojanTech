import React, { useState, useEffect } from 'react';
import { api, getMediaUrl } from '../utils/api';
import { UpiQrCode } from '../components/UpiQrCode';
import { Save, Store, CreditCard, FileText, MapPin, Loader2, CheckCircle, AlertCircle, QrCode, Printer, Wifi, WifiOff, RefreshCw, Settings, BookOpen, Plus, X, Award, Upload, Trash2, Clock } from 'lucide-react';
import { useQZTray } from '../hooks/useQZTray';
import { printTestReceipt } from '../utils/thermalPrint';

interface AutoCloseSettings {
  autoCloseEnabled: boolean;
  storeCloseTime: string;
  firstSweepMinAgeHours: number;
  finalSweepTime: string;
}

interface RestaurantForm {
  name: string;
  address: string;
  contactNumber: string;
  gstin: string;
  fssaiNumber: string;
  logoUrl: string;
  upiId: string;
  printerName: string;
  businessType: string;
  bookingCategories: string[];
  defaultBookingCategory: string;
  autoCloseSettings: AutoCloseSettings;
  gstLineLevelDiscountAllocation: boolean;
}

const DEFAULT_AUTO_CLOSE: AutoCloseSettings = {
  autoCloseEnabled: true,
  storeCloseTime: '00:00',
  firstSweepMinAgeHours: 2,
  finalSweepTime: '03:00',
};

const INITIAL: RestaurantForm = { 
  name: '', address: '', contactNumber: '', gstin: '', fssaiNumber: '', logoUrl: '', upiId: '', printerName: '',
  businessType: 'Bakery', bookingCategories: ['Cake Pre-order', 'Sweets Box'], defaultBookingCategory: 'Cake Pre-order',
  autoCloseSettings: DEFAULT_AUTO_CLOSE,
  gstLineLevelDiscountAllocation: false,
};

interface LoyaltyForm {
  isEnabled: boolean;
  pointsPerRupee: number;
  pointsPerRupeeRedemption: number;
  minimumRedemptionPoints: number;
  maxRedemptionPercent: number;
  firstVisitBonusPoints: number;
  referralBonusPoints: number;
  refereeBonusPoints: number;
  birthdayMultiplier: number;
  expiryMonths: number;
  tierMode: 'LIFETIME' | 'ROLLING';
  tierWindowMonths: number;
  tierGraceDays: number;
}

const INITIAL_LOYALTY: LoyaltyForm = {
  isEnabled: true,
  pointsPerRupee: 0.1,
  pointsPerRupeeRedemption: 10,
  minimumRedemptionPoints: 500,
  maxRedemptionPercent: 100,
  firstVisitBonusPoints: 500,
  referralBonusPoints: 200,
  refereeBonusPoints: 0,
  birthdayMultiplier: 3,
  expiryMonths: 12,
  tierMode: 'LIFETIME',
  tierWindowMonths: 12,
  tierGraceDays: 30
};

export default function RestaurantSettings() {
  const [form, setForm] = useState<RestaurantForm>(INITIAL);
  const [loyaltyForm, setLoyaltyForm] = useState<LoyaltyForm>(INITIAL_LOYALTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'general' | 'compliance' | 'payments' | 'bookings' | 'operations' | 'loyalty'>('general');
  const [newCategory, setNewCategory] = useState('');
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);

  const [qzStatus, setQzStatus] = useState<'checking' | 'connected' | 'disconnected'>('disconnected');
  const [qzTesting, setQzTesting] = useState(false);

  const {
    qzConnected,
    checking: qzChecking,
    printers,
    discovering,
    kitchenPrinter,
    checkStatus,
    discoverPrinters,
    setKitchenPrinter,
  } = useQZTray();

  useEffect(() => {
    if (qzChecking) setQzStatus('checking');
    else setQzStatus(qzConnected ? 'connected' : 'disconnected');
  }, [qzConnected, qzChecking]);

  useEffect(() => {
    (async () => {
      try {
        const [resInfo, resLoyalty] = await Promise.all([
          api.get('/restaurant/info'),
          api.get('/loyalty/settings')
        ]);
        
        const data = resInfo.data;
        setForm({
          name: data.name || '',
          address: data.address || '',
          contactNumber: data.contactNumber || '',
          gstin: data.gstin || '',
          fssaiNumber: data.fssaiNumber || '',
          logoUrl: data.logoUrl || '',
          upiId: data.upiId || '',
          printerName: data.printerName || '',
          businessType: data.businessType || 'Bakery',
          bookingCategories: data.bookingCategories?.length ? data.bookingCategories : ['Cake Pre-order', 'Sweets Box'],
          defaultBookingCategory: data.defaultBookingCategory || 'Cake Pre-order',
          autoCloseSettings: {
            autoCloseEnabled: data.autoCloseSettings?.autoCloseEnabled ?? true,
            storeCloseTime: data.autoCloseSettings?.storeCloseTime || '00:00',
            firstSweepMinAgeHours: data.autoCloseSettings?.firstSweepMinAgeHours ?? 2,
            finalSweepTime: data.autoCloseSettings?.finalSweepTime || '03:00',
          },
          gstLineLevelDiscountAllocation: Boolean(data.gstLineLevelDiscountAllocation),
        });
        try {
          if (data.printerName) localStorage.setItem('qz_receipt_printer', data.printerName);
        } catch { /* ignore */ }

        const lData = resLoyalty.data?.settings;
        if (lData) {
          setLoyaltyForm({
            isEnabled: lData.isEnabled ?? true,
            pointsPerRupee: lData.pointsPerRupee ?? 0.1,
            pointsPerRupeeRedemption: lData.pointsPerRupeeRedemption ?? 10,
            minimumRedemptionPoints: lData.minimumRedemptionPoints ?? 500,
            maxRedemptionPercent: lData.maxRedemptionPercent ?? 100,
            firstVisitBonusPoints: lData.firstVisitBonusPoints ?? 500,
            referralBonusPoints: lData.referralBonusPoints ?? 200,
            refereeBonusPoints: lData.refereeBonusPoints ?? 0,
            birthdayMultiplier: lData.birthdayMultiplier ?? 3,
            expiryMonths: lData.expiryMonths ?? 12,
            tierMode: lData.tierMode ?? 'LIFETIME',
            tierWindowMonths: lData.tierWindowMonths ?? 12,
            tierGraceDays: lData.tierGraceDays ?? 30
          });
        }
      } catch {
        showToast('error', 'Failed to load restaurant info');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const testQZConnection = async () => {
    setQzTesting(true);
    try {
      const ok = await checkStatus(true);
      setQzStatus(ok ? 'connected' : 'disconnected');
      if (ok) {
        await printTestReceipt(form.printerName || null);
        showToast('success', 'Connection successful! Printing test receipt...');
      } else {
        showToast('error', 'QZ Tray is not connected. Make sure it is running.');
      }
    } catch (err: any) {
      showToast('error', 'Connected, but print failed: ' + (err.message || 'Check printer.'));
    } finally {
      setQzTesting(false);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    
    if (!form.name.trim()) {
      showToast('error', 'Business Name is required.');
      setActiveTab('general');
      return;
    }

    try {
      setSaving(true);
      await Promise.all([
        api.patch('/restaurant/info', form),
        api.put('/loyalty/settings', loyaltyForm)
      ]);
      try {
        if (form.printerName.trim()) {
          localStorage.setItem('qz_receipt_printer', form.printerName.trim());
        } else {
          localStorage.removeItem('qz_receipt_printer');
        }
      } catch { /* ignore */ }
      setKitchenPrinter(kitchenPrinter.trim());
      showToast('success', 'Settings saved successfully!');
    } catch (err: any) {
      showToast('error', err?.response?.data?.error || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const addCategory = () => {
    if (!newCategory.trim() || form.bookingCategories.includes(newCategory.trim())) return;
    setForm(prev => ({
      ...prev,
      bookingCategories: [...prev.bookingCategories, newCategory.trim()]
    }));
    setNewCategory('');
  };

  const removeCategory = (cat: string) => {
    setForm(prev => ({
      ...prev,
      bookingCategories: prev.bookingCategories.filter(c => c !== cat),
      defaultBookingCategory: prev.defaultBookingCategory === cat 
        ? (prev.bookingCategories.filter(c => c !== cat)[0] || '')
        : prev.defaultBookingCategory
    }));
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      setIsUploadingLogo(true);
      const uploadData = new FormData();
      uploadData.append('images', files[0]);
      
      const res = await api.post('/menu/upload', uploadData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000,
      });
      
      if (res.data.urls && res.data.urls.length > 0) {
        setForm(f => ({ ...f, logoUrl: res.data.urls[0] }));
        showToast('success', 'Logo uploaded successfully');
      }
    } catch (error: any) {
      showToast('error', error?.response?.data?.error || 'Failed to upload logo');
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const hasUpi = Boolean(form.upiId?.trim());

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 size={40} className="animate-spin text-maroon" />
      </div>
    );
  }

  const tabs = [
    { id: 'general', label: 'General', icon: <Store size={18} /> },
    { id: 'compliance', label: 'Compliance', icon: <FileText size={18} /> },
    { id: 'payments', label: 'Payments & Printing', icon: <CreditCard size={18} /> },
    { id: 'bookings', label: 'Bookings & Modules', icon: <BookOpen size={18} /> },
    { id: 'operations', label: 'Order Auto-Close', icon: <Clock size={18} /> },
    { id: 'loyalty', label: 'Loyalty & CRM', icon: <Award size={18} /> },
  ] as const;

  return (
    <div className="max-w-6xl mx-auto flex flex-col md:flex-row gap-8 pb-12">
      {toast && (
        <div className={`fixed top-6 right-6 z-50 flex items-center gap-3 px-5 py-3.5 rounded-xl shadow-2xl font-semibold text-white transition-all duration-300 ${toast.type === 'success' ? 'bg-green-600' : 'bg-red-600'}`}>
          {toast.type === 'success' ? <CheckCircle size={18} /> : <AlertCircle size={18} />}
          {toast.msg}
        </div>
      )}

      {/* Sidebar Navigation */}
      <div className="w-full md:w-64 flex-shrink-0">
        <div className="sticky top-6">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 bg-gradient-to-br from-maroon to-saffron text-white rounded-2xl shadow-apple-sm flex items-center justify-center shrink-0">
              <Settings size={20} />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#1D1D1F] tracking-tight">System Settings</h1>
              <p className="text-xs text-gray-500 font-semibold mt-0.5">Workspace configuration</p>
            </div>
          </div>

          <nav className="space-y-1">
            {tabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                  activeTab === tab.id
                    ? 'bg-white text-maroon shadow-apple-sm border border-black/[0.06]'
                    : 'text-gray-600 hover:bg-black/[0.04] hover:text-[#1D1D1F] border border-transparent'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1">
        <form onSubmit={handleSave} className="space-y-6">
          {/* General Tab */}
          <div className={activeTab === 'general' ? 'block' : 'hidden'}>
            <div className="apple-card overflow-hidden">
              <div className="px-6 py-4 border-b border-black/[0.06] bg-[#FBFBFD]">
                <h2 className="font-bold text-[#1D1D1F] text-lg tracking-tight">General Information</h2>
                <p className="text-xs font-medium text-gray-500">Your core business identity details.</p>
              </div>
              <div className="p-6 grid grid-cols-1 gap-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Business Name <span className="text-red-500">*</span></label>
                    <input
                      type="text" value={form.name}
                      onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                      placeholder="e.g., Saffron Palace"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon focus:border-transparent transition"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Business Type</label>
                    <select
                      value={form.businessType}
                      onChange={e => setForm(f => ({ ...f, businessType: e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon focus:border-transparent transition bg-white"
                    >
                      <option value="Restaurant">Restaurant</option>
                      <option value="Bakery">Bakery</option>
                      <option value="Sweets Shop">Sweets Shop</option>
                      <option value="Cafe">Cafe</option>
                      <option value="Retail">Retail Store</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5"><MapPin size={14} /> Address</label>
                    <textarea
                      rows={2} value={form.address}
                      onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
                      placeholder="Full business address"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon focus:border-transparent transition resize-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Contact Number</label>
                    <input
                      type="text" value={form.contactNumber}
                      onChange={e => setForm(f => ({ ...f, contactNumber: e.target.value }))}
                      placeholder="e.g. +91 9XXXXXXXXX"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon focus:border-transparent transition"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1.5">Restaurant Logo</label>
                  {!form.logoUrl ? (
                    <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-gray-300 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors bg-white">
                      <div className="flex flex-col items-center justify-center pt-5 pb-6">
                        {isUploadingLogo ? (
                          <Loader2 size={24} className="text-gray-400 mb-2 animate-spin" />
                        ) : (
                          <Upload size={24} className="text-gray-400 mb-2" />
                        )}
                        <p className="mb-1 text-sm text-gray-500 font-semibold">
                          {isUploadingLogo ? 'Uploading...' : 'Click to upload logo'}
                        </p>
                        <p className="text-xs text-gray-400">PNG, JPG up to 5MB</p>
                      </div>
                      <input type="file" className="hidden" accept="image/*" onChange={handleLogoUpload} disabled={isUploadingLogo} />
                    </label>
                  ) : (
                    <div className="flex items-start gap-4 p-4 border border-gray-200 rounded-xl bg-gray-50">
                      <div className="w-24 h-24 bg-white rounded-lg border border-gray-200 flex items-center justify-center overflow-hidden shrink-0">
                        <img src={getMediaUrl(form.logoUrl)} alt="Restaurant Logo" className="w-full h-full object-contain p-2" />
                      </div>
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-gray-800 mb-1">Logo Uploaded</p>
                        <p className="text-xs text-gray-500 mb-3">This logo will be displayed on your digital receipts and PDFs.</p>
                        <div className="flex gap-2">
                          <label className="px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-50 cursor-pointer shadow-sm transition-colors flex items-center gap-1">
                            {isUploadingLogo ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                            {isUploadingLogo ? 'Uploading...' : 'Change Logo'}
                            <input type="file" className="hidden" accept="image/*" onChange={handleLogoUpload} disabled={isUploadingLogo} />
                          </label>
                          <button
                            type="button"
                            onClick={() => setForm(f => ({ ...f, logoUrl: '' }))}
                            className="px-3 py-1.5 bg-white border border-red-200 rounded-lg text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer shadow-sm transition-colors flex items-center gap-1"
                          >
                            <Trash2 size={14} /> Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Compliance Tab */}
          <div className={activeTab === 'compliance' ? 'block' : 'hidden'}>
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b bg-gray-50">
                <h2 className="font-bold text-gray-800 text-lg">Tax & Compliance</h2>
                <p className="text-xs text-gray-500">Legal registration details for invoicing.</p>
              </div>
              <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1.5">GSTIN</label>
                  <input
                    type="text" value={form.gstin}
                    onChange={e => setForm(f => ({ ...f, gstin: e.target.value.toUpperCase() }))}
                    placeholder="22AAAAA0000A1Z5" maxLength={15}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon focus:border-transparent transition uppercase"
                  />
                  <p className="text-xs text-gray-400 mt-1">15-character GST Identification Number</p>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1.5">FSSAI License Number</label>
                  <input
                    type="text" value={form.fssaiNumber}
                    onChange={e => setForm(f => ({ ...f, fssaiNumber: e.target.value }))}
                    placeholder="12345678901234" maxLength={14}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon focus:border-transparent transition"
                  />
                  <p className="text-xs text-gray-400 mt-1">14-digit FSSAI food license number</p>
                </div>
                <div className="md:col-span-2 pt-4 border-t border-gray-100">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.gstLineLevelDiscountAllocation}
                      onChange={e => setForm(f => ({ ...f, gstLineLevelDiscountAllocation: e.target.checked }))}
                      className="mt-1 h-4 w-4 rounded border-gray-300 text-maroon focus:ring-maroon"
                    />
                    <div>
                      <span className="block text-sm font-semibold text-gray-800">
                        Line-level GST allocation for coupons &amp; vouchers
                      </span>
                      <span className="block text-xs text-gray-500 mt-0.5 leading-relaxed">
                        When enabled, discounts from coupons or vouchers with per-item/category allocations are deducted
                        from those specific lines before extracting GST across 0%/5%/12%/18% slabs. Tier, points, and
                        manual discounts remain proportional across the bill. Confirm with your CA before enabling.
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Payments & Printing Tab */}
          <div className={activeTab === 'payments' ? 'block' : 'hidden'}>
            <div className="space-y-6">
              {/* UPI */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b bg-gray-50">
                  <h2 className="font-bold text-gray-800 text-lg flex items-center gap-2"><QrCode size={18} className="text-maroon"/> Digital Payments</h2>
                  <p className="text-xs text-gray-500">Configure your UPI receiving account.</p>
                </div>
                <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">UPI ID / VPA</label>
                    <input
                      type="text" value={form.upiId}
                      onChange={e => setForm(f => ({ ...f, upiId: e.target.value.trim() }))}
                      placeholder="yourrestaurant@upi"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon focus:border-transparent transition"
                    />
                    <p className="text-xs text-gray-400 mt-2 leading-relaxed">
                      Embedded in thermal receipt QR codes for instant scans.
                    </p>
                    <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                      <p className="text-xs text-amber-800 font-semibold">⚠️ Verify this ID carefully to avoid misdirected payments.</p>
                    </div>
                  </div>
                  <div className="flex flex-col items-center border-l pl-8">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-4">Live Preview</p>
                    {hasUpi ? (
                      <div className="p-3 bg-white border-2 border-gray-200 rounded-2xl shadow-sm">
                        <UpiQrCode upiId={form.upiId} payeeName={form.name || 'Restaurant'} size={128} className="w-32 h-32" />
                        <p className="text-center text-xs font-mono text-gray-600 mt-2 truncate w-32">{form.upiId}</p>
                      </div>
                    ) : (
                      <div className="w-32 h-32 border-2 border-dashed border-gray-300 rounded-2xl flex flex-col items-center justify-center text-gray-400">
                        <QrCode size={32} className="mb-2 opacity-40" />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Printing */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b bg-gray-50">
                  <h2 className="font-bold text-gray-800 text-lg flex items-center gap-2"><Printer size={18} className="text-maroon"/> Receipt Printing</h2>
                  <p className="text-xs text-gray-500">Configure silent thermal printing via QZ Tray.</p>
                </div>
                <div className="p-6 space-y-6">
                  <div className={`flex flex-col md:flex-row items-start md:items-center justify-between p-4 rounded-xl border ${qzStatus === 'connected' ? 'bg-green-50 border-green-200' : qzStatus === 'checking' ? 'bg-yellow-50 border-yellow-200' : 'bg-red-50 border-red-200'}`}>
                    <div className="flex items-center gap-3 mb-3 md:mb-0">
                      {qzStatus === 'connected' ? <Wifi size={24} className="text-green-600" /> : <WifiOff size={24} className="text-red-500" />}
                      <div>
                        <p className={`font-bold ${qzStatus === 'connected' ? 'text-green-800' : 'text-red-800'}`}>
                          QZ Tray {qzStatus === 'connected' ? 'Connected' : qzStatus === 'checking' ? 'Checking…' : 'Disconnected'}
                        </p>
                        <p className="text-xs text-gray-600 mt-0.5">Required for background printing.</p>
                      </div>
                    </div>
                    <div className="flex gap-2 w-full md:w-auto">
                      <button type="button" onClick={testQZConnection} disabled={qzTesting} className="flex-1 md:flex-none justify-center flex items-center gap-1.5 px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm font-bold text-gray-700 hover:bg-gray-50 shadow-sm disabled:opacity-60">
                        {qzTesting ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                        Test System
                      </button>
                    </div>
                  </div>

                  <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-bold text-blue-900 mb-1">New Setup? Install the Security Certificate</h3>
                      <p className="text-xs text-blue-800 leading-relaxed max-w-lg">
                        To enable silent printing and prevent the "Untrusted website" popup, download this certificate and place it in your QZ Tray <strong>Resources</strong> folder, replacing the default <code className="bg-blue-100 px-1 py-0.5 rounded">override.crt</code>.
                      </p>
                    </div>
                    <a href="/override.crt" download="override.crt" className="flex-shrink-0 px-4 py-2.5 bg-blue-600 text-white font-bold rounded-xl text-xs hover:bg-blue-700 transition shadow-sm flex items-center gap-2">
                      <FileText size={16} /> Download override.crt
                    </a>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-sm font-semibold text-gray-700">Receipt Printer Name (Billing & POS)</label>
                      <button type="button" onClick={discoverPrinters} disabled={discovering} className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 disabled:opacity-60">
                        <RefreshCw size={12} className={discovering ? 'animate-spin' : ''} /> {discovering ? 'Discovering…' : 'Discover / Refresh List'}
                      </button>
                    </div>
                    {printers.length > 0 && (
                      <select
                        value={form.printerName}
                        onChange={e => setForm(f => ({ ...f, printerName: e.target.value }))}
                        className="w-full mb-3 border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon bg-gray-50 outline-none"
                      >
                        <option value="">— select from detected printers —</option>
                        {printers.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    )}
                    <input
                      type="text" value={form.printerName}
                      onChange={e => setForm(f => ({ ...f, printerName: e.target.value }))}
                      placeholder="e.g. EPSON TM-T88V"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon outline-none"
                    />
                  </div>

                  <div className="pt-4 border-t border-gray-100">
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-sm font-semibold text-gray-700">Kitchen Printer Name (KDS Auto-Print KOTs)</label>
                      <span className="text-[11px] font-semibold text-gray-400">Saved per terminal</span>
                    </div>
                    {printers.length > 0 && (
                      <select
                        value={kitchenPrinter}
                        onChange={e => setKitchenPrinter(e.target.value)}
                        className="w-full mb-3 border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon bg-gray-50 outline-none"
                      >
                        <option value="">— select kitchen printer (optional) —</option>
                        {printers.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    )}
                    <input
                      type="text"
                      value={kitchenPrinter}
                      onChange={e => setKitchenPrinter(e.target.value)}
                      placeholder="e.g. KOT-Printer-80mm (leave blank to disable KDS auto-print)"
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon outline-none"
                    />
                    <p className="text-xs text-gray-400 mt-1.5">
                      When set, new KOTs arriving on the Kitchen Display automatically print on this printer via QZ Tray.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Bookings & Modules Tab */}
          <div className={activeTab === 'bookings' ? 'block' : 'hidden'}>
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b bg-gray-50">
                <h2 className="font-bold text-gray-800 text-lg">Booking & Reservation Module</h2>
                <p className="text-xs text-gray-500">Customize the booking system for your specific business type.</p>
              </div>
              <div className="p-6 space-y-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-3">Active Booking Categories</label>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {form.bookingCategories.map(cat => (
                      <div key={cat} className="flex items-center gap-2 px-3 py-1.5 bg-gray-100 text-gray-800 rounded-lg text-sm font-medium border border-gray-200">
                        {cat}
                        <button type="button" onClick={() => removeCategory(cat)} className="text-gray-400 hover:text-red-500 transition-colors">
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newCategory}
                      onChange={e => setNewCategory(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addCategory())}
                      placeholder="e.g. Custom Cake Order, Wedding Catering"
                      className="flex-1 border border-gray-200 rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-maroon outline-none"
                    />
                    <button type="button" onClick={addCategory} className="px-4 py-2 bg-gray-900 text-white font-bold rounded-xl text-sm hover:bg-gray-800 transition-colors flex items-center gap-1.5">
                      <Plus size={16} /> Add
                    </button>
                  </div>
                </div>

                <div className="pt-4 border-t border-gray-100">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Default Category for New Bookings</label>
                  <select
                    value={form.defaultBookingCategory}
                    onChange={e => setForm(f => ({ ...f, defaultBookingCategory: e.target.value }))}
                    className="w-full max-w-md border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon outline-none bg-white"
                  >
                    {form.bookingCategories.length === 0 && <option value="">No categories available</option>}
                    {form.bookingCategories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Order Auto-Close & EOD Sweep Tab */}
          <div className={activeTab === 'operations' ? 'block' : 'hidden'}>
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b bg-gray-50 flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-bold text-gray-800 text-lg">End-of-Day Open Order Auto-Close</h2>
                  <p className="text-xs text-gray-500">
                    Automatically close lingering open orders at store closing / midnight and clean up late-night orders in IST.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      autoCloseSettings: {
                        ...f.autoCloseSettings,
                        autoCloseEnabled: !f.autoCloseSettings.autoCloseEnabled,
                      },
                    }))
                  }
                  className={`w-12 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                    form.autoCloseSettings.autoCloseEnabled ? 'bg-green-500' : 'bg-gray-300'
                  }`}
                >
                  <div
                    className={`w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${
                      form.autoCloseSettings.autoCloseEnabled ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className={`p-6 space-y-6 ${!form.autoCloseSettings.autoCloseEnabled ? 'opacity-50 pointer-events-none' : ''}`}>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                      Store Close / Midnight Sweep (IST)
                    </label>
                    <input
                      type="time"
                      value={form.autoCloseSettings.storeCloseTime}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          autoCloseSettings: {
                            ...f.autoCloseSettings,
                            storeCloseTime: e.target.value || '00:00',
                          },
                        }))
                      }
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon outline-none"
                    />
                    <p className="text-xs text-gray-400 mt-1.5">Default 00:00 (12:00 AM midnight)</p>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                      Minimum Order Age at First Sweep (Hours)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      step={0.5}
                      value={form.autoCloseSettings.firstSweepMinAgeHours}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          autoCloseSettings: {
                            ...f.autoCloseSettings,
                            firstSweepMinAgeHours: Math.max(0, Math.min(24, Number(e.target.value) || 0)),
                          },
                        }))
                      }
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon outline-none"
                    />
                    <p className="text-xs text-gray-400 mt-1.5">Default 2 hrs (newer orders stay open)</p>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                      Final Late-Night Cleanup Time (IST)
                    </label>
                    <input
                      type="time"
                      value={form.autoCloseSettings.finalSweepTime}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          autoCloseSettings: {
                            ...f.autoCloseSettings,
                            finalSweepTime: e.target.value || '03:00',
                          },
                        }))
                      }
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon outline-none"
                    />
                    <p className="text-xs text-gray-400 mt-1.5">Default 03:00 (3:00 AM closes all)</p>
                  </div>
                </div>

                <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-4 text-xs text-amber-900 space-y-1">
                  <p className="font-bold">How your current schedule works:</p>
                  <p>
                    1. At <strong>{form.autoCloseSettings.storeCloseTime} IST</strong>, any open order older than{' '}
                    <strong>{form.autoCloseSettings.firstSweepMinAgeHours} hour(s)</strong> is closed automatically, its table is freed, and pending KOTs clear from Kitchen Display.
                  </p>
                  <p>
                    2. Orders younger than <strong>{form.autoCloseSettings.firstSweepMinAgeHours} hour(s)</strong> stay open for late-night service and are automatically closed at{' '}
                    <strong>{form.autoCloseSettings.finalSweepTime} IST</strong>.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Loyalty & CRM Tab */}
          <div className={activeTab === 'loyalty' ? 'block' : 'hidden'}>
            <div className="space-y-6">
              {/* Program Toggle */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-bold text-gray-800 text-base">Enable Loyalty Program</h2>
                  <p className="text-xs text-gray-500 mt-0.5">When disabled, customers do not earn points, redeem points, or receive tier discounts.</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={loyaltyForm.isEnabled}
                    onChange={e => setLoyaltyForm(f => ({ ...f, isEnabled: e.target.checked }))}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:bg-maroon after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full"></div>
                </label>
              </div>

              {/* Rolling Tiers & Link to Loyalty Engine */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b bg-gray-50 flex items-center justify-between gap-4">
                  <div>
                    <h2 className="font-bold text-gray-800 text-lg">Tier Calculation Mode</h2>
                    <p className="text-xs text-gray-500">Choose lifetime spend or rolling window with grace period.</p>
                  </div>
                  <a
                    href="/loyalty"
                    className="px-3.5 py-2 bg-maroon text-white rounded-xl text-xs font-bold hover:bg-maroon/90 shrink-0"
                  >
                    Open Loyalty Engine →
                  </a>
                </div>
                <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Tier Mode</label>
                    <select
                      value={loyaltyForm.tierMode}
                      onChange={e => setLoyaltyForm(f => ({ ...f, tierMode: e.target.value as 'LIFETIME' | 'ROLLING' }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    >
                      <option value="LIFETIME">LIFETIME</option>
                      <option value="ROLLING">ROLLING</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Window (Months)</label>
                    <input
                      type="number" min="1" max="60" value={loyaltyForm.tierWindowMonths}
                      onChange={e => setLoyaltyForm(f => ({ ...f, tierWindowMonths: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Grace Period (Days)</label>
                    <input
                      type="number" min="0" max="180" value={loyaltyForm.tierGraceDays}
                      onChange={e => setLoyaltyForm(f => ({ ...f, tierGraceDays: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                  </div>
                </div>
              </div>

              {/* Earning Rules */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b bg-gray-50">
                  <h2 className="font-bold text-gray-800 text-lg">Points Earning Rules</h2>
                  <p className="text-xs text-gray-500">Configure how customers earn loyalty points on their bills.</p>
                </div>
                <div className="p-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Earning Rate (Points per ₹1 Spent)</label>
                    <div className="flex items-center gap-3">
                      <input
                        type="number" step="0.01" value={loyaltyForm.pointsPerRupee}
                        onChange={e => setLoyaltyForm(f => ({ ...f, pointsPerRupee: +e.target.value }))}
                        className="w-48 border border-gray-200 rounded-xl px-4 py-2.5 text-sm font-mono focus:ring-2 focus:ring-maroon transition"
                      />
                      <span className="text-sm font-medium text-gray-600">
                        = 1 point for every ₹{1 / (loyaltyForm.pointsPerRupee || 1)} spent
                      </span>
                    </div>
                    <p className="text-xs text-gray-400 mt-2">Example: 0.1 means customer gets 10 points on a ₹100 bill.</p>
                  </div>
                </div>
              </div>

              {/* Redemption Rules */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b bg-gray-50">
                  <h2 className="font-bold text-gray-800 text-lg">Points Redemption & Value</h2>
                  <p className="text-xs text-gray-500">Configure how much points are worth and when they can be used.</p>
                </div>
                <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Redemption Value (Points = ₹1)</label>
                    <div className="flex items-center gap-3">
                      <input
                        type="number" step="1" value={loyaltyForm.pointsPerRupeeRedemption}
                        onChange={e => setLoyaltyForm(f => ({ ...f, pointsPerRupeeRedemption: +e.target.value }))}
                        className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                      />
                    </div>
                    <p className="text-xs text-gray-400 mt-2">Example: 10 means 10 points gives ₹1 discount.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Minimum Points to Redeem</label>
                    <input
                      type="number" step="1" value={loyaltyForm.minimumRedemptionPoints}
                      onChange={e => setLoyaltyForm(f => ({ ...f, minimumRedemptionPoints: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                    <p className="text-xs text-gray-400 mt-2">Customers must have at least this many points to use them.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Points Expiry (Months)</label>
                    <input
                      type="number" step="1" min="0" value={loyaltyForm.expiryMonths}
                      onChange={e => setLoyaltyForm(f => ({ ...f, expiryMonths: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                    <p className="text-xs text-gray-400 mt-2">Set to 0 to never expire points.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Max Redemption (% of Bill)</label>
                    <input
                      type="number" step="1" min="0" max="100" value={loyaltyForm.maxRedemptionPercent}
                      onChange={e => setLoyaltyForm(f => ({ ...f, maxRedemptionPercent: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                    <p className="text-xs text-gray-400 mt-2">Maximum % of the bill (after other discounts) payable with points.</p>
                  </div>
                </div>
              </div>

              {/* Bonus Rules */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b bg-gray-50">
                  <h2 className="font-bold text-gray-800 text-lg">Bonus Features</h2>
                  <p className="text-xs text-gray-500">Reward customers for special events.</p>
                </div>
                <div className="p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">First Visit Bonus Points</label>
                    <input
                      type="number" step="1" min="0" value={loyaltyForm.firstVisitBonusPoints}
                      onChange={e => setLoyaltyForm(f => ({ ...f, firstVisitBonusPoints: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Referrer Bonus Points</label>
                    <input
                      type="number" step="1" min="0" value={loyaltyForm.referralBonusPoints}
                      onChange={e => setLoyaltyForm(f => ({ ...f, referralBonusPoints: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Referee Bonus Points</label>
                    <input
                      type="number" step="1" min="0" value={loyaltyForm.refereeBonusPoints}
                      onChange={e => setLoyaltyForm(f => ({ ...f, refereeBonusPoints: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                    <p className="text-xs text-gray-400 mt-2">Awarded to new customer signing up with a code.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1.5">Birthday Multiplier</label>
                    <input
                      type="number" step="0.1" value={loyaltyForm.birthdayMultiplier}
                      onChange={e => setLoyaltyForm(f => ({ ...f, birthdayMultiplier: +e.target.value }))}
                      className="w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-maroon transition"
                    />
                    <p className="text-xs text-gray-400 mt-2">Example: 2.0 = Double points.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="sticky bottom-4 z-10 flex items-center justify-between bg-white/90 backdrop-blur-xl border border-black/[0.08] shadow-apple-float rounded-2xl px-5 py-3">
            <p className="text-xs font-semibold text-gray-500 hidden sm:block">
              Changes apply across invoices, receipts, and connected stations.
            </p>
            <button
              type="submit"
              disabled={saving}
              className="ml-auto flex items-center gap-2 px-6 py-2.5 bg-maroon text-white font-bold text-sm tracking-tight rounded-full shadow-apple-sm hover:bg-maroon/90 transition-all active:scale-[0.98] disabled:opacity-60"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
