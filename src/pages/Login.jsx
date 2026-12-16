import React, { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Login() {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const {
    login,
    register,
    error: connectionError,
    user,
    loading,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = location.state?.from?.pathname || "/my-groups";

  if (loading) {
    return <main className="loading-screen">กำลังตรวจสอบบัญชี...</main>;
  }
  if (user) return <Navigate to={returnTo} replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");

    try {
      if (mode === "register") {
        await register({ name, email, password });
      } else {
        await login({ email, password });
      }
      navigate(returnTo, { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  function changeMode(nextMode) {
    setMode(nextMode);
    setShowPassword(false);
    setError("");
  }

  return (
    <main className="auth-page">
      <div className="container">
        <section className="auth-card">
          <span className="section-kicker">TIWKANN ACCOUNT</span>
          <h1>{mode === "login" ? "เข้าสู่ระบบ" : "สร้างบัญชี"}</h1>
          <p>
            {mode === "login"
              ? "เข้าสู่ระบบเพื่อสร้างกลุ่มและจัดการคำขอเข้าร่วม"
              : "สมัครสมาชิกเพื่อเริ่มสร้างหรือเข้าร่วมกลุ่มติว"}
          </p>

          {(error || connectionError) && (
            <p className="form-notice form-notice-error" role="alert">
              {error || connectionError}
            </p>
          )}

          <form className="create-group-form" onSubmit={handleSubmit}>
            {mode === "register" && (
              <div className="form-group">
                <label htmlFor="account-name">ชื่อที่แสดง *</label>
                <input
                  id="account-name"
                  name="name"
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  minLength={2}
                  maxLength={50}
                  autoComplete="name"
                  required
                />
              </div>
            )}

            <div className="form-group">
              <label htmlFor="account-email">อีเมล *</label>
              <input
                id="account-email"
                name="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                autoComplete="email"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="account-password">รหัสผ่าน *</label>
              <div className="auth-password-field">
                <input
                  id="account-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={8}
                  maxLength={200}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  required
                />
                <button
                  className="password-visibility-toggle"
                  type="button"
                  aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? "ซ่อน" : "แสดง"}
                </button>
              </div>
              {mode === "register" && (
                <span className="form-hint">
                  ใช้รหัสผ่านอย่างน้อย 8 ตัวอักษร
                </span>
              )}
            </div>

            <button className="primary-btn" type="submit" disabled={saving}>
              {saving
                ? "กำลังดำเนินการ..."
                : mode === "login"
                  ? "เข้าสู่ระบบ"
                  : "สมัครสมาชิก"}
            </button>
          </form>

          <button
            className="auth-mode-toggle"
            type="button"
            onClick={() => changeMode(mode === "login" ? "register" : "login")}
          >
            {mode === "login"
              ? "ยังไม่มีบัญชี? สมัครสมาชิก"
              : "มีบัญชีแล้ว? เข้าสู่ระบบ"}
          </button>

          <Link className="auth-back-link" to="/groups">
            ดูกลุ่มติวทั้งหมด
          </Link>
        </section>
      </div>
    </main>
  );
}
