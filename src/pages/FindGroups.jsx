import React from "react";
import { Link, useNavigate } from "react-router-dom";
import GroupCard from "../components/GroupCard";
import useGroups from "../hooks/useGroups";
import { getCategories } from "../data/subjects";
import SearchBar from "../components/SearchBar";
import { useAuth } from "../context/AuthContext";

// ==========================================
// TIWKANN - FIND GROUPS PAGE
// ==========================================

export default function FindGroups() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    groups,
    visible,

    query,
    setQuery,

    category,
    setCategory,

    mode,
    setMode,

    join,

    notice,
    setNotice,
    loading,
    error,
  } = useGroups();
  const categories = Array.from(new Set([
    "ทั้งหมด",
    ...getCategories().map((item) => item.name),
    ...groups
      .map((group) => group.category)
      .filter((name) => !getCategories().some((item) => item.name === name)),
  ]));

  function handleJoin(groupId) {
    if (!user) {
      navigate("/login", { state: { from: { pathname: "/groups" } } });
      return;
    }
    join(groupId);
  }

  // PAGE UI

  return (
    <main className="groups-section" id="groups">
      <div className="container">

        {/* PAGE HEADING */}

        <div className="section-heading">
          <div>
            <span className="section-kicker">
              FIND YOUR STUDY BUDDY
            </span>

            <h2>
              ค้นหากลุ่มติวที่ใช่สำหรับคุณ <span>✳</span>
            </h2>

            <p>
              เลือกวิชาที่สนใจ แล้วเข้าร่วมกลุ่ม
              เพื่อเริ่มเรียนรู้ไปด้วยกัน
            </p>
          </div>

          <div className="section-actions">
            <div className="section-count">
              กลุ่มทั้งหมด <strong>{groups.length}</strong> กลุ่ม
            </div>

            <Link
              to="/create-group"
              className="primary-btn create-group-link"
            >
              + สร้างกลุ่มติว
            </Link>
          </div>
        </div>

        {/* SEARCH AND MODE FILTER */}

        <SearchBar
          query={query}
          setQuery={setQuery}
          mode={mode}
          setMode={setMode}
        />

        {/* CATEGORY FILTER */}

        <div className="chips" aria-label="หมวดหมู่วิชา">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              className={`chip ${
                category === item ? "active" : ""
              }`}
              aria-pressed={category === item}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>

        {/* STUDY GROUP CARDS */}

        {error && (
          <p className="form-notice form-notice-error" role="alert">
            {error}
          </p>
        )}

        {loading ? (
          <p className="loading-screen">กำลังโหลดกลุ่ม...</p>
        ) : (
          <div className="grid">
            {visible.map((group) => (
              <GroupCard
                key={group.id}
                group={group}
                onJoin={handleJoin}
              />
            ))}
          </div>
        )}

        {!loading && visible.length === 0 && !error && (
          <div className="empty">
            ไม่พบกลุ่มที่ตรงกับคำค้น
            ลองเปลี่ยนคำค้นหรือหมวดหมู่ดูนะ 🔎
          </div>
        )}

      </div>

      {/* NOTIFICATION */}

      {notice && (
        <div className="toast" role="status">
          <span>{notice}</span>

          <button
            type="button"
            aria-label="ปิดข้อความ"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </div>
      )}

    </main>
  );
}