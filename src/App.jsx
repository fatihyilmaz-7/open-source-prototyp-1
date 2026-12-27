import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import Layout from './components/Layout';
import HomePage from './pages/HomePage';
import DemoCameraPage from './pages/DemoCameraPage';
import ProfilePage from './pages/ProfilePage';

/**
 * Intercepts shared bag links on `/` (e.g. `/?bag=...`) and redirects directly
 * to `/demo?bag=...` so the Demo-Camera and Pop-up trigger immediately.
 */
function HomeOrSharedRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const bagParam = params.get('bag');
  if (bagParam) {
    return <Navigate to={`/demo?bag=${encodeURIComponent(bagParam)}`} replace />;
  }
  return <HomePage />;
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<HomeOrSharedRedirect />} />
            <Route path="/demo" element={<DemoCameraPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AppProvider>
  );
}
