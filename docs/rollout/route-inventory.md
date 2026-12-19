# Backend Route Inventory (Code-Generated)

Generated via `extractExpressRoutes` (`apps/backend/src/utils/routeInventory.ts`) over all 46 Express router mounts plus `/metrics` (`apps/backend/src/index.ts`). Verified by `apps/backend/tests/production-guards-routes.test.mjs` (zero non-allowlisted `test`, `demo`, `seed`, `debug`, `mock`, or `dev` routes).

**Total Registered Endpoints:** 329

## 1. Route Safety Audit Notes

- **Allow-listed non-production-named endpoint:** `POST /api/messaging/test-send` — admin-only WhatsApp/SMS template preview that sends exclusively to the authenticated admin caller's own phone number (`requirePermission` + `testSendLimiter`).
- **Metrics & Deep Health:** `GET /metrics` and `GET /health/deep` / `GET /api/health/deep` require `Authorization: Bearer <METRICS_TOKEN>` (or fail closed / `404` when `METRICS_TOKEN` is unset).
- **Webhooks:** `/api/online-orders/webhook` and `/api/whatsapp/status-webhook` enforce raw-body HMAC verification, constant-time comparison, and idempotent processing.

## 2. Full Endpoint Inventory

| Method | Path | Router Source | Auth / Guard Scope |
|---|---|---|---|
| `POST` | `/api/restaurant/` | `restaurant.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `GET` | `/api/restaurant/info` | `restaurant.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `PATCH` | `/api/restaurant/info` | `restaurant.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `GET` | `/api/restaurant/print-info` | `restaurant.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `GET` | `/api/v1/public/invoice/:id/pdf` | `public/public.routes.ts` | Signed Token / Public |
| `POST` | `/api/auth/customer-login` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `POST` | `/api/auth/invite-staff` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `POST` | `/api/auth/login` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `POST` | `/api/auth/logout` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `GET` | `/api/auth/preferences` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `PUT` | `/api/auth/preferences` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `POST` | `/api/auth/refresh` | `auth.routes.ts` | Permissions in router: `STAFF_MANAGE` |
| `GET` | `/api/menu/categories` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/categories` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/menu/categories/:id` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/menu/categories/:id` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `PATCH` | `/api/menu/categories/:id/availability` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/deduplicate` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `GET` | `/api/menu/items` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/items` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/menu/items/:id` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/menu/items/:id` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `PATCH` | `/api/menu/items/:id/availability` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/migrate-images` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `GET` | `/api/menu/public/:restaurantId` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/share` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/upload` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `POST` | `/api/menu/upload-url` | `menu.routes.ts` | Permissions in router: `MENU_CREATE`, `MENU_VIEW`, `MENU_EDIT`, `MENU_DELETE`, `SETTINGS_MANAGE` |
| `GET` | `/api/media/*` | `media.routes.ts` | Public / Router-level |
| `GET` | `/api/tables/` | `table.routes.ts` | Permissions in router: `TABLE_MANAGE` |
| `POST` | `/api/tables/` | `table.routes.ts` | Permissions in router: `TABLE_MANAGE` |
| `DELETE` | `/api/tables/:id` | `table.routes.ts` | Permissions in router: `TABLE_MANAGE` |
| `PUT` | `/api/tables/:id` | `table.routes.ts` | Permissions in router: `TABLE_MANAGE` |
| `PATCH` | `/api/tables/:id/status` | `table.routes.ts` | Permissions in router: `TABLE_MANAGE` |
| `POST` | `/api/orders/` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `PUT` | `/api/orders/:id/cancel` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `PUT` | `/api/orders/:id/complete` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `GET` | `/api/orders/:id/details` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `POST` | `/api/orders/:id/items` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `POST` | `/api/orders/:id/kot` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `POST` | `/api/orders/:id/reverse-loyalty` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `GET` | `/api/orders/active` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `GET` | `/api/orders/all` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `POST` | `/api/orders/takeaway` | `order.routes.ts` | Permissions in router: `ORDER_VIEW`, `ORDER_MANAGE`, `LOYALTY_MANAGE`, `INVOICE_EDIT` |
| `PATCH` | `/api/kots/:kotId/items/:itemId/status` | `kot.routes.ts` | Permissions in router: `KITCHEN_DISPLAY_ACCESS` |
| `POST` | `/api/kots/:kotId/notify` | `kot.routes.ts` | Permissions in router: `KITCHEN_DISPLAY_ACCESS` |
| `POST` | `/api/kots/:kotId/recall` | `kot.routes.ts` | Permissions in router: `KITCHEN_DISPLAY_ACCESS` |
| `GET` | `/api/kots/active` | `kot.routes.ts` | Permissions in router: `KITCHEN_DISPLAY_ACCESS` |
| `POST` | `/api/billing/coupon/validate` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `GET` | `/api/billing/coupons/eligible` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `GET` | `/api/billing/customer/:phone` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/direct` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `GET` | `/api/billing/eod` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/generate/:orderId` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `GET` | `/api/billing/invoice/:id` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `PUT` | `/api/billing/invoice/:id` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/pay` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/preview-direct` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `GET` | `/api/billing/preview/:orderId` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/razorpay/order` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/razorpay/webhook` | `billing.routes.ts` | Webhook HMAC Signature |
| `POST` | `/api/billing/rewards/:rewardId/claim` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/voucher/validate` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/wallet/otp/request` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/wallet/otp/verify` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `POST` | `/api/billing/whatsapp/:orderId` | `billing.routes.ts` | Permissions in router: `INVOICE_CREATE`, `POS_ACCESS`, `INVOICE_VIEW`, `INVOICE_EDIT`, `EOD_REPORT_VIEW` |
| `GET` | `/api/inventory/alerts/low-stock` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `GET` | `/api/inventory/items` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `POST` | `/api/inventory/items` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `DELETE` | `/api/inventory/items/:id` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `PUT` | `/api/inventory/items/:id` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `GET` | `/api/inventory/reports/purchases` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `GET` | `/api/inventory/reports/wastage` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `POST` | `/api/inventory/stock/add` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `POST` | `/api/inventory/stock/wastage` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `GET` | `/api/inventory/suppliers` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `POST` | `/api/inventory/suppliers` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `PUT` | `/api/inventory/suppliers/:id` | `inventory.routes.ts` | Permissions in router: `INVENTORY_VIEW`, `INVENTORY_CREATE`, `INVENTORY_EDIT`, `INVENTORY_DELETE`, `KITCHEN_DISPLAY_ACCESS`, `REPORTS_VIEW` |
| `GET` | `/api/staff/` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `DELETE` | `/api/staff/:id` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `PUT` | `/api/staff/:id` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/:id/permissions` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `PUT` | `/api/staff/:id/permissions` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/:id/transfer` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/advance` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `PATCH` | `/api/staff/advance/:id/cancel` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/advance/:staffId` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/advances/all` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/attendance/:staffId/:month` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/attendance/bulk` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/attendance/clock-in` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/attendance/clock-out` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/attendance/manual` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/attendance/today` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/detail/:id` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/duty/today` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/ledger/:id` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `PATCH` | `/api/staff/payroll/:id/paid` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/payroll/:month` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/payroll/:month/:staffId/slip` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/payroll/:month/bulk-pay` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/payroll/:month/calculate` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/performance/:month` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/staff/schedule/:weekStart` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `PUT` | `/api/staff/schedule/:weekStart` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `POST` | `/api/staff/schedule/:weekStart/publish` | `staff.routes.ts` | Permissions in router: `STAFF_VIEW`, `STAFF_MANAGE`, `PAYROLL_MANAGE` |
| `GET` | `/api/analytics/dashboard` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/gst-report` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/gst-report/excel` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/hourly-volume` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/live-activity` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/monthly-comparison` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/revenue-by-category` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/revenue-trend` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `GET` | `/api/analytics/sales-report` | `analytics.routes.ts` | Permissions in router: `REPORTS_VIEW`, `DASHBOARD_VIEW` |
| `POST` | `/api/ai/chat` | `ai.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/ai/conversations` | `ai.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/ai/insights` | `ai.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `POST` | `/api/ai/menu-intelligence` | `ai.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/qr/download/restaurant/:restaurantId` | `qr.routes.ts` | Staff JWT (`authenticate`) |
| `GET` | `/api/qr/table-sv/:tableId` | `qr.routes.ts` | Staff JWT (`authenticate`) |
| `POST` | `/api/online-orders/:orderId/pay` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `POST` | `/api/online-orders/:orderId/request-bill` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `GET` | `/api/online-orders/:orderId/status` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `GET` | `/api/online-orders/:restaurantId/customer/:phone` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `POST` | `/api/online-orders/create` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `GET` | `/api/online-orders/table-info/:tableId` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `GET` | `/api/online-orders/table/:tableId` | `onlineOrder.routes.ts` | Staff JWT (`authenticate`) |
| `POST` | `/api/online-orders/webhook` | `onlineOrder.routes.ts` | Webhook HMAC Signature |
| `GET` | `/api/integrations/` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `POST` | `/api/integrations/` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `DELETE` | `/api/integrations/:id` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `PUT` | `/api/integrations/:id` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `POST` | `/api/integrations/:id/pause` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `POST` | `/api/integrations/:id/sync-menu` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `GET` | `/api/integrations/:id/whatsapp-templates` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `POST` | `/api/integrations/ondc/webhook/:branchId` | `integration.routes.ts` | Webhook HMAC Signature |
| `GET` | `/api/integrations/reconciliation` | `integration.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `POST` | `/api/integrations/swiggy/webhook/:branchId` | `integration.routes.ts` | Webhook HMAC Signature |
| `POST` | `/api/integrations/zomato/webhook/:branchId` | `integration.routes.ts` | Webhook HMAC Signature |
| `GET` | `/api/accounting/dashboard` | `accounting.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/accounting/gstr1` | `accounting.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/accounting/gstr3b` | `accounting.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/accounting/invoices` | `accounting.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/accounting/pnl` | `accounting.routes.ts` | Permissions in router: `REPORTS_VIEW` |
| `GET` | `/api/expenses/` | `expense.routes.ts` | Permissions in router: `REPORTS_VIEW`, `SETTINGS_MANAGE` |
| `POST` | `/api/expenses/` | `expense.routes.ts` | Permissions in router: `REPORTS_VIEW`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/expenses/:id` | `expense.routes.ts` | Permissions in router: `REPORTS_VIEW`, `SETTINGS_MANAGE` |
| `GET` | `/api/tds/` | `tds.routes.ts` | Permissions in router: `REPORTS_VIEW`, `SETTINGS_MANAGE` |
| `POST` | `/api/tds/` | `tds.routes.ts` | Permissions in router: `REPORTS_VIEW`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/tds/:id` | `tds.routes.ts` | Permissions in router: `REPORTS_VIEW`, `SETTINGS_MANAGE` |
| `GET` | `/api/customers/` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `POST` | `/api/customers/:customerId/vouchers/issue` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/:id` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `PUT` | `/api/customers/:id` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `POST` | `/api/customers/:id/anonymize` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/:id/consent` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `POST` | `/api/customers/:id/consent` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/:id/data-export` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/analytics` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/birthdays/this-month` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/lookup/:phone` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/customers/segments/summary` | `customer.routes.ts` | Permissions in router: `CUSTOMER_VIEW`, `INVOICE_CREATE`, `POS_ACCESS`, `CUSTOMER_ANALYTICS_VIEW`, `MARKETING_MANAGE`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE` |
| `GET` | `/api/branches/` | `branch.routes.ts` | Permissions in router: `BRANCH_MANAGE` |
| `POST` | `/api/branches/` | `branch.routes.ts` | Permissions in router: `BRANCH_MANAGE` |
| `PUT` | `/api/branches/:id` | `branch.routes.ts` | Permissions in router: `BRANCH_MANAGE` |
| `PUT` | `/api/branches/select` | `branch.routes.ts` | Permissions in router: `BRANCH_MANAGE` |
| `GET` | `/api/retail-items/` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `POST` | `/api/retail-items/` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `DELETE` | `/api/retail-items/:id` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `PATCH` | `/api/retail-items/:id` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `POST` | `/api/retail-items/:id/stock` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `GET` | `/api/retail-items/:id/stock-log` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `GET` | `/api/retail-items/barcode/:barcode` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `POST` | `/api/retail-items/barcode/:barcode/receive` | `retailItem.routes.ts` | Permissions in router: `RETAIL_VIEW`, `POS_ACCESS`, `INVOICE_CREATE`, `RETAIL_EDIT`, `RETAIL_CREATE`, `RETAIL_DELETE` |
| `GET` | `/api/bookings/` | `bookingRoutes.ts` | Permissions in router: `BOOKINGS_VIEW`, `ORDER_MANAGE`, `DASHBOARD_VIEW`, `TABLE_MANAGE` |
| `POST` | `/api/bookings/` | `bookingRoutes.ts` | Permissions in router: `BOOKINGS_VIEW`, `ORDER_MANAGE`, `DASHBOARD_VIEW`, `TABLE_MANAGE` |
| `DELETE` | `/api/bookings/:id` | `bookingRoutes.ts` | Permissions in router: `BOOKINGS_VIEW`, `ORDER_MANAGE`, `DASHBOARD_VIEW`, `TABLE_MANAGE` |
| `PATCH` | `/api/bookings/:id/assign-table` | `bookingRoutes.ts` | Permissions in router: `BOOKINGS_VIEW`, `ORDER_MANAGE`, `DASHBOARD_VIEW`, `TABLE_MANAGE` |
| `PATCH` | `/api/bookings/:id/status` | `bookingRoutes.ts` | Permissions in router: `BOOKINGS_VIEW`, `ORDER_MANAGE`, `DASHBOARD_VIEW`, `TABLE_MANAGE` |
| `POST` | `/api/loyalty/:customerId/adjust` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/:customerId/redeem` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/:customerId/transactions` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/diagnostics` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/expiring` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/incidents` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/incidents/:id/resolve` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/liability` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/otp/request` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/otp/verify` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/overview` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/reverse/:orderId` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/rules` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/rules` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `DELETE` | `/api/loyalty/rules/:id` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `PUT` | `/api/loyalty/rules/:id` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/loyalty/settings` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `PUT` | `/api/loyalty/settings` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `POST` | `/api/loyalty/simulate` | `loyalty.routes.ts` | Permissions in router: `SETTINGS_MANAGE`, `INVOICE_CREATE`, `CUSTOMER_VIEW`, `REPORTS_VIEW`, `POS_ACCESS`, `LOYALTY_MANAGE` |
| `GET` | `/api/customer/loyalty/history` | `customerLoyalty.routes.ts` | Public / Router-level |
| `POST` | `/api/customer/loyalty/quote` | `customerLoyalty.routes.ts` | Public / Router-level |
| `GET` | `/api/customer/loyalty/summary` | `customerLoyalty.routes.ts` | Public / Router-level |
| `GET` | `/api/coupons/` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/coupons/` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/coupons/:id` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/coupons/:id` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/coupons/:id/codes` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/coupons/:id/generate-codes` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/coupons/:id/redemptions` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `PATCH` | `/api/coupons/:id/toggle` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/coupons/overview` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/coupons/simulate` | `coupon.routes.ts` | Permissions in router: `COUPON_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/customer/coupons/` | `customerCoupon.routes.ts` | Public / Router-level |
| `POST` | `/api/customer/coupons/validate` | `customerCoupon.routes.ts` | Public / Router-level |
| `GET` | `/api/rewards/` | `reward.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `INVOICE_CREATE` |
| `POST` | `/api/rewards/` | `reward.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `INVOICE_CREATE` |
| `DELETE` | `/api/rewards/:id` | `reward.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `INVOICE_CREATE` |
| `PUT` | `/api/rewards/:id` | `reward.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `INVOICE_CREATE` |
| `GET` | `/api/rewards/overview` | `reward.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `INVOICE_CREATE` |
| `GET` | `/api/stamp-programs/` | `stampProgram.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `CUSTOMER_VIEW` |
| `POST` | `/api/stamp-programs/` | `stampProgram.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `CUSTOMER_VIEW` |
| `DELETE` | `/api/stamp-programs/:id` | `stampProgram.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `CUSTOMER_VIEW` |
| `PUT` | `/api/stamp-programs/:id` | `stampProgram.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `POS_ACCESS`, `CUSTOMER_VIEW` |
| `GET` | `/api/milestones/` | `milestone.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/milestones/` | `milestone.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/milestones/:id` | `milestone.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/milestones/:id` | `milestone.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/milestones/:id/backfill` | `milestone.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/vouchers/` | `voucher.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `CUSTOMER_VIEW` |
| `POST` | `/api/vouchers/:id/void` | `voucher.routes.ts` | Permissions in router: `LOYALTY_MANAGE`, `SETTINGS_MANAGE`, `CUSTOMER_VIEW` |
| `GET` | `/api/customer/rewards` | `customerReward.routes.ts` | Public / Router-level |
| `POST` | `/api/customer/rewards/:id/claim` | `customerReward.routes.ts` | Public / Router-level |
| `GET` | `/api/customer/stamps` | `customerReward.routes.ts` | Public / Router-level |
| `GET` | `/api/customer/vouchers` | `customerReward.routes.ts` | Public / Router-level |
| `GET` | `/api/wallet/:customerId` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/:customerId/adjust` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/:customerId/freeze` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/:customerId/refund-requests` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/:customerId/unfreeze` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/approvals` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/approvals/:kind/:id/approve` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/approvals/:kind/:id/reject` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/customers` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/daily-report` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/ledger` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/ledger/export` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/overview` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/plans` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/plans` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `DELETE` | `/api/wallet/plans/:id` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `PUT` | `/api/wallet/plans/:id` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/refund-requests/:id/mark-paid` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/wallet/settings` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `PUT` | `/api/wallet/settings` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `POST` | `/api/wallet/topup/counter` | `wallet.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP`, `WALLET_REFUND`, `WALLET_APPROVE` |
| `GET` | `/api/giftcards/` | `giftcard.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP` |
| `POST` | `/api/giftcards/:id/extend` | `giftcard.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP` |
| `POST` | `/api/giftcards/:id/reissue` | `giftcard.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP` |
| `POST` | `/api/giftcards/:id/void` | `giftcard.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP` |
| `POST` | `/api/giftcards/issue` | `giftcard.routes.ts` | Permissions in router: `WALLET_MANAGE`, `SETTINGS_MANAGE`, `WALLET_TOPUP` |
| `GET` | `/api/customer/giftcards/:id/reveal` | `customerWallet.routes.ts` | Public / Router-level |
| `POST` | `/api/customer/giftcards/purchase` | `customerWallet.routes.ts` | Public / Router-level |
| `POST` | `/api/customer/giftcards/redeem` | `customerWallet.routes.ts` | Public / Router-level |
| `GET` | `/api/customer/wallet` | `customerWallet.routes.ts` | Public / Router-level |
| `GET` | `/api/customer/wallet/history` | `customerWallet.routes.ts` | Public / Router-level |
| `GET` | `/api/customer/wallet/plans` | `customerWallet.routes.ts` | Public / Router-level |
| `POST` | `/api/customer/wallet/topup` | `customerWallet.routes.ts` | Public / Router-level |
| `POST` | `/api/qz/sign` | `qz.routes.ts` | Public / Router-level |
| `GET` | `/api/customer-ledger/:customerId` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `GET` | `/api/customer-ledger/:customerId/summary` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/customer-ledger/adjustment` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/customer-ledger/advance` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/customer-ledger/apply-advance` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/customer-ledger/credit-note` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/customer-ledger/opening-balance` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/customer-ledger/payment` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `GET` | `/api/customer-ledger/reports/collections` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `GET` | `/api/customer-ledger/reports/outstanding` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `GET` | `/api/customer-ledger/reports/receivables` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `GET` | `/api/customer-ledger/statement/:customerId` | `customerLedger.routes.ts` | Permissions in router: `INVOICE_VIEW`, `INVOICE_CREATE`, `SETTINGS_MANAGE` |
| `POST` | `/api/whatsapp/status-webhook` | `whatsapp.routes.ts` | Webhook HMAC Signature |
| `GET` | `/api/messaging/consents` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/enrollments` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/journeys` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/messaging/journeys/:key` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/journeys/:key/preview` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/log` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/overview` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/messaging/pause` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/settings` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/messaging/settings` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `DELETE` | `/api/messaging/suppressions/:id` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/templates` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `PUT` | `/api/messaging/templates/:key` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/messaging/templates/:key/export-for-meta` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/messaging/templates/:key/mark-approved` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/messaging/templates/:key/mark-submitted` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/messaging/templates/sync-status` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `POST` | `/api/messaging/test-send` | `messaging.routes.ts` | Permissions in router: `MARKETING_MANAGE`, `SETTINGS_MANAGE` |
| `GET` | `/api/public/unsubscribe` | `publicUnsubscribe.routes.ts` | Signed Token / Public |
| `POST` | `/api/public/unsubscribe` | `publicUnsubscribe.routes.ts` | Signed Token / Public |
| `GET` | `/api/customer/preferences/` | `customerPreferences.routes.ts` | Public / Router-level |
| `PUT` | `/api/customer/preferences/` | `customerPreferences.routes.ts` | Public / Router-level |
| `POST` | `/api/insights/ai/acknowledge` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `POST` | `/api/insights/ai/copy-assistant` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/ai/summary` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `POST` | `/api/insights/ai/summary/generate` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/alerts` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `PATCH` | `/api/insights/alerts/:id` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `POST` | `/api/insights/alerts/scan` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/branches` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/cohorts` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/customers` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/customers/:customerId` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/customers/export` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/offers` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/overview` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/segments` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `POST` | `/api/insights/snapshots/rebuild` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/staff` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/insights/tiers` | `insights.routes.ts` | Permissions in router: `ANALYTICS_VIEW`, `ANALYTICS_EXPORT`, `SETTINGS_MANAGE`, `LOYALTY_MANAGE`, `MARKETING_MANAGE` |
| `GET` | `/api/me/capabilities` | `me.routes.ts` | Public / Router-level |
| `GET` | `/api/ops/readiness` | `ops.routes.ts` | Permissions in router: `SETTINGS_MANAGE` |
| `GET` | `/health/` | `health.routes.ts` | Public / Router-level |
| `GET` | `/health/deep` | `health.routes.ts` | Bearer `METRICS_TOKEN` |
| `GET` | `/api/health/` | `health.routes.ts` | Public / Router-level |
| `GET` | `/api/health/deep` | `health.routes.ts` | Bearer `METRICS_TOKEN` |
| `GET` | `/metrics` | `index.ts` | Bearer `METRICS_TOKEN` |
