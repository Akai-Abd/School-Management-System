import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { LoadingState } from './components/States';
import { useAuth } from './context/AuthContext';

const AcceptInvitePage = lazy(() => import('./features/auth/AcceptInvitePage').then((m) => ({ default: m.AcceptInvitePage })));
const AcademicPage = lazy(() => import('./features/academic/AcademicPage').then((m) => ({ default: m.AcademicPage })));
const AccountingPage = lazy(() => import('./features/accounting/AccountingPage').then((m) => ({ default: m.AccountingPage })));
const AttendancePage = lazy(() => import('./features/attendance/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const ForgotPasswordPage = lazy(() => import('./features/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const FaqPage = lazy(() => import('./features/auth/FaqPage').then((m) => ({ default: m.FaqPage })));
const LoginPage = lazy(() => import('./features/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const ResetPasswordPage = lazy(() => import('./features/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })));
const UserGuidePage = lazy(() => import('./features/auth/UserGuidePage').then((m) => ({ default: m.UserGuidePage })));
const DashboardPage = lazy(() => import('./features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ExamsPage = lazy(() => import('./features/exams/ExamsPage').then((m) => ({ default: m.ExamsPage })));
const FeesPage = lazy(() => import('./features/fees/FeesPage').then((m) => ({ default: m.FeesPage })));
const HomeworkPage = lazy(() => import('./features/homework/HomeworkPage').then((m) => ({ default: m.HomeworkPage })));
const NotificationsPage = lazy(() => import('./features/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const OnlineExamsPage = lazy(() => import('./features/online-exams/OnlineExamsPage').then((m) => ({ default: m.OnlineExamsPage })));
const HostelPage = lazy(() => import('./features/operations/HostelPage').then((m) => ({ default: m.HostelPage })));
const LibraryPage = lazy(() => import('./features/operations/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const TransportPage = lazy(() => import('./features/operations/TransportPage').then((m) => ({ default: m.TransportPage })));
const PlatformPage = lazy(() => import('./features/platform/PlatformPage').then((m) => ({ default: m.PlatformPage })));
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const StaffPage = lazy(() => import('./features/staff/StaffPage').then((m) => ({ default: m.StaffPage })));
const StudentsPage = lazy(() => import('./features/students/StudentsPage').then((m) => ({ default: m.StudentsPage })));
const TimetablePage = lazy(() => import('./features/timetable/TimetablePage').then((m) => ({ default: m.TimetablePage })));
const WebsitePage = lazy(() => import('./features/website/WebsitePage').then((m) => ({ default: m.WebsitePage })));

function LandingRedirect() {
  useEffect(() => {
    window.location.replace('/public');
  }, []);
  return <LoadingState label="Opening school website..." />;
}

function ProtectedShell({ redirectUnauthenticatedTo }: { redirectUnauthenticatedTo?: 'login' | 'landing' }) {
  const { session, isLoading } = useAuth();
  if (isLoading) return <LoadingState label="Checking session..." />;
  if (!session) {
    return redirectUnauthenticatedTo === 'landing' ? <LandingRedirect /> : <Navigate to="/login" replace />;
  }
  return <AppLayout />;
}

export function App() {
  return (
    <Suspense fallback={<LoadingState label="Loading page..." />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/guide" element={<UserGuidePage />} />
        <Route path="/faq" element={<FaqPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route element={<ProtectedShell redirectUnauthenticatedTo="landing" />}>
          <Route path="/" element={<DashboardPage />} />
        </Route>
        <Route element={<ProtectedShell />}>
          <Route path="/academic" element={<AcademicPage />} />
          <Route path="/students" element={<StudentsPage />} />
          <Route path="/staff" element={<StaffPage />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/timetable" element={<TimetablePage />} />
          <Route path="/exams" element={<ExamsPage />} />
          <Route path="/online-exams" element={<OnlineExamsPage />} />
          <Route path="/homework" element={<HomeworkPage />} />
          <Route path="/fees" element={<FeesPage />} />
          <Route path="/accounting" element={<AccountingPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/transport" element={<TransportPage />} />
          <Route path="/hostel" element={<HostelPage />} />
          <Route path="/website" element={<WebsitePage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/platform" element={<PlatformPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
