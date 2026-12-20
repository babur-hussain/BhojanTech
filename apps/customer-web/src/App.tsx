import { BrowserRouter, Routes, Route, useParams, useSearchParams, useNavigate, Navigate } from 'react-router-dom';
import { Menu } from './pages/Menu';
import { Checkout } from './pages/Checkout';
import { Tracking } from './pages/Tracking';
import { Login } from './pages/Login';
import { Onboarding } from './pages/Onboarding';
import { MyAccount } from './pages/MyAccount';
import { Rewards } from './pages/Rewards';
import { Wallet } from './pages/Wallet';
import { GiftCards } from './pages/GiftCards';
import { History } from './pages/History';
import { NotificationPreferences } from './pages/NotificationPreferences';
import { Unsubscribe } from './pages/Unsubscribe';
import { TableOrder } from './pages/TableOrder';
import { ItemDetail } from './pages/ItemDetail';
import { useCartStore } from './store/cartStore';
import { verifyTableQrSession } from './services/api';
import { useEffect, useState } from 'react';
import { ShieldAlert, Loader2, ArrowLeft } from 'lucide-react';

// Wrapper to cryptographically verify Table QR links & prevent URL-editing tampering
const TableResolver = () => {
  const { restaurantId, tableNumber } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const setVerifiedTableSession = useCartStore((s) => s.setVerifiedTableSession);
  const setTakeawayContext = useCartStore((s) => s.setTakeawayContext);
  const activeTableSessionToken = useCartStore((s) => s.tableSessionToken);
  const activeRestaurantId = useCartStore((s) => s.restaurantId);
  const activeTableDisplayNumber = useCartStore((s) => s.tableDisplayNumber);

  const [status, setStatus] = useState<'verifying' | 'error' | 'confirm_leave_table'>('verifying');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let cancelled = false;

    if (!restaurantId) {
      setStatus('error');
      setErrorMessage('Invalid restaurant link.');
      return;
    }

    // Dine-in Table QR link: /table/:restaurantId/:tableId?v=...&sig=...
    if (tableNumber) {
      const sig = searchParams.get('sig') || '';
      const v = searchParams.get('v') || '';

      if (!sig || !v) {
        setStatus('error');
        setErrorMessage(
          'This table URL cannot be opened directly or has been edited. Please scan the official QR code on your table.'
        );
        return;
      }

      setStatus('verifying');
      verifyTableQrSession({ restaurantId, tableId: tableNumber, v, sig })
        .then((res) => {
          if (cancelled) return;
          if (!res?.tableSessionToken || !res?.table?._id) {
            setStatus('error');
            setErrorMessage('Could not verify your table QR session. Please re-scan the QR code.');
            return;
          }
          setVerifiedTableSession({
            restaurantId,
            branchId: res.table.branchId || null,
            tableId: String(res.table._id),
            tableDisplayNumber: res.table.number || null,
            tableSessionToken: res.tableSessionToken,
          });
          navigate('/menu', { replace: true });
        })
        .catch((err) => {
          if (cancelled) return;
          setStatus('error');
          setErrorMessage(
            err?.response?.data?.error ||
              'Invalid or tampered table QR link. Please scan the QR code printed on your table.'
          );
        });

      return () => {
        cancelled = true;
      };
    }

    // Takeaway / Direct Link (/order/:restaurantId)
    // If customer is currently inside an active verified dine-in table session for a different restaurant,
    // require explicit confirmation rather than silently switching menus via URL tampering.
    if (activeTableSessionToken && activeRestaurantId && activeRestaurantId !== restaurantId) {
      setStatus('confirm_leave_table');
      return;
    }

    setTakeawayContext(restaurantId);
    navigate('/menu', { replace: true });
  }, [
    restaurantId,
    tableNumber,
    searchParams,
    navigate,
    setVerifiedTableSession,
    setTakeawayContext,
    activeTableSessionToken,
    activeRestaurantId,
  ]);

  if (status === 'confirm_leave_table' && restaurantId) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-14 h-14 bg-amber-100 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
          <ShieldAlert size={28} />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">Active Table Session</h2>
        <p className="text-sm text-gray-600 mb-6 max-w-xs">
          You are currently checked in at{' '}
          <span className="font-semibold text-gray-900">
            Table {activeTableDisplayNumber || ''}
          </span>
          . Switching to another restaurant link will exit your active table session and clear your cart.
        </p>
        <div className="w-full max-w-xs space-y-2.5">
          <button
            type="button"
            onClick={() => navigate('/menu', { replace: true })}
            className="w-full bg-brand-600 text-white font-bold py-3 rounded-xl shadow-sm hover:bg-brand-700 flex items-center justify-center gap-2"
          >
            <ArrowLeft size={16} /> Stay at Current Table
          </button>
          <button
            type="button"
            onClick={() => {
              setTakeawayContext(restaurantId);
              navigate('/menu', { replace: true });
            }}
            className="w-full border border-gray-300 text-gray-700 font-semibold py-2.5 rounded-xl hover:bg-gray-100 text-sm"
          >
            Leave Table & Open Takeaway Menu
          </button>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mb-4">
          <ShieldAlert size={32} />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">Invalid Table QR Link</h2>
        <p className="text-sm text-gray-600 mb-6 max-w-xs leading-relaxed">
          {errorMessage || 'Please scan the QR code printed on your table to view the menu and place an order.'}
        </p>
        {activeTableSessionToken && activeRestaurantId && (
          <button
            type="button"
            onClick={() => navigate('/menu', { replace: true })}
            className="w-full max-w-xs bg-brand-600 text-white font-bold py-3 px-5 rounded-xl shadow-sm hover:bg-brand-700 flex items-center justify-center gap-2"
          >
            <ArrowLeft size={16} /> Return to Table {activeTableDisplayNumber || 'Menu'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-6 text-center">
      <Loader2 className="w-8 h-8 text-brand-600 animate-spin mb-3" />
      <p className="text-sm font-semibold text-gray-700">Verifying your table session...</p>
    </div>
  );
};

function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-gray-50 pb-24 font-sans max-w-md mx-auto relative shadow-2xl overflow-hidden">
        <Routes>
          {/* Direct link for Takeaway/Delivery: /order/:restaurantId */}
          <Route path="/order/:restaurantId" element={<TableResolver />} />

          {/* QR Scan link for Dine-in: /table/:restaurantId/:tableNumber */}
          <Route path="/table/:restaurantId/:tableNumber" element={<TableResolver />} />

          <Route path="/" element={<Navigate to="/menu" replace />} />
          <Route path="/menu" element={<Menu />} />
          <Route path="/item/:id" element={<ItemDetail />} />
          <Route path="/login" element={<Login />} />
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/table-order" element={<TableOrder />} />
          <Route path="/tracking/:orderId" element={<Tracking />} />
          <Route path="/my-account" element={<MyAccount />} />
          <Route path="/rewards" element={<Rewards />} />
          <Route path="/wallet" element={<Wallet />} />
          <Route path="/gift-cards" element={<GiftCards />} />
          <Route path="/history" element={<History />} />
          <Route path="/preferences" element={<NotificationPreferences />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />

          <Route path="*" element={<Navigate to="/menu" replace />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}

export default App;
