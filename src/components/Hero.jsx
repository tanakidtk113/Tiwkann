import React from "react";
import { Link } from "react-router-dom";

// ==========================================
// TIWKANN - HERO COMPONENT
// ==========================================

export default function Hero() {
  return (
    <section className="hero">
      <div className="container hero-inner">

        {/* HERO CONTENT */}

        <div className="hero-copy">

          <div className="eyebrow">
            <span className="pulse" />
            พื้นที่เล็ก ๆ สำหรับการเรียนรู้ไปด้วยกัน
          </div>

          <h1>
            อ่านคนเดียวมันเหงา
            <br />
            <span>มาติวด้วยกันไหม?</span>
          </h1>

          <p>
            หาเพื่อนอ่านหนังสือ แลกเปลี่ยนความรู้
            และสร้างกลุ่มติวในวิชาที่สนใจ
            เพราะการเรียนรู้สนุกกว่าเมื่อมีเพื่อนร่วมทาง
          </p>

          {/* HERO BUTTONS */}

          <div className="hero-actions">

            <Link
              className="primary-btn"
              to="/groups"
            >
              ค้นหากลุ่มติว
              <span>→</span>
            </Link>

            <Link
              className="secondary-btn"
              to="/groups"
            >
              เริ่มต้นใช้งาน
              <span>↗</span>
            </Link>

          </div>

          {/* HERO FOOTER */}

          <div className="hero-foot">

            <span className="avatar-stack">
              <b>ก</b>
              <b>ม</b>
              <b>พ</b>
            </span>

            <span>
              เริ่มต้นหาเพื่อนติวที่ใช่สำหรับคุณ ✨
            </span>

          </div>

        </div>

        {/* HERO ILLUSTRATION */}

        <div
          className="hero-art"
          role="img"
          aria-label="ภาพประกอบกลุ่มเพื่อนเรียนด้วยกัน"
        >

          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />

          {/* TOP CARD */}

          <div className="art-card art-card-top">

            <span>📚</span>

            <div>
              <strong>Study together</strong>
              <small>เรียนรู้ไปด้วยกัน</small>
            </div>

          </div>

          {/* ILLUSTRATION */}

          <div className="illustration">

            <div className="sun">✳</div>

            <div className="person person-left">
              <span className="head">●</span>
              <span className="body" />
            </div>

            <div className="person person-right">
              <span className="head">●</span>
              <span className="body" />
            </div>

            <div className="desk" />

            <div className="book book-one" />
            <div className="book book-two" />

            <div className="laptop">T</div>

          </div>

          {/* BOTTOM CARD */}

          <div className="art-card art-card-bottom">

            <span className="check">✓</span>

            <div>
              <strong>เพื่อนติวคนใหม่!</strong>
              <small>พร้อมเรียนไปด้วยกันแล้ว</small>
            </div>

          </div>

        </div>

      </div>
    </section>
  );
}