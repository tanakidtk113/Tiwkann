import React from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

// PAGES
import Home from "./pages/Home";
import FindGroups from "./pages/FindGroups";
import CreateGroup from "./pages/CreateGroup";
import Login from "./pages/Login";
import MyGroups from "./pages/MyGroups";
import Friends from "./pages/Friends";
import AccountSettings from "./pages/AccountSettings";

// COMPONENTS
import Header from "./components/Header";
import Footer from "./components/Footer";
import { useAuth } from "./context/AuthContext";

// ==========================================
// TIWKANN - MAIN APP
// ==========================================

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <main className="loading-screen">กำลังตรวจสอบบัญชี...</main>;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return children;
}

export default function App() {
  return (
    <BrowserRouter>
      <Header />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/groups" element={<FindGroups />} />
        <Route path="/login" element={<Login />} />
        <Route
          path="/create-group"
          element={
            <RequireAuth>
              <CreateGroup />
            </RequireAuth>
          }
        />
        <Route
          path="/my-groups"
          element={
            <RequireAuth>
              <MyGroups />
            </RequireAuth>
          }
        />
        <Route
          path="/friends"
          element={
            <RequireAuth>
              <Friends />
            </RequireAuth>
          }
        />
        <Route
          path="/account"
          element={
            <RequireAuth>
              <AccountSettings />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Footer />
    </BrowserRouter>
  );
}