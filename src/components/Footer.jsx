import React from "react";
import { Link } from "react-router-dom";

// ==========================================
// TIWKANN - FOOTER COMPONENT
// ==========================================

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">

        {/* LOGO */}

        <Link
          to="/"
          className="brand footer-brand"
          aria-label="Tiwkann หน้าแรก"
        >
          <span className="brand-mark">✦</span>
          Tiwkann
          <span className="brand-dot">.</span>
        </Link>

        {/* COPYRIGHT */}

        <span>
          Find your study buddy. © {new Date().getFullYear()} Tiwkann
        </span>

      </div>
    </footer>
  );
}