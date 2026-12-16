import React, { useEffect, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import { api } from "../lib/api";

const maximumFiles = 5;
const maximumFileSize = 25 * 1024 * 1024;
const messageRetentionMs = 14 * 24 * 60 * 60 * 1000;
const fileRetentionMs = 7 * 24 * 60 * 60 * 1000;
const fileTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",
  "application/zip",
  "application/x-zip-compressed",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/gzip",
  "application/x-tar",
  "audio/mpeg",
  "audio/wav",
  "video/mp4",
  "video/webm",
  "application/octet-stream",
];
const acceptTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  ".pdf",
  ".doc",
  ".docx",
  ".ppt",
  ".pptx",
  ".xls",
  ".xlsx",
  ".txt",
  ".csv",
  ".zip",
  ".7z",
  ".rar",
  ".gz",
  ".tar",
  ".mp3",
  ".wav",
  ".mp4",
  ".webm",
];

function mergeMessages(current, incoming) {
  const now = Date.now();
  const messageCutoff = now - messageRetentionMs;
  const fileCutoff = now - fileRetentionMs;
  const retainMessage = (message) => {
    if (Date.parse(message.createdAt) < messageCutoff) return null;
    return {
      ...message,
      attachments: (message.attachments || []).filter(
        (attachment) =>
          Date.parse(attachment.createdAt || message.createdAt) >= fileCutoff
      ),
    };
  };
  const messages = new Map(
    current
      .map((message) => retainMessage(message))
      .filter(Boolean)
      .map((message) => [message.id, message])
  );
  incoming.forEach((message) => {
    const retained = retainMessage(message);
    if (retained) messages.set(retained.id, retained);
    else messages.delete(message.id);
  });
  return [...messages.values()].sort(
    (first, second) =>
      first.createdAt.localeCompare(second.createdAt) ||
      first.id.localeCompare(second.id)
  );
}

function safeFileName(fileName) {
  return fileName
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120) || "attachment";
}

