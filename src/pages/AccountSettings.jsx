import React, { useEffect, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { api } from "../lib/api";
import { compressAvatar } from "../lib/compressAvatar";

const avatarTypes = ["image/jpeg", "image/png", "image/webp"];
const maximumAvatarSourceSize = 5 * 1024 * 1024;
const maximumAvatarUploadSize = 1.5 * 1024 * 1024;

function safeFileName(fileName) {
  return fileName
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120) || "profile-image";
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  minLength,
  maxLength,
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="auth-password-field">
      <input
        id={id}
        name={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={maxLength}
        required
      />
      <button
        className="password-visibility-toggle"
        type="button"
        aria-label={visible ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
        aria-pressed={visible}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? "ซ่อน" : "แสดง"}
      </button>
    </div>
  );
}

export default function AccountSettings() {
  const { user, deleteAccount, refreshUser } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const avatarInput = useRef(null);
  const [name, setName] = useState(user?.name || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [profileError, setProfileError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);

  useEffect(() => {
    setName(user?.name || "");
  }, [user?.name]);

  async function saveName(event) {
    event.preventDefault();
    setSaving("name");
    setProfileError("");
    setNotice("");
    try {
      const result = await api("/api/me/profile", {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      await refreshUser();
      setNotice(result.message);
    } catch (requestError) {
      setProfileError(requestError.message);
    } finally {
      setSaving("");
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setPasswordError("");
    setNotice("");
    if (newPassword !== confirmPassword) {
      setPasswordError("รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน");
      return;
    }
    setSaving("password");
    try {
      const result = await api("/api/me/password", {
        method: "PUT",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice(result.message);
    } catch (requestError) {
      setPasswordError(requestError.message);
    } finally {
      setSaving("");
    }
  }

  async function changeAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAvatarError("");
    setNotice("");
    if (!avatarTypes.includes(file.type)) {
      setAvatarError("เลือกรูป JPG, PNG หรือ WebP");
      return;
    }
    if (file.size < 1 || file.size > maximumAvatarSourceSize) {
      setAvatarError("ไฟล์รูปต้นฉบับต้องมีขนาดไม่เกิน 5 MB");
      return;
    }

    setSaving("avatar");
    setUploadProgress(0);
    let uploadedPath = "";
    try {
      const compressedFile = await compressAvatar(file);
      if (compressedFile.size > maximumAvatarUploadSize) {
        throw new Error("รูปโปรไฟล์หลังบีบอัดต้องมีขนาดไม่เกิน 1.5 MB");
      }
      const pathname = `uploads/${user.id}/avatar/${crypto.randomUUID()}-${safeFileName(compressedFile.name)}`;
      const blob = await upload(pathname, compressedFile, {
        access: "private",
        handleUploadUrl: "/api/blob-upload",
        clientPayload: JSON.stringify({ purpose: "avatar" }),
        multipart: false,
        onUploadProgress: (progress) => setUploadProgress(progress.percentage),
      });
      uploadedPath = blob.pathname;
      const result = await api("/api/me/avatar", {
        method: "PATCH",
        body: JSON.stringify({ pathname: uploadedPath }),
      });
      await refreshUser();
      setNotice(result.message);
    } catch (requestError) {
      let message = requestError.message;
      if (message.includes("Failed to retrieve the client token")) {
        message =
          "รับ token จาก Vercel Blob ไม่ได้ ตรวจสอบ Blob Store และ BLOB_READ_WRITE_TOKEN ใน Production แล้ว deploy ใหม่";
      }
      if (uploadedPath && requestError.status !== 0) {
        try {
          await api("/api/blob-upload/cleanup", {
            method: "POST",
            body: JSON.stringify({ paths: [uploadedPath] }),
          });
        } catch (cleanupError) {
          message = `${message} ไม่สามารถล้างรูปที่อัปโหลดไม่สำเร็จได้: ${cleanupError.message}`;
        }
      } else if (uploadedPath) {
        message = `${message} กรุณาตรวจสอบรูปโปรไฟล์ก่อนลองใหม่`;
      }
      setAvatarError(message);
    } finally {
      setSaving("");
      setUploadProgress(0);
    }
  }

  async function removeAvatar() {
    setSaving("avatar");
    setAvatarError("");
    setNotice("");
    try {
      const result = await api("/api/me/avatar", { method: "DELETE" });
      await refreshUser();
      setNotice(result.message);
    } catch (requestError) {
      setAvatarError(requestError.message);
    } finally {
      setSaving("");
    }
  }

  async function handleDelete(event) {
    event.preventDefault();
    setSaving("delete");
    setDeleteError("");

    try {
      await deleteAccount({ password: deletePassword, confirmation });
      navigate("/", { replace: true });
    } catch (requestError) {
      setDeleteError(requestError.message);
    } finally {
      setSaving("");
    }
  }

  return (
    <main className="account-settings-page container">
      <header className="section-heading">
        <div>
          <span className="eyebrow">ตั้งค่าบัญชี</span>
          <h1>บัญชีของคุณ</h1>
          <p>จัดการข้อมูลส่วนตัว ความปลอดภัย และรูปแบบการแสดงผล</p>
        </div>
      </header>

      {notice && <p className="form-notice" role="status">{notice}</p>}

      <div className="account-settings-list">
        <section className="account-settings-panel">
          <h2>โปรไฟล์</h2>
          <div className="account-avatar-row">
            {user?.avatarUrl ? (
              <img className="account-avatar" src={user.avatarUrl} alt="รูปโปรไฟล์" />
            ) : (
              <span className="account-avatar account-avatar-fallback" aria-hidden="true">
                {user?.name?.slice(0, 1) || "?"}
              </span>
            )}
            <div>
              <strong>{user?.name}</strong>
              <p>รองรับ JPG, PNG, WebP · ไม่เกิน 1.5 MB</p>
              <div className="account-avatar-actions">
                <button
                  className="secondary-btn"
                  type="button"
                  disabled={saving === "avatar"}
                  onClick={() => avatarInput.current?.click()}
                >
                  {saving === "avatar"
                    ? `กำลังอัปโหลด ${Math.round(uploadProgress)}%`
                    : "เปลี่ยนรูป"}
                </button>
                {user?.avatarUrl && (
                  <button
                    className="text-btn"
                    type="button"
                    disabled={saving === "avatar"}
                    onClick={removeAvatar}
                  >
                    ลบรูป
                  </button>
                )}
              </div>
            </div>
            <input
              ref={avatarInput}
              className="sr-only"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={changeAvatar}
              aria-label="เลือกรูปโปรไฟล์"
            />
          </div>
          {avatarError && (
            <p className="form-notice form-notice-error" role="alert">{avatarError}</p>
          )}

          <form className="account-settings-form" onSubmit={saveName}>
            <div className="form-group">
              <label htmlFor="account-display-name">ชื่อที่แสดง</label>
              <input
                id="account-display-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                minLength={2}
                maxLength={50}
                autoComplete="nickname"
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="account-email">อีเมล</label>
              <input
                id="account-email"
                type="email"
                value={user?.email || ""}
                readOnly
                aria-describedby="account-email-note"
              />
              <span className="form-hint" id="account-email-note">
                ยังเปลี่ยนอีเมลไม่ได้จนกว่าจะมีระบบยืนยันอีเมล
              </span>
            </div>
            {profileError && (
              <p className="form-notice form-notice-error" role="alert">{profileError}</p>
            )}
            <button className="primary-btn" type="submit" disabled={saving === "name"}>
              {saving === "name" ? "กำลังบันทึก..." : "บันทึกโปรไฟล์"}
            </button>
          </form>
        </section>

        <section className="account-settings-panel">
          <h2>ความปลอดภัย</h2>
          <p className="account-panel-description">
            เปลี่ยนรหัสผ่านได้ทุกเมื่อ ระบบจะออกจากบัญชีในอุปกรณ์อื่น
          </p>
          <form className="account-settings-form account-password-form" onSubmit={savePassword}>
            <div className="form-group">
              <label htmlFor="current-password">รหัสผ่านปัจจุบัน</label>
              <PasswordInput
                id="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                maxLength={200}
              />
            </div>
            <div className="form-group">
              <label htmlFor="new-password">รหัสผ่านใหม่</label>
              <PasswordInput
                id="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                maxLength={200}
              />
              <span className="form-hint">อย่างน้อย 8 ตัวอักษร</span>
            </div>
            <div className="form-group">
              <label htmlFor="confirm-new-password">ยืนยันรหัสผ่านใหม่</label>
              <PasswordInput
                id="confirm-new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                maxLength={200}
              />
            </div>
            {passwordError && (
              <p className="form-notice form-notice-error" role="alert">{passwordError}</p>
            )}
            <button className="primary-btn" type="submit" disabled={saving === "password"}>
              {saving === "password" ? "กำลังเปลี่ยน..." : "เปลี่ยนรหัสผ่าน"}
            </button>
          </form>
        </section>

        <section className="account-settings-panel account-theme-panel">
          <div>
            <h2>การแสดงผล</h2>
            <p className="account-panel-description">เลือกธีมที่สบายตา ระบบจะจดจำไว้ในอุปกรณ์นี้</p>
          </div>
          <button
            className="theme-toggle"
            type="button"
            role="switch"
            aria-checked={theme === "dark"}
            onClick={toggleTheme}
          >
            <span className="theme-toggle-track" aria-hidden="true">
              <span />
            </span>
            {theme === "dark" ? "โหมดมืด" : "โหมดสว่าง"}
          </button>
        </section>

        <section className="account-danger-panel">
          <span className="account-danger-label">การดำเนินการถาวร</span>
          <h2>ลบบัญชี</h2>
          <p>
            การลบบัญชีไม่สามารถยกเลิกได้ ระบบจะลบข้อมูลส่วนตัว รายชื่อเพื่อน
            และประวัติแชตของคุณ
          </p>
          <ul>
            <li>
              กลุ่มที่คุณสร้างจะยังอยู่ โดยโอนผู้สร้างให้หัวหน้าปัจจุบัน
              หรือสมาชิกที่เข้าร่วมก่อนสุดหากคุณเป็นหัวหน้าด้วย
            </li>
            <li>
              ถ้าคุณเป็นหัวหน้ากลุ่มที่ผู้อื่นสร้าง ตำแหน่งจะกลับไปยังผู้สร้าง
            </li>
            <li>
              หากกลุ่มที่คุณสร้างไม่มีสมาชิกคนอื่นให้รับช่วงต่อ กลุ่มนั้นจะถูกลบ
            </li>
            <li>คุณจะถูกนำออกจากกลุ่มอื่น และคำขอเข้าร่วมที่คุณส่งจะถูกลบ</li>
          </ul>

          {deleteError && (
            <p className="form-notice form-notice-error" role="alert">{deleteError}</p>
          )}
          <form className="account-delete-form" onSubmit={handleDelete}>
            <div className="form-group">
              <label htmlFor="delete-account-password">รหัสผ่านปัจจุบัน</label>
              <PasswordInput
                id="delete-account-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
                autoComplete="current-password"
                maxLength={200}
              />
            </div>
            <div className="form-group">
              <label htmlFor="delete-account-confirmation">
                พิมพ์ “ลบบัญชี” เพื่อยืนยัน
              </label>
              <input
                id="delete-account-confirmation"
                type="text"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                required
              />
            </div>
            <button
              className="account-delete-button"
              type="submit"
              disabled={
                saving === "delete" ||
                !deletePassword ||
                confirmation !== "ลบบัญชี"
              }
            >
              {saving === "delete" ? "กำลังลบบัญชี..." : "ลบบัญชีถาวร"}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
