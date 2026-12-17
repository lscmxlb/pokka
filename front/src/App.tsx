import { useEffect, type ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuthStore } from './store/auth';
import { useCatalogStore } from './store/catalog';
import { connectSocket, useTableStore } from './store/table';
import { Toasts } from './components/Toasts';
import { TopNav } from './components/TopNav';
import { LoginPage } from './pages/LoginPage';
import { LobbyPage } from './pages/LobbyPage';
import { TablePage } from './pages/TablePage';
import { WalletPage } from './pages/WalletPage';
import { HistoryPage } from './pages/HistoryPage';
import { ProfilePage } from './pages/ProfilePage';
import { RankingsPage } from './pages/RankingsPage';
import { ItemsPage } from './pages/ItemsPage';
import { ClubsPage } from './pages/ClubsPage';
import { TournamentsPage } from './pages/TournamentsPage';
import { AdminPage } from './pages/AdminPage';
import { LegalPage } from './pages/LegalPage';
import { SharedHandPage } from './pages/SharedHandPage';

function RequireAuth({ children }: { children: ReactNode }) {
  const token = useAuthStore((s) => s.token);
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function MainLayout() {
  return (
    <div className="min-h-screen">
      <TopNav />
      <Outlet />
    </div>
  );
}

export default function App() {
  const token = useAuthStore((s) => s.token);
  const kickedNotice = useTableStore((s) => s.kickedNotice);
  const clearKicked = useTableStore((s) => s.clearKicked);
  const navigate = useNavigate();
  const loadCatalog = useCatalogStore((s) => s.load);

  useEffect(() => {
    if (token) {
      connectSocket(token);
      void loadCatalog(true);
    }
  }, [token, loadCatalog]);

  useEffect(() => {
    if (kickedNotice) {
      navigate('/', { replace: true });
      clearKicked();
    }
  }, [kickedNotice, navigate, clearKicked]);

  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/legal/:doc" element={<LegalPage />} />
        <Route path="/shared/hand/:token" element={<SharedHandPage />} />
        <Route
          element={
            <RequireAuth>
              <MainLayout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<LobbyPage />} />
          <Route path="/wallet" element={<WalletPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/rankings" element={<RankingsPage />} />
          <Route path="/items" element={<ItemsPage />} />
          <Route path="/clubs" element={<ClubsPage />} />
          <Route path="/tournaments" element={<TournamentsPage />} />
          <Route path="/admin" element={<AdminPage />} />
        </Route>
        <Route
          path="/table/:roomId"
          element={
            <RequireAuth>
              <TablePage />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toasts />
    </>
  );
}
