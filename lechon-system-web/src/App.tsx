import { roleAccess } from "@/utils/roles";
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import LoginPage from "./pages/LoginPage";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/auth/ProtectedRoute";

const RootLayout = lazy(() => import("./components/ui/RootLayout"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const OrdersPage = lazy(() => import("./pages/OrdersPage"));
const SlotsPage = lazy(() => import("./pages/SlotsPage"));
const KitchenPage = lazy(() => import("./pages/KitchenPage"));
const LogisticsPage = lazy(() => import("./pages/LogisticsPage"));
const InventoryPage = lazy(() => import("./pages/InventoryPage"));
const ManifestPage = lazy(() => import("./pages/ManifestPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const DailySheetsPage = lazy(() => import("./pages/DailySheetsPage"));
const LiveTvBoardPage = lazy(() => import("./pages/LiveTvBoardPage"));
const CmsPage = lazy(() => import("./pages/CmsPage"));
const QrSignPage = lazy(() => import("./pages/QrSignPage"));
const ExpensesPage = lazy(() => import("./pages/ExpensesPage"));

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={null}>
          <Routes>
            {/* Public Authentication and QR Signature Routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/qr-settle/:token" element={<QrSignPage />} />

            {/* Protected Application Shell */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <RootLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<ProtectedRoute allowedRoles={roleAccess.operations}><DashboardPage /></ProtectedRoute>} />
              <Route path="orders" element={<ProtectedRoute allowedRoles={roleAccess.operations}><OrdersPage /></ProtectedRoute>} />
              <Route path="slots" element={<ProtectedRoute allowedRoles={roleAccess.operations}><SlotsPage /></ProtectedRoute>} />
              <Route path="kitchen" element={<ProtectedRoute allowedRoles={roleAccess.dispatch}><KitchenPage /></ProtectedRoute>} />
              <Route path="logistics" element={<ProtectedRoute requiresRiderAssignment><LogisticsPage /></ProtectedRoute>} />
              <Route path="inventory" element={<ProtectedRoute allowedRoles={roleAccess.dispatch}><InventoryPage /></ProtectedRoute>} />
              <Route path="manifest" element={<ProtectedRoute allowedRoles={roleAccess.operations}><ManifestPage /></ProtectedRoute>} />
              <Route path="analytics" element={<ProtectedRoute allowedRoles={roleAccess.owner}><AnalyticsPage /></ProtectedRoute>} />

              <Route
                path="expenses"
                element={
                  <ProtectedRoute allowedRoles={roleAccess.expenses}>
                    <ExpensesPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="reports"
                element={
                  <ProtectedRoute allowedRoles={roleAccess.owner}>
                    <ReportsPage />
                  </ProtectedRoute>
                }
              />

              {/* Owner-Only Routes */}
              <Route
                path="cms"
                element={
                  <ProtectedRoute allowedRoles={roleAccess.settings}>
                    <CmsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="settings"
                element={
                  <ProtectedRoute allowedRoles={roleAccess.settings}>
                    <CmsPage />
                  </ProtectedRoute>
                }
              />
            </Route>

            {/* Standalone Views */}
            <Route
              path="/daily-sheets"
              element={
                <ProtectedRoute requiresRiderAssignment>
                  <DailySheetsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/daily-sheets/tv"
              element={
                <ProtectedRoute allowedRoles={roleAccess.dispatch}>
                  <LiveTvBoardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute allowedRoles={roleAccess.settings}>
                  <CmsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/cms"
              element={
                <ProtectedRoute allowedRoles={roleAccess.settings}>
                  <CmsPage />
                </ProtectedRoute>
              }
            />

            {/* Catch-all fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>

        {/* 🔌 Global Toast Notifications */}
        <Toaster position="top-right" closeButton richColors />
      </BrowserRouter>
    </AuthProvider>
  );
}
