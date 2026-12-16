import React from "react";

// ==========================================
// TIWKANN - GROUP CARD COMPONENT
// ==========================================

export default function GroupCard({
  group,
  onJoin,
}) {
  const isMember = group.membershipStatus === "member";
  const isPending = group.membershipStatus === "pending";
  const isFull = group.members >= group.max && !isMember;
  const date = new Date(`${group.date}T00:00:00`);
  const formattedDate = Number.isNaN(date.valueOf())
    ? group.date
    : new Intl.DateTimeFormat("th-TH", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date);

  return (
    <article className="group-card">

      {/* CARD HEADER */}

      <div className="card-top">

        <div className={`subject-icon ${group.color}`}>
          {group.icon}
        </div>

        <span
          className={`mode ${
            group.mode === "ออนไลน์" ? "online" : ""
          }`}
        >
          {group.mode === "ออนไลน์" ? "● " : "⌖ "}
          {group.mode}
        </span>

      </div>

      {/* GROUP INFORMATION */}

      <span className="subject">
        {group.subject}
      </span>

      <h3>{group.title}</h3>

      {/* GROUP DETAILS */}

      <div className="meta">
        <span>📍 {group.location}</span>
        <span>🗓 {formattedDate}</span>
        <span>🕒 {group.startTime}–{group.endTime} น.</span>
      </div>

      {/* CARD FOOTER */}

      <div className="card-bottom">

        <span className="members">
          👥 {group.members}/{group.max} คน
        </span>

        <button
          type="button"
          className={isMember ? "joined-btn" : "join-btn"}
          onClick={() => onJoin(group.id)}
          disabled={isMember || isPending || isFull}
        >
          {isMember
            ? "✓ เป็นสมาชิกแล้ว"
            : isPending
              ? "รออนุมัติ"
              : isFull
                ? "กลุ่มเต็มแล้ว"
                : "ขอเข้าร่วม →"}
        </button>

      </div>

    </article>
  );
}