function formatFileSize(size) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.ceil(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function MessageAttachments({ attachments }) {
  return attachments.map((attachment) => (
    <a
      className="chat-attachment"
      href={attachment.downloadUrl}
      key={attachment.id}
      target="_blank"
      rel="noreferrer"
    >
      {attachment.contentType.startsWith("image/") ? (
        <img src={attachment.downloadUrl} alt={attachment.fileName} loading="lazy" />
      ) : (
        <span className="chat-attachment-icon" aria-hidden="true">▤</span>
      )}
      <span className="chat-attachment-info">
        <strong>{attachment.fileName}</strong>
        <small>{formatFileSize(attachment.size)}</small>
      </span>
    </a>
  ));
}

export default function ConversationChat({
  kind,
  conversationId,
  currentUser,
  title,
  avatarUrl,
}) {
  const [messages, setMessages] = useState([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState(0);
  const [uploadingFile, setUploadingFile] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef(null);
  const messagesEnd = useRef(null);
  const shouldScrollToBottom = useRef(true);

  const endpoint = kind === "group"
    ? `/api/groups/${conversationId}/messages`
    : `/api/friends/${conversationId}/messages`;

  useEffect(() => {
    let active = true;
    let conversationExpired = false;
    setMessages([]);
    setHasOlderMessages(false);
    setNotice("");

    async function loadLatest(initial = false) {
      if (!active || conversationExpired) return;
      try {
        const result = await api(endpoint);
        if (!active) return;
        if (initial) shouldScrollToBottom.current = true;
        setMessages((current) => mergeMessages(current, result.messages));
        if (initial) setHasOlderMessages(Boolean(result.nextBefore));
      } catch (requestError) {
        if (active) {
          if (requestError.status === 410) {
            conversationExpired = true;
            setMessages([]);
            setHasOlderMessages(false);
          }
          setError(requestError.message);
        }
      }
    }

    loadLatest(true);
    const intervalId = window.setInterval(() => loadLatest(), 5000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [endpoint]);

  useEffect(() => {
    if (shouldScrollToBottom.current) {
      messagesEnd.current?.scrollIntoView({ block: "end" });
      shouldScrollToBottom.current = false;
    }
  }, [messages.length]);

  function chooseFiles(event) {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length + selected.length > maximumFiles) {
      setError("แนบไฟล์ได้ไม่เกิน 5 ไฟล์ต่อข้อความ");
      return;
    }
    const totalSize = [...files, ...selected].reduce((sum, file) => sum + file.size, 0);
    if (totalSize > maximumFileSize) {
      setError("ไฟล์ที่แนบรวมกันต้องมีขนาดไม่เกิน 25 MB");
      return;
    }
    const invalid = selected.find(
      (file) =>
        file.size < 1 ||
        file.size > maximumFileSize ||
        (file.type && !fileTypes.includes(file.type))
    );
    if (invalid) {
      setError(
        `${invalid.name}: ไฟล์ต้องเป็นรูป เอกสาร หรือไฟล์ทั่วไปที่อนุญาต และมีขนาดไม่เกิน 25 MB`
      );
      return;
    }
    setError("");
    setFiles((current) => [...current, ...selected]);
  }

  function removeFile(index) {
    setFiles((current) => current.filter((_file, fileIndex) => fileIndex !== index));
  }

  async function loadOlderMessages() {
    if (!messages.length || busy) return;
    setBusy("older");
    setError("");
    try {
      const oldest = messages[0];
      const params = new URLSearchParams({
        beforeCreatedAt: oldest.createdAt,
        beforeId: oldest.id,
      });
      const result = await api(`${endpoint}?${params.toString()}`);
      setMessages((current) => mergeMessages(result.messages, current));
      setHasOlderMessages(Boolean(result.nextBefore));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const messageBody = body.trim();
    if ((!messageBody && files.length === 0) || busy) return;

    setBusy("sending");
    setError("");
    setNotice("");
    setProgress(0);
    const attachments = [];
    let messageRequestStarted = false;
    try {
      const conversation = kind === "group"
        ? { conversationType: "group", groupId: conversationId }
        : { conversationType: "direct", friendId: conversationId };
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        setUploadingFile(file.name);
        const pathname =
          `uploads/${currentUser.id}/chat/${crypto.randomUUID()}-${safeFileName(file.name)}`;
        const blob = await upload(pathname, file, {
          access: "private",
          handleUploadUrl: "/api/blob-upload",
          clientPayload: JSON.stringify({
            purpose: "chat",
            ...conversation,
          }),
          contentType: file.type || undefined,
          multipart: file.size > 4.5 * 1024 * 1024,
          onUploadProgress: (result) => {
            setProgress((index + result.percentage / 100) / files.length * 100);
          },
        });
        attachments.push({ pathname: blob.pathname, fileName: file.name });
      }

      messageRequestStarted = true;
      const result = await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ body: messageBody, attachments }),
      });
      shouldScrollToBottom.current = true;
      setMessages((current) => mergeMessages(current, [result.message]));
      if (result.evictedMessages > 0) {
        setNotice(
          `ลบข้อความเก่าสุด ${result.evictedMessages} ข้อความพร้อมไฟล์แนบแล้ว เพื่อไม่ให้ข้อมูลกลุ่มเกิน 100 MB`
        );
      }
      setBody("");
      setFiles([]);
      setUploadingFile("");
    } catch (requestError) {
      let message = requestError.message;
      if (messageRequestStarted && requestError.status === 0) {
        message = `${message} ตรวจประวัติแชตก่อนลองส่งซ้ำ`;
      } else if (attachments.length > 0) {
        try {
          await api("/api/blob-upload/cleanup", {
            method: "POST",
            body: JSON.stringify({
              paths: attachments.map((attachment) => attachment.pathname),
            }),
          });
        } catch (cleanupError) {
          message = `${message} ไม่สามารถล้างไฟล์ที่อัปโหลดไม่สำเร็จได้: ${cleanupError.message}`;
        }
      }
      setError(message);
    } finally {
      setBusy("");
      setProgress(0);
      setUploadingFile("");
    }
  }

  return (
    <section className="friend-panel friend-chat-panel conversation-chat">
      <header className="friend-chat-heading">
        {avatarUrl ? (
          <img className="friend-avatar" src={avatarUrl} alt="" />
        ) : (
          <span className="friend-avatar" aria-hidden="true">
            {title?.slice(0, 1) || "G"}
          </span>
        )}
        <div>
          <h2>{title || "แชต"}</h2>
          <span className="conversation-chat-caption">
            รูป/ไฟล์ 7 วัน · ข้อความ 14 วัน
            {kind === "group" &&
              " · ข้อความและไฟล์รวม 100 MB; เต็มแล้วลบข้อความเก่าสุดพร้อมไฟล์ · ลบกลุ่มเมื่อหมดเวลา"}
          </span>
        </div>
      </header>
      {error && <p className="form-notice form-notice-error" role="alert">{error}</p>}
      {notice && <p className="form-notice" role="status">{notice}</p>}
      <div className="friend-chat-messages" aria-live="polite">
        {hasOlderMessages && (
          <button
            className="text-btn"
            type="button"
            disabled={Boolean(busy)}
            onClick={loadOlderMessages}
          >
            {busy === "older" ? "กำลังโหลด..." : "โหลดข้อความก่อนหน้า"}
          </button>
        )}
        {messages.length === 0 ? (
          <p className="muted-text">เริ่มบทสนทนาได้เลย</p>
        ) : (
          messages.map((message) => (
            <article
              className={`chat-message${message.senderId === currentUser.id ? " own" : ""}`}
              key={message.id}
            >
              {kind === "group" && message.senderId !== currentUser.id && (
                <strong className="chat-sender-name">
                  {message.senderName || "สมาชิกที่ออกจากระบบแล้ว"}
                </strong>
              )}
              {message.body && <p>{message.body}</p>}
              <MessageAttachments attachments={message.attachments || []} />
              {!message.body && !message.attachments?.length && (
                <p className="muted-text">ไฟล์แนบหมดอายุหรือถูกลบตามโควตาแล้ว</p>
              )}
            </article>
          ))
        )}
        <span ref={messagesEnd} />
      </div>

      {files.length > 0 && (
        <ul className="chat-pending-files" aria-label="ไฟล์ที่เลือก">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.lastModified}-${index}`}>
              <span>{file.name} · {formatFileSize(file.size)}</span>
              <button
                type="button"
                aria-label={`นำ ${file.name} ออก`}
                disabled={Boolean(busy)}
                onClick={() => removeFile(index)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {busy === "sending" && uploadingFile && (
        <p className="chat-upload-progress" role="status">
          กำลังอัปโหลด {uploadingFile} ({Math.round(progress)}%)
        </p>
      )}
      <form className="friend-message-form" onSubmit={sendMessage}>
        <label className="sr-only" htmlFor={`message-${kind}-${conversationId}`}>
          ข้อความ
        </label>
        <input
          id={`message-${kind}-${conversationId}`}
          type="text"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="พิมพ์ข้อความ..."
          maxLength={2000}
          disabled={Boolean(busy)}
        />
        <input
          ref={fileInput}
          className="sr-only"
          type="file"
          multiple
          accept={acceptTypes.join(",")}
          onChange={chooseFiles}
        />
        <button
          className="chat-attach-button"
          type="button"
          aria-label="แนบไฟล์"
          title="แนบไฟล์ (ไม่เกิน 25 MB)"
          disabled={Boolean(busy) || files.length >= maximumFiles}
          onClick={() => fileInput.current?.click()}
        >
          📎
        </button>
        <button
          className="primary-btn"
          type="submit"
          disabled={Boolean(busy) || (!body.trim() && files.length === 0)}
        >
          {busy === "sending" ? "กำลังส่ง..." : "ส่ง"}
        </button>
      </form>
    </section>
  );
}
