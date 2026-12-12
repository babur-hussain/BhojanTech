import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { PermissionGuard } from './components/Auth/PermissionGuard';
import FeedbackProvider from './components/UI/FeedbackProvider';
import { Permission } from '@restaurant/types';
import Login from './pages/Login';
import DashboardLayout from './layouts/DashboardLayout';
import PageLoader from './components/PageLoader';

const SetupRestaurant = lazy(() => import('./pages/SetupRestaurant'));
const BranchManagement = lazy(() => import('./pages/BranchManagement'));
const MenuManagement = lazy(() => import('./pages/Menu'));
const Tables = lazy(() => import('./pages/Tables'));
const OrderDetails = lazy(() => import('./pages/OrderDetails'));
const KDS = lazy(() => import('./pages/KDS'));
const LiveOrders = lazy(() => import('./pages/LiveOrders'));
const BillingScreen = lazy(() => import('./pages/BillingScreen'));
const InvoiceScreen = lazy(() => import('./pages/InvoiceScreen'));
const EODReport = lazy(() => import('./pages/EODReport'));
const Inventory = lazy(() => import('./pages/Inventory'));
const StaffManagement = lazy(() => import('./pages/StaffManagement'));
const AnalyticsDashboard = lazy(() => import('./pages/AnalyticsDashboard'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const DeliveryOrdersLive = lazy(() => import('./pages/DeliveryOrdersLive'));
const IntegrationsSettings = lazy(() => import('./pages/IntegrationsSettings'));
const Customers = lazy(() => import('./pages/Customers'));
const CustomerLedger = lazy(() => import('./pages/CustomerLedger'));
const OutstandingReport = lazy(() => import('./pages/OutstandingReport'));
const Campaigns = lazy(() => import('./pages/Campaigns'));
const CustomerAnalytics = lazy(() => import('./pages/CustomerAnalytics'));
const LiveAnalytics = lazy(() => import('./pages/LiveAnalytics'));
const AccountantDashboard = lazy(() => import('./pages/accounting/AccountantDashboard'));
const GSTFiling = lazy(() => import('./pages/accounting/GSTFiling'));
const ProfitLoss = lazy(() => import('./pages/accounting/ProfitLoss'));
const ExpenseTds = lazy(() => import('./pages/accounting/ExpenseTds'));
const InvoiceRegister = lazy(() => import('./pages/accounting/InvoiceRegister'));
const DirectPOS = lazy(() => import('./pages/DirectPOS'));
const RestaurantSettings = lazy(() => import('./pages/RestaurantSettings'));
const AllOrders = lazy(() => import('./pages/AllOrders'));
const RetailItems = lazy(() => import('./pages/RetailItems'));
const Bookings = lazy(() => import('./pages/Bookings'));

const pg = (perms: Permission[], component: React.ReactNode) => (
  <PermissionGuard requiredPermissions={perms}>{component}</PermissionGuard>
);

function App() {
  return (
    <AuthProvider>
      <FeedbackProvider>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/setup" element={<SetupRestaurant />} />
              <Route path="/kds" element={pg([Permission.KITCHEN_DISPLAY_ACCESS], <KDS />)} />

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
              <Route path="dashboard" element={pg([Permission.DASHBOARD_VIEW], <AnalyticsDashboard />)} />
              <Route path="customers" element={pg([Permission.CUSTOMER_VIEW], <Customers />)} />
              <Route path="customer-ledger/:customerId" element={pg([Permission.CUSTOMER_VIEW], <CustomerLedger />)} />
              <Route path="reports/outstanding" element={pg([Permission.CUSTOMER_VIEW], <OutstandingReport />)} />
              <Route path="campaigns" element={pg([Permission.CAMPAIGN_VIEW], <Campaigns />)} />
              <Route path="customer-analytics" element={pg([Permission.CUSTOMER_ANALYTICS_VIEW], <CustomerAnalytics />)} />
              <Route path="reports" element={pg([Permission.REPORTS_VIEW], <ReportsPage />)} />
              <Route path="delivery-orders" element={pg([Permission.ORDER_VIEW], <DeliveryOrdersLive />)} />
              <Route path="integrations" element={pg([Permission.SETTINGS_MANAGE], <IntegrationsSettings />)} />
              <Route path="settings" element={pg([Permission.SETTINGS_MANAGE], <RestaurantSettings />)} />
              <Route path="ca" element={pg([Permission.REPORTS_VIEW], <AccountantDashboard />)} />
              <Route path="ca/gst" element={pg([Permission.REPORTS_VIEW], <GSTFiling />)} />
              <Route path="ca/pnl" element={pg([Permission.REPORTS_VIEW], <ProfitLoss />)} />
              <Route path="ca/expenses" element={pg([Permission.REPORTS_VIEW], <ExpenseTds />)} />
              <Route path="ca/invoices" element={pg([Permission.INVOICE_VIEW], <InvoiceRegister />)} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
      </FeedbackProvider>
    </AuthProvider>
  );
}

export default App;
