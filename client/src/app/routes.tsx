import { Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { NotFoundPage } from '@/components/ui/NotFoundPage';

export default function RoutesConfig() {
  return (
    <Routes>
      <Route path="/" element={<AppShell />}>
        {/* Main Workspace, Purchase Orders & Settings are rendered via Keep-Alive inside AppShell for zero-lag switching */}
        <Route index element={null} />
        <Route path="purchase-orders" element={null} />
        <Route path="scanner" element={null} />
        <Route path="settings" element={null} />

        {/* Backward-compatible redirects */}
        <Route path="pos" element={<Navigate to="/purchase-orders" replace />} />
        <Route path="links" element={<Navigate to="/?tab=links" replace />} />
        <Route path="accounts" element={<Navigate to="/?tab=accounts" replace />} />
        <Route path="stores" element={<Navigate to="/?tab=stores" replace />} />
        <Route path="data-manager" element={<Navigate to="/settings" replace />} />

        {/* 404 Fallback within AppShell */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
