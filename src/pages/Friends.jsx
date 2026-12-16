import React, { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import ConversationChat from "../components/ConversationChat";
import { useAuth } from "../context/AuthContext";

export default function Friends() {
  const { user } = useAuth();
  const [data, setData] = useState({ friends: [], incoming: [], outgoing: [] });
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [selectedFriend, setSelectedFriend] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const result = await api("/api/me/friends");
    setData(result);
    setSelectedFriend((current) =>
      current
        ? result.friends.find((friend) => friend.id === current.id) ?? null
        : null
    );
  }, []);

  useEffect(() => {
    let active = true;
    api("/api/me/friends")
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

  async function searchUsers(searchTerm = query) {
    const value = searchTerm.trim();
    if (value.length < 2) {
      setError("พิมพ์ชื่ออย่างน้อย 2 ตัวอักษรเพื่อค้นหา");
      return;
    }

    setSearching(true);
    setError("");
    setNotice("");
    try {
      const result = await api(`/api/users/search?q=${encodeURIComponent(value)}`);
      setSearchResults(result.users);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSearching(false);
    }
  }

  async function handleRequest(userId) {
    setBusy(userId);
    setError("");
    setNotice("");
    try {
      const result = await api("/api/friend-requests", {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
      setNotice(result.message);
      await refresh();
      if (query.trim().length >= 2) await searchUsers(query);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  }

  async function handleDecision(requestId, decision) {
    setBusy(requestId);
    setError("");
    setNotice("");
    try {
      const result = await api(`/api/friend-requests/${requestId}`, {
        method: "PATCH",
        body: JSON.stringify({ decision }),
      });
      setNotice(result.message);
      await refresh();
      if (query.trim().length >= 2) await searchUsers(query);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <main className="friends-page container">
      <header className="section-heading">
        <div>
          <span className="eyebrow">เชื่อมต่อกับเพื่อน</span>
          <h1>เพื่อนและแชต</h1>
          <p>ค้นหาจากชื่อที่แสดง ส่งคำขอเป็นเพื่อน แล้วคุยกันได้แบบส่วนตัว</p>
        </div>
      </header>

      {error && <p className="form-notice form-notice-error" role="alert">{error}</p>}
      {notice && <p className="form-notice" role="status">{notice}</p>}

      <section className="friend-discovery">
        <div className="friend-panel">
          <h2>ค้นหาเพื่อน</h2>
          <form
            className="friend-search-form"
            onSubmit={(event) => {
              event.preventDefault();
              searchUsers();
            }}
          >
            <label className="sr-only" htmlFor="friend-search">ชื่อที่แสดง</label>
            <input
              id="friend-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="พิมพ์ชื่อที่แสดงอย่างน้อย 2 ตัวอักษร"
              maxLength={50}
            />
            <button className="primary-btn" type="submit" disabled={searching}>
              {searching ? "กำลังค้นหา..." : "ค้นหา"}
            </button>
          </form>
          {searchResults.length > 0 ? (
            <div className="friend-request-list">
              {searchResults.map((person) => {
                let buttonLabel = "เพิ่มเพื่อน";
                let onClick = () => handleRequest(person.id);
                let disabled = busy === person.id;
                if (person.isFriend) {
                  buttonLabel = "เป็นเพื่อนแล้ว";
                  disabled = true;
                } else if (person.incomingStatus === "pending") {
                  buttonLabel = "ยอมรับคำขอ";
                  onClick = () => handleDecision(person.incomingRequestId, "accept");
                  disabled = busy === person.incomingRequestId;
                } else if (person.outgoingStatus === "pending") {
                  buttonLabel = "รอตอบรับ";
                  disabled = true;
                }

                return (
                  <div className="friend-row" key={person.id}>
                    <span className="friend-row-person">
                      {person.avatarUrl ? (
                        <img className="friend-avatar" src={person.avatarUrl} alt="" />
                      ) : (
                        <span className="friend-avatar" aria-hidden="true">
                          {person.name.slice(0, 1)}
                        </span>
                      )}
                      <strong>{person.name}</strong>
                    </span>
                    <button
                      className="secondary-btn"
                      type="button"
                      onClick={onClick}
                      disabled={disabled}
                    >
                      {buttonLabel}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted-text">
              {searching
                ? "กำลังค้นหา..."
                : query.length >= 2
                  ? "ไม่พบผู้ใช้ที่ตรงกับคำค้นหา"
                  : "ผลการค้นหาจะแสดงที่นี่"}
            </p>
          )}
        </div>

        <div className="friend-panel">
          <h2>คำขอเป็นเพื่อน <span>{data.incoming.length}</span></h2>
          {data.incoming.length === 0 ? (
            <p className="muted-text">ยังไม่มีคำขอใหม่</p>
          ) : (
            <div className="friend-request-list">
              {data.incoming.map((request) => (
                <div className="friend-row" key={request.id}>
                  <span className="friend-row-person">
                    {request.avatarUrl ? (
                      <img className="friend-avatar" src={request.avatarUrl} alt="" />
                    ) : (
                      <span className="friend-avatar" aria-hidden="true">
                        {request.name.slice(0, 1)}
                      </span>
                    )}
                    <strong>{request.name}</strong>
                  </span>
                  <div>
                    <button
                      className="secondary-btn"
                      type="button"
                      disabled={busy === request.id}
                      onClick={() => handleDecision(request.id, "accept")}
                    >
                      ยอมรับ
                    </button>
                    <button
                      className="text-btn"
                      type="button"
                      disabled={busy === request.id}
                      onClick={() => handleDecision(request.id, "reject")}
                    >
                      ปฏิเสธ
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {data.outgoing.length > 0 && (
            <p className="muted-text friend-outgoing">
              รอการตอบรับจาก {data.outgoing.map((request) => request.name).join(", ")}
            </p>
          )}
        </div>
      </section>

      {loading ? (
        <p className="muted-text">กำลังโหลดรายชื่อเพื่อน...</p>
      ) : (
        <section className="friends-chat-layout" aria-label="รายชื่อเพื่อนและแชต">
          <aside className="friend-panel friends-sidebar">
            <h2>เพื่อนของคุณ <span>{data.friends.length}</span></h2>
            {data.friends.length === 0 ? (
              <p className="muted-text">เมื่อมีเพื่อนแล้ว รายชื่อจะแสดงที่นี่</p>
            ) : (
              <div className="friend-list">
                {data.friends.map((friend) => (
                  <button
                    className={`friend-list-item${selectedFriend?.id === friend.id ? " is-selected" : ""}`}
                    type="button"
                    key={friend.id}
                    onClick={() => setSelectedFriend(friend)}
                  >
                    {friend.avatarUrl ? (
                      <img className="friend-avatar" src={friend.avatarUrl} alt="" />
                    ) : (
                      <span className="friend-avatar" aria-hidden="true">
                        {friend.name.slice(0, 1)}
                      </span>
                    )}
                    <span>{friend.name}</span>
                  </button>
                ))}
              </div>
            )}
          </aside>

          {selectedFriend ? (
            <ConversationChat
              key={selectedFriend.id}
              kind="direct"
              conversationId={selectedFriend.id}
              currentUser={user}
              title={selectedFriend.name}
              avatarUrl={selectedFriend.avatarUrl}
            />
          ) : (
            <section className="friend-panel friend-chat-panel friend-chat-empty" aria-label="แชตส่วนตัว">
              <span aria-hidden="true">✉</span>
              <p>เลือกเพื่อนเพื่อเริ่มแชต</p>
            </section>
          )}
        </section>
      )}
    </main>
  );
}
