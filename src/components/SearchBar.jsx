import React from "react";

// ==========================================
// TIWKANN - SEARCH BAR COMPONENT
// ==========================================

export default function SearchBar({
  query,
  setQuery,
  mode,
  setMode,
}) {
  return (
    <div className="filter-bar">

      {/* SEARCH INPUT */}

      <label className="search-field">
        <span aria-hidden="true">⌕</span>

        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="ค้นหาวิชา หัวข้อ หรือสถานที่..."
          aria-label="ค้นหากลุ่มติว"
        />
      </label>

      {/* STUDY MODE FILTER */}

      <label className="select-wrap">
        <span className="sr-only">
          รูปแบบการติว
        </span>

        <select
          value={mode}
          onChange={(event) => setMode(event.target.value)}
        >
          <option value="ทั้งหมด">
            ทุกรูปแบบ
          </option>

          <option value="ออนไลน์">
            ออนไลน์
          </option>

          <option value="ออนไซต์">
            ออนไซต์
          </option>
        </select>
      </label>

    </div>
  );
}