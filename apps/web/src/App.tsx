import React, { Suspense, lazy, type ComponentType } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { CurrencyProvider } from './context/CurrencyContext';
import { PermissionGuard } from './components/Auth/PermissionGuard';
import FeedbackProvider from './components/UI/FeedbackProvider';
import { Permission } from '@restaurant/types';
import Login from './pages/Login';
import DashboardLayout from './layouts/DashboardLayout';
import PageLoader from './components/PageLoader';

const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const AccountDeletion = lazy(() => import('./pages/AccountDeletion'));

/** Retry dynamic chunk imports once (handles stale asset hashes after a new deploy). */
function lazyRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const mod = await factory();
      sessionStorage.removeItem('resto_chunk_reload_at');
      return mod;
    } catch (err) {
      const lastReload = Number(sessionStorage.getItem('resto_chunk_reload_at') || 0);
      if (!lastReload || Date.now() - lastReload > 10_000) {
        sessionStorage.setItem('resto_chunk_reload_at', String(Date.now()));
        window.location.reload();
      }
      throw err;
    }
  });
}

const SetupRestaurant = lazyRetry(() => import('./pages/SetupRestaurant'));
const BranchManagement = lazyRetry(() => import('./pages/BranchManagement'));
const MenuManagement = lazyRetry(() => import('./pages/Menu'));
const Tables = lazyRetry(() => import('./pages/Tables'));
const OrderDetails = lazyRetry(() => import('./pages/OrderDetails'));
const KDS = lazyRetry(() => import('./pages/KDS'));
const LiveOrders = lazyRetry(() => import('./pages/LiveOrders'));
const BillingScreen = lazyRetry(() => import('./pages/BillingScreen'));
const InvoiceScreen = lazyRetry(() => import('./pages/InvoiceScreen'));
const EODReport = lazyRetry(() => import('./pages/EODReport'));
const Inventory = lazyRetry(() => import('./pages/Inventory'));
const StaffManagement = lazyRetry(() => import('./pages/StaffManagement'));
const AnalyticsDashboard = lazyRetry(() => import('./pages/AnalyticsDashboard'));
const ReportsPage = lazyRetry(() => import('./pages/ReportsPage'));
const DeliveryOrdersLive = lazyRetry(() => import('./pages/DeliveryOrdersLive'));
const IntegrationsSettings = lazyRetry(() => import('./pages/IntegrationsSettings'));
const Customers = lazyRetry(() => import('./pages/Customers'));
const CustomerLedger = lazyRetry(() => import('./pages/CustomerLedger'));
const OutstandingReport = lazyRetry(() => import('./pages/OutstandingReport'));
const CustomerAnalytics = lazyRetry(() => import('./pages/CustomerAnalytics'));
const LoyaltyClubPage = lazyRetry(() => import('./pages/LoyaltyClubPage'));
const LiveAnalytics = lazyRetry(() => import('./pages/LiveAnalytics'));
const AccountantDashboard = lazyRetry(() => import('./pages/accounting/AccountantDashboard'));
const GSTFiling = lazyRetry(() => import('./pages/accounting/GSTFiling'));
const ProfitLoss = lazyRetry(() => import('./pages/accounting/ProfitLoss'));
const ExpenseTds = lazyRetry(() => import('./pages/accounting/ExpenseTds'));
const InvoiceRegister = lazyRetry(() => import('./pages/accounting/InvoiceRegister'));
const DirectPOS = lazyRetry(() => import('./pages/DirectPOS'));
const RestaurantSettings = lazyRetry(() => import('./pages/RestaurantSettings'));
const AllOrders = lazyRetry(() => import('./pages/AllOrders'));
const RetailItems = lazyRetry(() => import('./pages/RetailItems'));
const Bookings = lazyRetry(() => import('./pages/Bookings'));

const pg = (perms: Permission[], component: React.ReactNode, mode: 'all' | 'any' = 'all') => (
  <PermissionGuard requiredPermissions={perms} mode={mode}>{component}</PermissionGuard>
);

function RedirectToLoyaltyClub({ section }: { section: string }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (!params.get('section')) {
    params.set('section', section);
  }
  return <Navigate to={`/loyalty-club?${params.toString()}`} replace />;
}

