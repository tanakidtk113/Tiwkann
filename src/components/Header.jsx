import React, { useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";

// ==========================================
// TIWKANN - HEADER COMPONENT
// ==========================================

export default function Header() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [logoutError, setLogoutError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const accountMenu = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!menuOpen) return undefined;

    function closeOnOutsideClick(event) {
      if (!accountMenu.current?.contains(event.target)) setMenuOpen(false);
    }

    function closeOnEscape(event) {
      if (event.key === "Escape") setMenuOpen(false);
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  async function handleLogout() {
    setMenuOpen(false);
    setLogoutError("");
    try {
      await logout();
      navigate("/");
    } catch (error) {
      setLogoutError(error.message);
    }
  }

  return (
    <header className="header">
      <div className="container nav">

        {/* LOGO */}

        <Link
          className="brand"
          to="/"
          aria-label="Tiwkann หน้าแรก"
        >
          <span className="brand-mark">✦</span>
          Tiwkann
          <span className="brand-dot">.</span>
        </Link>

        {/* NAVIGATION */}

        <nav aria-label="เมนูหลัก">

          <NavLink
            to="/"
            end
            className="nav-link"
          >
            หน้าแรก
          </NavLink>

          <NavLink
            to="/groups"
            className="nav-link"
          >
            ค้นหากลุ่มติว
          </NavLink>

          {user && (
            <NavLink
              to="/my-groups"
              className="nav-link"
            >
              กลุ่มของฉัน
            </NavLink>
          )}

          {user && (
            <NavLink
              to="/friends"
              className="nav-link"
            >
              เพื่อน
            </NavLink>
          )}

        </nav>

        {/* HEADER ACTION */}

        {user ? (
          <div className="header-account">
            <NavLink className="mobile-friends-link" to="/friends">
              เพื่อน
            </NavLink>
            <div className="account-menu" ref={accountMenu}>
              <button
                className="account-menu-trigger"
                type="button"
                aria-label="เปิดเมนูผู้ใช้"
                aria-expanded={menuOpen}
                aria-controls="account-menu-panel"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="header-profile">
                  {user.avatarUrl ? (
                    <img className="header-avatar" src={user.avatarUrl} alt="" />
                  ) : (
                    <span className="header-avatar header-avatar-fallback" aria-hidden="true">
                      {user.name.slice(0, 1)}
                    </span>
                  )}
                  <span className="header-user">{user.name}</span>
                </span>
                <span className="account-menu-chevron" aria-hidden="true">
                  {menuOpen ? "▴" : "▾"}
                </span>
              </button>
              {menuOpen && (
                <div className="account-menu-panel" id="account-menu-panel">
                  <NavLink
                    className="account-menu-item"
                    to="/account"
                    onClick={() => setMenuOpen(false)}
                  >
                    <span>
                      <strong>บัญชี</strong>
                      <small>โปรไฟล์และความปลอดภัย</small>
                    </span>
                    <span aria-hidden="true">›</span>
                  </NavLink>
                  <button
                    className="account-menu-item account-menu-theme"
                    type="button"
                    role="switch"
                    aria-checked={theme === "dark"}
                    onClick={toggleTheme}
                  >
                    <span>{theme === "dark" ? "โหมดมืด" : "โหมดสว่าง"}</span>
                    <span className="theme-toggle-track" aria-hidden="true">
                      <span />
                    </span>
                  </button>
                  <div className="account-menu-divider" />
                  <button
                    className="account-menu-item account-menu-logout"
                    type="button"
                    onClick={handleLogout}
                  >
                    ออกจากระบบ
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="header-actions">
            <button
              className="header-theme-toggle"
              type="button"
              role="switch"
              aria-label="โหมดมืด"
              aria-checked={theme === "dark"}
              onClick={toggleTheme}
            >
              <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
              <span>{theme === "dark" ? "โหมดสว่าง" : "โหมดมืด"}</span>
            </button>
            <Link className="nav-cta" to="/login">
              เข้าสู่ระบบ
              <span aria-hidden="true">↗</span>
            </Link>
          </div>
        )}

      </div>
      {logoutError && <p className="header-error" role="alert">{logoutError}</p>}
    </header>
  );
}