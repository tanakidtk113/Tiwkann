import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import ConversationChat from "../components/ConversationChat";
import SubjectSelector from "../components/SubjectSelector";
import TopicSelector from "../components/TopicSelector";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";

const roleLabels = {
  creator: "ผู้สร้าง",
  leader: "หัวหน้ากลุ่ม",
  deputy: "รองหัวหน้า",
  member: "สมาชิก",
};

function formatDate(value) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat("th-TH", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date);
}

function groupEditForm(group) {
  return {
    title: group.title,
    categoryId: group.categoryId,
    subjectId: group.subjectId,
    customCategory: group.categoryId === "__other__" ? group.category : "",
    customSubject: group.subjectId === "__other__" ? group.subject : "",
    topic: group.topic,
    date: group.date,
    startTime: group.startTime,
    endTime: group.endTime,
    mode: group.mode,
    location: group.location,
    maxMembers: group.max,
    description: group.description,
  };
}

function localDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function GroupPanel({
  group,
  onRequestDecision,
  onAssignLeader,
  onAssignDeputy,
  onUpdateGroup,
  onCloseGroup,
  busy,
}) {
  const { user } = useAuth();
  const [leaderId, setLeaderId] = useState(group.leaderId);
  const [deputyId, setDeputyId] = useState(group.deputyId || "");
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(() => groupEditForm(group));
  const [chatOpen, setChatOpen] = useState(false);
  const chatRef = useRef(null);

  useEffect(() => {
    setLeaderId(group.leaderId);
    setDeputyId(group.deputyId || "");
    setEditForm(groupEditForm(group));
  }, [group]);

  useEffect(() => {
    if (chatOpen) {
      requestAnimationFrame(() =>
        chatRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      );
    }
  }, [chatOpen]);

  async function saveGroupDetails(event) {
    event.preventDefault();
    const saved = await onUpdateGroup(group.id, {
      ...editForm,
      maxMembers: Number(editForm.maxMembers),
    });
    if (saved) setEditing(false);
  }

  async function closeGroup() {
    if (!window.confirm("ปิดกลุ่มและลบข้อความกับไฟล์ทั้งหมดอย่างถาวรหรือไม่?")) {
      return;
    }
    await onCloseGroup(group.id);
  }

  return (
    <article className="my-group-card">
      <div className="my-group-heading">
        <div>
          <span className="subject">{group.category} · {group.subject}</span>
          <h3>{group.title}</h3>
          <p>{group.topic}</p>
        </div>
        <div className="role-badges" aria-label="ตำแหน่งของคุณ">
          {group.roles.map((role) => (
            <span className="role-badge" key={role}>{roleLabels[role]}</span>
          ))}
        </div>
      </div>

      <div className="my-group-meta">
        <span>📅 {formatDate(group.date)}</span>
        <span>🕒 {group.startTime}–{group.endTime} น.</span>
        <span>📍 {group.location}</span>
        <span>👥 {group.members}/{group.max} คน</span>
      </div>

      <p className="group-leadership">
        หัวหน้า: <strong>{group.leaderName}</strong>
        <span aria-hidden="true"> · </span>
        รองหัวหน้า: <strong>{group.deputyName || "ยังไม่มี"}</strong>
        <span aria-hidden="true"> · </span>
        ผู้สร้าง: <strong>{group.creatorName}</strong>
      </p>

      <div className="group-detail-actions">
        {group.permissions.canEditDetails && (
          <button
            className="secondary-btn"
            type="button"
            disabled={busy}
            onClick={() => {
              setEditForm(groupEditForm(group));
              setEditing((current) => !current);
            }}
          >
            {editing ? "ยกเลิกแก้ไข" : "แก้ไขรายละเอียดกลุ่ม"}
          </button>
        )}
        {group.permissions.canCloseGroup && (
          <button
            className="group-danger-btn"
            type="button"
            disabled={busy}
            onClick={closeGroup}
          >
            ปิดกลุ่ม
          </button>
        )}
      </div>

      {editing && (
        <form
          className="create-group-form group-edit-form"
          onSubmit={saveGroupDetails}
        >
          <div className="form-group">
            <label htmlFor={`group-title-${group.id}`}>ชื่อกลุ่มติว *</label>
            <input
              id={`group-title-${group.id}`}
              value={editForm.title}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, title: event.target.value }))
              }
              maxLength={100}
              required
            />
          </div>
          <SubjectSelector
            categoryId={editForm.categoryId}
            subjectId={editForm.subjectId}
            customCategory={editForm.customCategory}
            customSubject={editForm.customSubject}
            onChange={(changes) =>
              setEditForm((current) => ({ ...current, ...changes }))
            }
          />
          <TopicSelector
            categoryId={editForm.categoryId}
            subjectId={editForm.subjectId}
            value={editForm.topic}
            onChange={(value) =>
              setEditForm((current) => ({ ...current, topic: value }))
            }
          />
          <div className="form-group">
            <label htmlFor={`group-date-${group.id}`}>วันที่ติว *</label>
            <input
              id={`group-date-${group.id}`}
              type="date"
              min={localDate(new Date())}
              value={editForm.date}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, date: event.target.value }))
              }
              required
            />
          </div>
          <div className="group-edit-time-row">
            <div className="form-group">
              <label htmlFor={`group-start-${group.id}`}>เวลาเริ่มต้น *</label>
              <input
                id={`group-start-${group.id}`}
                type="time"
                value={editForm.startTime}
                onChange={(event) =>
                  setEditForm((current) => ({
                    ...current,
                    startTime: event.target.value,
                  }))
                }
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor={`group-end-${group.id}`}>เวลาสิ้นสุด *</label>
              <input
                id={`group-end-${group.id}`}
                type="time"
                value={editForm.endTime}
                onChange={(event) =>
                  setEditForm((current) => ({
                    ...current,
                    endTime: event.target.value,
                  }))
                }
                required
              />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor={`group-mode-${group.id}`}>รูปแบบการติว *</label>
            <select
              id={`group-mode-${group.id}`}
              value={editForm.mode}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, mode: event.target.value }))
              }
              required
            >
              <option value="ออนไลน์">ออนไลน์</option>
              <option value="ออนไซต์">ออนไซต์</option>
            </select>
          </div>
          <div className="form-group">
            <label htmlFor={`group-location-${group.id}`}>
              {editForm.mode === "ออนไลน์" ? "แพลตฟอร์ม / ลิงก์ห้องติว *" : "สถานที่ติว *"}
            </label>
            <input
              id={`group-location-${group.id}`}
              value={editForm.location}
              onChange={(event) =>
                setEditForm((current) => ({ ...current, location: event.target.value }))
              }
              maxLength={200}
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor={`group-max-${group.id}`}>จำนวนสมาชิกสูงสุด *</label>
            <input
              id={`group-max-${group.id}`}
              type="number"
              min="2"
              max="100"
              value={editForm.maxMembers}
              onChange={(event) =>
                setEditForm((current) => ({
                  ...current,
                  maxMembers: event.target.value,
                }))
              }
              required
            />
          </div>
          <div className="form-group">
            <label htmlFor={`group-description-${group.id}`}>รายละเอียดเพิ่มเติม</label>
            <textarea
              id={`group-description-${group.id}`}
              rows={4}
              maxLength={1000}
              value={editForm.description}
              onChange={(event) =>
                setEditForm((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
            />
          </div>
          <div className="form-actions">
            <button className="primary-btn" type="submit" disabled={busy}>
              {busy ? "กำลังบันทึก..." : "บันทึกรายละเอียด"}
            </button>
          </div>
        </form>
      )}

      {group.permissions.canAssignLeader && (
        <div className="group-management-control">
          <label htmlFor={`leader-${group.id}`}>แต่งตั้งหัวหน้ากลุ่ม</label>
          <select
            id={`leader-${group.id}`}
            value={leaderId}
            onChange={(event) => setLeaderId(event.target.value)}
          >
            {group.memberOptions.map((member) => (
              <option value={member.id} key={member.id}>{member.name}</option>
            ))}
          </select>
          <button
            className="secondary-btn"
            type="button"
            disabled={busy || leaderId === group.leaderId}
            onClick={() => onAssignLeader(group.id, leaderId)}
          >
            บันทึกหัวหน้า
          </button>
        </div>
      )}

      {group.permissions.canAssignDeputy && (
        <div className="group-management-control">
          <label htmlFor={`deputy-${group.id}`}>แต่งตั้งรองหัวหน้า</label>
          <select
            id={`deputy-${group.id}`}
            value={deputyId}
            onChange={(event) => setDeputyId(event.target.value)}
          >
            <option value="">ไม่มีรองหัวหน้า</option>
            {group.memberOptions
              .filter((member) => member.id !== group.leaderId)
              .map((member) => (
                <option value={member.id} key={member.id}>{member.name}</option>
              ))}
          </select>
          <button
            className="secondary-btn"
            type="button"
            disabled={busy || deputyId === (group.deputyId || "")}
            onClick={() => onAssignDeputy(group.id, deputyId || null)}
          >
            บันทึกตำแหน่ง
          </button>
        </div>
      )}

      {group.permissions.canReviewRequests && (
        <section className="join-request-list" aria-label="คำขอเข้าร่วม">
          <h4>คำขอเข้าร่วม ({group.requests.length})</h4>
          {group.requests.length === 0 ? (
            <p className="muted-text">ยังไม่มีคำขอที่รออนุมัติ</p>
          ) : (
            group.requests.map((request) => (
              <div className="join-request-row" key={request.id}>
                <strong>{request.name}</strong>
                <div>
                  <button
                    className="secondary-btn"
                    type="button"
                    disabled={busy}
                    onClick={() => onRequestDecision(group.id, request.id, "approve")}
                  >
                    อนุมัติ
                  </button>
                  <button
                    className="text-btn"
                    type="button"
                    disabled={busy}
                    onClick={() => onRequestDecision(group.id, request.id, "reject")}
                  >
                    ปฏิเสธ
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      <button
        className="secondary-btn group-chat-toggle"
        type="button"
        aria-expanded={chatOpen}
        onClick={() => setChatOpen((open) => !open)}
      >
        {chatOpen ? "ปิดแชตกลุ่ม" : "เปิดแชตกลุ่ม"}
      </button>
      {chatOpen && (
        <div ref={chatRef}>
          <ConversationChat
            kind="group"
            conversationId={group.id}
            currentUser={user}
            title={group.title}
          />
        </div>
      )}
    </article>
  );
}

function GroupSection({ title, groups, ...panelProps }) {
  return (
    <section className="my-groups-section">
      <h2>{title} <span>{groups.length}</span></h2>
      {groups.length === 0 ? (
        <p className="empty">ยังไม่มีกลุ่มในหมวดนี้</p>
      ) : (
        <div className="my-groups-list">
          {groups.map((group) => (
            <GroupPanel key={group.id} group={group} {...panelProps} />
          ))}
        </div>
      )}
    </section>
  );
}

export default function MyGroups() {
  const location = useLocation();
  const [data, setData] = useState({ created: [], joined: [], pending: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(location.state?.notice || "");

  const refresh = useCallback(async () => {
    const result = await api("/api/me/groups");
    setData(result);
  }, []);

  useEffect(() => {
    let active = true;
    api("/api/me/groups")
      .then((result) => {
        if (active) setData(result);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function performAction(action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      setNotice(result.message);
      await refresh();
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function decideRequest(groupId, requestId, decision) {
    return performAction(() =>
      api(`/api/groups/${groupId}/join-requests/${requestId}`, {
        method: "PATCH",
        body: JSON.stringify({ decision }),
      })
    );
  }

  function assignLeader(groupId, userId) {
    return performAction(() =>
      api(`/api/groups/${groupId}/leader`, {
        method: "PUT",
        body: JSON.stringify({ userId }),
      })
    );
  }

  function assignDeputy(groupId, userId) {
    return performAction(() =>
      api(`/api/groups/${groupId}/deputy`, {
        method: "PUT",
        body: JSON.stringify({ userId }),
      })
    );
  }

  function updateGroup(groupId, details) {
    return performAction(() =>
      api(`/api/groups/${groupId}`, {
        method: "PUT",
        body: JSON.stringify(details),
      })
    );
  }

  function closeGroup(groupId) {
    return performAction(() =>
      api(`/api/groups/${groupId}`, { method: "DELETE" })
    );
  }

  if (loading) {
    return <main className="loading-screen">กำลังโหลดกลุ่มของคุณ...</main>;
  }

  return (
    <main className="my-groups-page">
      <div className="container">
        <div className="section-heading">
          <div>
            <span className="section-kicker">YOUR STUDY GROUPS</span>
            <h1>กลุ่มของคุณ</h1>
            <p>จัดการกลุ่มที่สร้าง กลุ่มที่เข้าร่วม และคำขอเข้ากลุ่ม</p>
          </div>
          <Link className="primary-btn" to="/create-group">+ สร้างกลุ่มติว</Link>
        </div>

        {error && <p className="form-notice form-notice-error" role="alert">{error}</p>}
        {notice && <p className="form-notice" role="status">{notice}</p>}

        <GroupSection
          title="กลุ่มที่คุณสร้าง"
          groups={data.created}
          busy={busy}
          onRequestDecision={decideRequest}
          onAssignLeader={assignLeader}
          onAssignDeputy={assignDeputy}
          onUpdateGroup={updateGroup}
          onCloseGroup={closeGroup}
        />
        <GroupSection
          title="กลุ่มที่คุณเข้าร่วม"
          groups={data.joined}
          busy={busy}
          onRequestDecision={decideRequest}
          onAssignLeader={assignLeader}
          onAssignDeputy={assignDeputy}
          onUpdateGroup={updateGroup}
          onCloseGroup={closeGroup}
        />

        <section className="my-groups-section">
          <h2>คำขอที่คุณส่ง <span>{data.pending.length}</span></h2>
          {data.pending.length === 0 ? (
            <p className="empty">ยังไม่มีคำขอเข้าร่วมที่รออนุมัติ</p>
          ) : (
            <div className="my-groups-list">
              {data.pending.map((group) => (
                <article className="pending-group-card" key={group.id}>
                  <div>
                    <span className="subject">{group.category} · {group.subject}</span>
                    <h3>{group.title}</h3>
                    <p>{group.topic}</p>
                  </div>
                  <span className="role-badge">รออนุมัติ</span>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