function App() {
  return (
    <AuthProvider>
      <CurrencyProvider>
        <FeedbackProvider>
        <BrowserRouter future={{ v7_relativeSplatPath: true }}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              path="/privacy-policy"
              element={
                <Suspense fallback={<PageLoader />}>
                  <PrivacyPolicy />
                </Suspense>
              }
            />
            <Route
              path="/account-deletion"
              element={
                <Suspense fallback={<PageLoader />}>
                  <AccountDeletion />
                </Suspense>
              }
            />
            <Route
              path="/setup"
              element={
                <Suspense fallback={<PageLoader />}>
                  <SetupRestaurant />
                </Suspense>
              }
            />
            <Route
              path="/kds"
              element={
                <Suspense fallback={<PageLoader />}>
                  {pg([Permission.KITCHEN_DISPLAY_ACCESS], <KDS />)}
                </Suspense>
              }
            />

            <Route path="/" element={<DashboardLayout />}>
                <Route index element={pg([Permission.DASHBOARD_VIEW], <AnalyticsDashboard />)} />
                <Route path="pos" element={pg([Permission.POS_ACCESS], <DirectPOS />)} />
                <Route path="branches" element={pg([Permission.BRANCH_MANAGE], <BranchManagement />)} />
                <Route path="menu" element={pg([Permission.MENU_VIEW], <MenuManagement />)} />
                <Route path="tables" element={pg([Permission.TABLE_MANAGE], <Tables />)} />
                <Route path="order/:tableId" element={pg([Permission.ORDER_VIEW], <OrderDetails />)} />
                <Route path="bill/:orderId" element={pg([Permission.ORDER_VIEW], <BillingScreen />)} />
                <Route path="invoice/:invoiceId" element={pg([Permission.INVOICE_VIEW], <InvoiceScreen />)} />
                <Route path="orders" element={pg([Permission.ORDER_VIEW], <AllOrders />)} />
              <Route path="retail" element={pg([Permission.RETAIL_VIEW], <RetailItems />)} />
              <Route path="bookings" element={pg([Permission.BOOKINGS_VIEW], <Bookings />)} />
              <Route path="live-orders" element={pg([Permission.LIVE_ORDERS_VIEW], <LiveOrders />)} />
              <Route path="eod" element={pg([Permission.EOD_REPORT_VIEW], <EODReport />)} />
              <Route path="inventory" element={pg([Permission.INVENTORY_VIEW], <Inventory />)} />
              <Route path="staff" element={pg([Permission.STAFF_VIEW], <StaffManagement />)} />
              <Route path="analytics" element={pg([Permission.ANALYTICS_VIEW], <LiveAnalytics />)} />
              <Route path="insights" element={<RedirectToLoyaltyClub section="insights" />} />
              <Route path="dashboard" element={pg([Permission.DASHBOARD_VIEW], <AnalyticsDashboard />)} />
              <Route path="customers" element={pg([Permission.CUSTOMER_VIEW], <Customers />)} />
              <Route path="customer-ledger/:customerId" element={pg([Permission.CUSTOMER_VIEW], <CustomerLedger />)} />
              <Route path="reports/outstanding" element={pg([Permission.CUSTOMER_VIEW], <OutstandingReport />)} />
              <Route path="campaigns" element={<RedirectToLoyaltyClub section="campaigns" />} />
              <Route path="marketing" element={<RedirectToLoyaltyClub section="messaging" />} />
              <Route path="customer-analytics" element={pg([Permission.CUSTOMER_ANALYTICS_VIEW], <CustomerAnalytics />)} />
              <Route path="reports" element={pg([Permission.REPORTS_VIEW], <ReportsPage />)} />
              <Route path="delivery-orders" element={pg([Permission.ORDER_VIEW], <DeliveryOrdersLive />)} />
              <Route path="integrations" element={pg([Permission.SETTINGS_MANAGE], <IntegrationsSettings />)} />
              <Route
                path="loyalty-club"
                element={pg(
                  [
                    Permission.LOYALTY_MANAGE,
                    Permission.COUPON_MANAGE,
                    Permission.WALLET_MANAGE,
                    Permission.WALLET_TOPUP,
                    Permission.WALLET_REFUND,
                    Permission.WALLET_APPROVE,
                    Permission.MARKETING_MANAGE,
                    Permission.CAMPAIGN_VIEW,
                    Permission.ANALYTICS_VIEW,
                    Permission.SETTINGS_MANAGE,
                  ],
                  <LoyaltyClubPage />,
                  'any'
                )}
              />
              <Route path="loyalty" element={<RedirectToLoyaltyClub section="loyalty" />} />
              <Route path="rewards" element={<RedirectToLoyaltyClub section="rewards" />} />
              <Route path="coupons" element={<RedirectToLoyaltyClub section="coupons" />} />
              <Route path="wallet" element={<RedirectToLoyaltyClub section="wallet" />} />
              <Route path="settings" element={pg([Permission.SETTINGS_MANAGE], <RestaurantSettings />)} />
              <Route path="ca" element={pg([Permission.REPORTS_VIEW], <AccountantDashboard />)} />
              <Route path="ca/gst" element={pg([Permission.REPORTS_VIEW], <GSTFiling />)} />
              <Route path="ca/pnl" element={pg([Permission.REPORTS_VIEW], <ProfitLoss />)} />
              <Route path="ca/expenses" element={pg([Permission.REPORTS_VIEW], <ExpenseTds />)} />
              <Route path="ca/invoices" element={pg([Permission.INVOICE_VIEW], <InvoiceRegister />)} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </FeedbackProvider>
      </CurrencyProvider>
    </AuthProvider>
  );
}

export default App;
