import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppStateProvider } from './context/AppStateContext';
import { AppShell } from './layout/AppShell';
import { AiInsightsPage } from './pages/AiInsightsPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { PredictionsPage } from './pages/PredictionsPage';
import { ProcurementPage } from './pages/ProcurementPage';
import { RedistributionPage } from './pages/RedistributionPage';
import { SettingsPage } from './pages/SettingsPage';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/predictions" element={<PredictionsPage />} />
        <Route path="/redistribution" element={<RedistributionPage />} />
        <Route path="/procurement" element={<ProcurementPage />} />
        <Route path="/ai-insights" element={<AiInsightsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <AppStateProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppStateProvider>
  );
}

export default App;
