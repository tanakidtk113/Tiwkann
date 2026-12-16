import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import express from "express";
import { del, head, issueSignedToken, presignUrl } from "@vercel/blob";
import { handleUpload } from "@vercel/blob/client";
import {
  getCategories,
  getSubjectsByCategory,
} from "../src/data/subjects.js";
import {
  enqueueBlobPaths,
  fileRetentionMs,
  groupHasEnded,
  makeRoomForGroupMessage,
  messageRetentionMs,
  processBlobDeletionQueue,
  runRetentionCleanup,
  thailandDateTime,
} from "./retention.js";

const scryptAsync = promisify(scrypt);
const sessionCookie = "tiwkann_session";
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const maximumAttachmentBytes = 25 * 1024 * 1024;
const maximumAvatarBytes = 1.5 * 1024 * 1024;
const maximumAttachmentsPerMessage = 5;
const attachmentContentTypes = [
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
const avatarContentTypes = ["image/jpeg", "image/png", "image/webp"];
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const groupStyles = {
  mathematics: { icon: "∑", color: "violet" },
  science: { icon: "⚛", color: "peach" },
  technology: { icon: "</>", color: "mint" },
  language: { icon: "Aa", color: "blue" },
};
let cachedBlobReadToken = null;
let cachedBlobReadTokenExpiresAt = 0;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function canonicalUserPair(firstUserId, secondUserId) {
  return firstUserId < secondUserId
    ? [firstUserId, secondUserId]
    : [secondUserId, firstUserId];
}

function blobStorageConfigured() {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN ||
      (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)
  );
}

function blobUploadsConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function avatarUrl(userId, avatarPath) {
  return avatarPath ? `/api/users/${encodeURIComponent(userId)}/avatar` : null;
}

async function getBlobReadToken() {
  if (
    cachedBlobReadToken &&
    cachedBlobReadTokenExpiresAt > Date.now() + 60_000
  ) {
    return cachedBlobReadToken;
  }

  const validUntil = Date.now() + 60 * 60 * 1000;
  cachedBlobReadToken = await issueSignedToken({
    pathname: "*",
    operations: ["get"],
    validUntil,
  });
  cachedBlobReadTokenExpiresAt = validUntil;
  return cachedBlobReadToken;
}

async function signedPrivateBlobUrl(pathname) {
  const token = await getBlobReadToken();
  const { presignedUrl } = await presignUrl(token, {
    operation: "get",
    pathname,
    access: "private",
    validUntil: Date.now() + 5 * 60 * 1000,
  });
  return presignedUrl;
}

async function hasFriendship(database, firstUserId, secondUserId) {
  if (!firstUserId || !secondUserId || firstUserId === secondUserId) {
    return false;
  }
  const [userLowId, userHighId] = canonicalUserPair(firstUserId, secondUserId);
  return Boolean(
    await database.get(
      "SELECT 1 FROM friendships WHERE user_low_id = ? AND user_high_id = ?",
      userLowId,
      userHighId
    )
  );
}

async function canAccessChat(database, userId, payload) {
  if (payload?.conversationType === "direct") {
    return hasFriendship(database, userId, text(payload.friendId));
  }
  if (payload?.conversationType === "group") {
    const group = await database.get(
      "SELECT date, end_time FROM groups WHERE id = ?",
      text(payload.groupId)
    );
    return Boolean(
      group &&
        !groupHasEnded(group) &&
        await database.get(
          "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
          text(payload.groupId),
          userId
        )
    );
  }
  return false;
}

function safeFileName(value) {
  return text(value)
    .replace(/[\\/\u0000-\u001f\u007f]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 180);
}

async function verifyChatAttachments(database, userId, rawAttachments) {
  if (rawAttachments === undefined) return [];
  if (
    !Array.isArray(rawAttachments) ||
    rawAttachments.length > maximumAttachmentsPerMessage
  ) {
    const error = new Error("ส่งไฟล์ได้ไม่เกิน 5 ไฟล์ต่อข้อความ");
    error.status = 400;
    throw error;
  }
  if (rawAttachments.length === 0) return [];
  if (!blobStorageConfigured()) {
    const error = new Error("ระบบจัดเก็บไฟล์ยังไม่ได้ตั้งค่า");
    error.status = 503;
    throw error;
  }

  const seenPaths = new Set();
  const attachments = [];
  let totalSize = 0;
  for (const rawAttachment of rawAttachments) {
    const pathname = text(rawAttachment?.pathname);
    const fileName = safeFileName(rawAttachment?.fileName);
    if (
      !pathname.startsWith(`uploads/${userId}/chat/`) ||
      pathname.includes("..") ||
      pathname.length > 500 ||
      !fileName
    ) {
      const error = new Error("ข้อมูลไฟล์แนบไม่ถูกต้อง");
      error.status = 400;
      throw error;
    }
    if (seenPaths.has(pathname)) {
      const error = new Error("ไม่สามารถแนบไฟล์ซ้ำในข้อความเดียวกันได้");
      error.status = 400;
      throw error;
    }
    seenPaths.add(pathname);

    const metadata = await head(pathname);
    if (
      metadata.size < 1 ||
      metadata.size > maximumAttachmentBytes ||
      !attachmentContentTypes.includes(metadata.contentType)
    ) {
      const error = new Error("ชนิดหรือขนาดของไฟล์นี้ไม่ได้รับอนุญาต");
      error.status = 400;
      throw error;
    }
    attachments.push({
      id: randomUUID(),
      pathname,
      fileName,
      contentType: metadata.contentType,
      size: metadata.size,
      createdAt: new Date().toISOString(),
    });
    totalSize += metadata.size;
  }
  if (totalSize > maximumAttachmentBytes) {
    const error = new Error("ไฟล์ที่แนบรวมกันต้องมีขนาดไม่เกิน 25 MB");
    error.status = 400;
    throw error;
  }
  return attachments;
}

async function loadMessageAttachments(
  database,
  tableName,
  messageIds,
  createdAfter
) {
  if (messageIds.length === 0) return [];
  const placeholders = messageIds.map(() => "?").join(", ");
  return database.all(
    `SELECT id, message_id AS "messageId", file_name AS "fileName",
            content_type AS "contentType", file_size AS size,
            created_at AS "createdAt"
     FROM ${tableName}
     WHERE message_id IN (${placeholders}) AND created_at >= ?
     ORDER BY created_at, id`,
    ...messageIds,
    createdAfter
  );
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(request, name) {
  const cookies = request.headers.cookie?.split(";") ?? [];
  const entry = cookies.find((cookie) => cookie.trim().startsWith(`${name}=`));
  return entry ? entry.trim().slice(name.length + 1) : null;
}

function setSessionCookie(response, token) {
  response.cookie(sessionCookie, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: sessionLifetimeMs,
  });
}

function clearSessionCookie(response) {
  response.clearCookie(sessionCookie, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

async function createSession(database, userId) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + sessionLifetimeMs).toISOString();
  await database.run(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
    hashToken(token),
    userId,
    expiresAt
  );
  return token;
}

async function findSessionUser(database, token) {
  if (!token) return null;

  const tokenHash = hashToken(token);
  const session = await database.get(
    `SELECT users.id, users.name, users.email, users.avatar_path, sessions.expires_at
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ?`,
    tokenHash
  );

  if (!session) return null;

  if (session.expires_at <= new Date().toISOString()) {
    await database.run("DELETE FROM sessions WHERE token_hash = ?", tokenHash);
    return null;
  }

  return {
    id: session.id,
    name: session.name,
    email: session.email,
    avatarUrl: avatarUrl(session.id, session.avatar_path),
  };
}

function requireUser(database) {
  return async (request, response, next) => {
    request.user = await findSessionUser(
      database,
      readCookie(request, sessionCookie)
    );
    if (!request.user) {
      clearSessionCookie(response);
      return response.status(401).json({ message: "กรุณาเข้าสู่ระบบก่อน" });
    }
    next();
  };
}

function attachOptionalUser(database) {
  return async (request, response, next) => {
    request.user = await findSessionUser(
      database,
      readCookie(request, sessionCookie)
    );
    next();
  };
}

function localDateTimeInThailand(date = new Date()) {
  return thailandDateTime(date);
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function resolveSubject(body) {
  const categoryId = text(body.categoryId);
  const subjectId = text(body.subjectId);
  const categoryIsCustom = categoryId === "__other__";
  const category = categoryIsCustom
    ? text(body.customCategory)
    : getCategories().find((item) => item.id === categoryId)?.name;

  if (!category || category.length > 100) return null;

  const subjectIsCustom = subjectId === "__other__";
  const subject = subjectIsCustom
    ? text(body.customSubject)
    : getSubjectsByCategory(categoryId).find(
        (item) => item.id === subjectId
      )?.name;

  if (!subject || subject.length > 100) return null;

  return {
    categoryId,
    categoryName: category,
    subjectId,
    subjectName: subject,
  };
}

function validateGroup(body, { allowPastStart = false } = {}) {
  const title = text(body.title);
  const topic = text(body.topic);
  const date = text(body.date);
  const startTime = text(body.startTime);
  const endTime = text(body.endTime);
  const location = text(body.location);
  const mode = text(body.mode);
  const maxMembers = Number(body.maxMembers);
  const description = text(body.description);
  const subject = resolveSubject(body);

  if (!title || title.length > 100) {
    return { error: "ชื่อกลุ่มต้องมีความยาว 1-100 ตัวอักษร" };
  }
  if (!subject) return { error: "กรุณาเลือกหมวดหมู่และรายวิชาให้ถูกต้อง" };
  if (!topic || topic.length > 150) {
    return { error: "หัวข้อการติวต้องมีความยาว 1-150 ตัวอักษร" };
  }
  if (!isValidDate(date) || !timePattern.test(startTime) || !timePattern.test(endTime)) {
    return { error: "กรุณาระบุวันที่และเวลาให้ถูกต้อง" };
  }
  if (date < localDateTimeInThailand().date) {
    return { error: "ไม่สามารถเลือกวันที่ผ่านมาแล้วได้" };
  }
  if (
    !allowPastStart &&
    date === localDateTimeInThailand().date &&
    startTime < localDateTimeInThailand().time
  ) {
    return { error: "เวลาเริ่มต้นต้องไม่อยู่ในอดีต" };
  }
  if (endTime <= startTime) {
    return { error: "เวลาสิ้นสุดต้องมากกว่าเวลาเริ่มต้น" };
  }
  if (!["ออนไลน์", "ออนไซต์"].includes(mode)) {
    return { error: "กรุณาเลือกรูปแบบการติว" };
  }
  if (!location || location.length > 200) {
    return { error: "สถานที่หรือลิงก์ต้องมีความยาว 1-200 ตัวอักษร" };
  }
  if (!Number.isInteger(maxMembers) || maxMembers < 2 || maxMembers > 100) {
    return { error: "จำนวนสมาชิกต้องอยู่ระหว่าง 2-100 คน" };
  }
  if (description.length > 1000) {
    return { error: "รายละเอียดเพิ่มเติมต้องไม่เกิน 1000 ตัวอักษร" };
  }

  return {
    value: {
      title,
      ...subject,
      topic,
      date,
      startTime,
      endTime,
      mode,
      location,
      maxMembers,
      description,
    },
  };
}

async function groupRows(database, userId) {
  const rows = await database.all(
    `SELECT groups.*,
      creator.name AS creator_name,
      leader.name AS leader_name,
      deputy.name AS deputy_name,
      (SELECT COUNT(*) FROM group_members
        WHERE group_members.group_id = groups.id) AS member_count,
      CASE
        WHEN current_member.user_id IS NOT NULL THEN 'member'
        ELSE current_request.status
      END AS membership_status
     FROM groups
     JOIN users AS creator ON creator.id = groups.creator_id
     JOIN users AS leader ON leader.id = groups.leader_id
     LEFT JOIN users AS deputy ON deputy.id = groups.deputy_id
     LEFT JOIN group_members AS current_member
       ON current_member.group_id = groups.id
      AND current_member.user_id = ?
     LEFT JOIN join_requests AS current_request
       ON current_request.group_id = groups.id
      AND current_request.user_id = ?
     ORDER BY groups.date, groups.start_time, groups.created_at DESC`,
    userId ?? null,
    userId ?? null
  );
  return rows.filter((row) => !groupHasEnded(row));
}

function groupDto(row, userId) {
  const roles = [];
  if (userId && row.creator_id === userId) roles.push("creator");
  if (userId && row.leader_id === userId) roles.push("leader");
  if (userId && row.deputy_id === userId) roles.push("deputy");
  if (userId && row.membership_status === "member" && roles.length === 0) {
    roles.push("member");
  }

  const style = groupStyles[row.category_id] ?? {
    icon: "📚",
    color: "violet",
  };

  return {
    id: row.id,
    title: row.title,
    categoryId: row.category_id,
    category: row.category_name,
    subjectId: row.subject_id,
    subject: row.subject_name,
    topic: row.topic,
    location: row.location,
    mode: row.mode,
    members: Number(row.member_count),
    max: row.max_members,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    description: row.description,
    icon: style.icon,
    color: style.color,
    creatorId: row.creator_id,
    creatorName: row.creator_name,
    leaderId: row.leader_id,
    leaderName: row.leader_name,
    deputyId: row.deputy_id,
    deputyName: row.deputy_name,
    membershipStatus: row.membership_status ?? null,
    roles,
  };
}

async function groupManagement(database, row, userId) {
  const canAssignLeader = row.creator_id === userId;
  const canAssignDeputy = row.leader_id === userId;
  const canReviewRequests =
    row.leader_id === userId || row.deputy_id === userId;
  const canEditDetails =
    row.creator_id === userId ||
    row.leader_id === userId ||
    row.deputy_id === userId;

  const memberOptions =
    canAssignLeader || canAssignDeputy || canReviewRequests || canEditDetails
      ? await database.all(
          `SELECT users.id, users.name
           FROM group_members
           JOIN users ON users.id = group_members.user_id
           WHERE group_members.group_id = ?
           ORDER BY users.name COLLATE NOCASE`,
          row.id
        )
      : [];

  const requests = canReviewRequests
    ? await database.all(
        `SELECT join_requests.id, join_requests.user_id AS userId,
                users.name, join_requests.created_at AS createdAt
         FROM join_requests
         JOIN users ON users.id = join_requests.user_id
         WHERE join_requests.group_id = ?
           AND join_requests.status = 'pending'
         ORDER BY join_requests.created_at`,
        row.id
      )
    : [];

  return {
    ...groupDto(row, userId),
    permissions: {
      canAssignLeader,
      canAssignDeputy,
      canReviewRequests,
      canEditDetails,
      canCloseGroup: row.creator_id === userId,
    },
    memberOptions,
    requests,
  };
}

function withTransaction(database, operation) {
  return database.transaction(operation);
}

function safeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: avatarUrl(row.id, row.avatar_path),
  };
}

export function createApp(database, { serveStatic = false } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  app.use("/api", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  const auth = requireUser(database);
  const optionalAuth = attachOptionalUser(database);

  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.post("/api/auth/register", async (request, response) => {
    const name = text(request.body?.name);
    const email = text(request.body?.email).toLocaleLowerCase();
    const password = request.body?.password;

    if (name.length < 2 || name.length > 50) {
      return response.status(400).json({
        message: "ชื่อที่แสดงต้องมีความยาว 2-50 ตัวอักษร",
      });
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return response.status(400).json({ message: "กรุณากรอกอีเมลให้ถูกต้อง" });
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 200) {
      return response.status(400).json({
        message: "รหัสผ่านต้องมีความยาว 8-200 ตัวอักษร",
      });
    }

    const salt = randomBytes(16).toString("hex");
    const passwordHash = (await scryptAsync(password, salt, 64)).toString("hex");
    const user = {
      id: randomUUID(),
      name,
      email,
      passwordSalt: salt,
      passwordHash,
      createdAt: new Date().toISOString(),
    };

    try {
      const token = await withTransaction(database, async (transaction) => {
        await transaction.run(
          `INSERT INTO users (id, name, email, password_salt, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          user.id,
          user.name,
          user.email,
          user.passwordSalt,
          user.passwordHash,
          user.createdAt
        );
        return createSession(transaction, user.id);
      });
      setSessionCookie(response, token);
      return response.status(201).json({ user: safeUser(user) });
    } catch (error) {
      if (
        error.code === "23505" ||
        (error.code === "ERR_SQLITE_ERROR" &&
          /UNIQUE constraint failed/i.test(error.message))
      ) {
        return response.status(409).json({
          message: "อีเมลนี้ถูกใช้งานแล้ว",
        });
      }
      throw error;
    }
  });

  app.post("/api/auth/login", async (request, response) => {
    const email = text(request.body?.email).toLocaleLowerCase();
    const password = request.body?.password;
    if (typeof password !== "string" || !email) {
      return response.status(400).json({
        message: "กรุณากรอกอีเมลและรหัสผ่าน",
      });
    }

    const user = await database.get(
      `SELECT id, name, email, avatar_path, password_salt, password_hash
       FROM users WHERE email = ?`,
      email
    );
    const salt = user?.password_salt ?? randomBytes(16).toString("hex");
    const candidate = await scryptAsync(password, salt, 64);
    const expected = Buffer.from(user?.password_hash ?? "", "hex");
    const isValid =
      user !== undefined &&
      expected.length === candidate.length &&
      timingSafeEqual(expected, candidate);

    if (!isValid) {
      return response.status(401).json({
        message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
      });
    }

    const token = await createSession(database, user.id);
    setSessionCookie(response, token);
    return response.json({ user: safeUser(user) });
  });

  app.get("/api/auth/me", optionalAuth, (request, response) => {
    response.json({ user: request.user });
  });

  app.patch("/api/me/profile", auth, async (request, response) => {
    const name = text(request.body?.name);
    if (name.length < 2 || name.length > 50) {
      return response.status(400).json({
        message: "ชื่อที่แสดงต้องมีความยาว 2-50 ตัวอักษร",
      });
    }

    await database.run(
      "UPDATE users SET name = ? WHERE id = ?",
      name,
      request.user.id
    );
    const updatedUser = await database.get(
      "SELECT id, name, email, avatar_path FROM users WHERE id = ?",
      request.user.id
    );
    response.json({ user: safeUser(updatedUser), message: "บันทึกชื่อเรียบร้อยแล้ว" });
  });

  app.put("/api/me/password", auth, async (request, response) => {
    const currentPassword = request.body?.currentPassword;
    const newPassword = request.body?.newPassword;
    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string" ||
      currentPassword.length > 200 ||
      newPassword.length < 8 ||
      newPassword.length > 200
    ) {
      return response.status(400).json({
        message: "รหัสผ่านใหม่ต้องมีความยาว 8-200 ตัวอักษร",
      });
    }

    const account = await database.get(
      "SELECT password_salt, password_hash, avatar_path FROM users WHERE id = ?",
      request.user.id
    );
    const currentHash = await scryptAsync(
      currentPassword,
      account.password_salt,
      64
    );
    const expectedHash = Buffer.from(account.password_hash, "hex");
    if (
      expectedHash.length !== currentHash.length ||
      !timingSafeEqual(expectedHash, currentHash)
    ) {
      return response.status(401).json({ message: "รหัสผ่านปัจจุบันไม่ถูกต้อง" });
    }
    if (currentPassword === newPassword) {
      return response.status(400).json({
        message: "รหัสผ่านใหม่ต้องแตกต่างจากรหัสผ่านปัจจุบัน",
      });
    }

    const salt = randomBytes(16).toString("hex");
    const passwordHash = (await scryptAsync(newPassword, salt, 64)).toString("hex");
    const sessionToken = readCookie(request, sessionCookie);
    await withTransaction(database, async (transaction) => {
      await transaction.run(
        "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
        salt,
        passwordHash,
        request.user.id
      );
      await transaction.run(
        "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
        request.user.id,
        hashToken(sessionToken)
      );
    });
    response.json({
      message: "เปลี่ยนรหัสผ่านแล้ว ระบบจะออกจากบัญชีในอุปกรณ์อื่น",
    });
  });

  app.post("/api/blob-upload", auth, async (request, response) => {
    if (!blobUploadsConfigured()) {
      return response.status(503).json({
        message: "ยังไม่ได้ตั้งค่า BLOB_READ_WRITE_TOKEN สำหรับอัปโหลดไฟล์",
      });
    }

    const result = await handleUpload({
      body: request.body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        let payload;
        try {
          payload = JSON.parse(clientPayload || "{}");
        } catch {
          const error = new Error("ข้อมูลการอัปโหลดไม่ถูกต้อง");
          error.status = 400;
          throw error;
        }

        const isAvatar = payload.purpose === "avatar";
        const requiredPrefix = isAvatar
          ? `uploads/${request.user.id}/avatar/`
          : `uploads/${request.user.id}/chat/`;
        if (
          !pathname.startsWith(requiredPrefix) ||
          pathname.includes("..") ||
          pathname.length > 500
        ) {
          const error = new Error("ตำแหน่งจัดเก็บไฟล์ไม่ถูกต้อง");
          error.status = 400;
          throw error;
        }

        if (isAvatar) {
          return {
            allowedContentTypes: avatarContentTypes,
            maximumSizeInBytes: maximumAvatarBytes,
            addRandomSuffix: false,
            validUntil: Date.now() + 10 * 60 * 1000,
          };
        }
        if (
          payload.purpose !== "chat" ||
          !(await canAccessChat(database, request.user.id, payload))
        ) {
          const error = new Error("คุณไม่มีสิทธิ์อัปโหลดไฟล์ไปยังแชตนี้");
          error.status = 403;
          throw error;
        }

        return {
          allowedContentTypes: attachmentContentTypes,
          maximumSizeInBytes: maximumAttachmentBytes,
          addRandomSuffix: false,
          validUntil: Date.now() + 10 * 60 * 1000,
        };
      },
    });
    response.json(result);
  });

  app.post("/api/blob-upload/cleanup", auth, async (request, response) => {
    if (!blobUploadsConfigured()) {
      return response.status(503).json({
        message: "ยังไม่ได้ตั้งค่า Vercel Blob สำหรับลบไฟล์ที่ไม่ได้ใช้",
      });
    }

    const paths = request.body?.paths;
    if (!Array.isArray(paths) || paths.length > maximumAttachmentsPerMessage) {
      return response.status(400).json({ message: "รายการไฟล์ไม่ถูกต้อง" });
    }

    let removed = 0;
    for (const rawPath of new Set(paths.map(text))) {
      const pathname = rawPath;
      if (
        (!pathname.startsWith(`uploads/${request.user.id}/chat/`) &&
          !pathname.startsWith(`uploads/${request.user.id}/avatar/`)) ||
        pathname.includes("..") ||
        pathname.length > 500
      ) {
        return response.status(400).json({ message: "ตำแหน่งไฟล์ไม่ถูกต้อง" });
      }

      const referenced = await database.get(
        `SELECT 1 FROM users WHERE id = ? AND avatar_path = ?
         UNION ALL
         SELECT 1 FROM direct_message_attachments WHERE blob_path = ?
         UNION ALL
         SELECT 1 FROM group_message_attachments WHERE blob_path = ?
         LIMIT 1`,
        request.user.id,
        pathname,
        pathname,
        pathname
      );
      if (!referenced) {
        await del(pathname);
        removed += 1;
      }
    }
    response.json({ removed });
  });

  app.patch("/api/me/avatar", auth, async (request, response) => {
    const pathname = text(request.body?.pathname);
    if (!pathname.startsWith(`uploads/${request.user.id}/avatar/`)) {
      return response.status(400).json({ message: "ไม่พบรูปโปรไฟล์ที่อัปโหลด" });
    }
    if (!blobStorageConfigured()) {
      return response.status(503).json({
        message: "ยังไม่ได้เชื่อมต่อ Vercel Blob สำหรับรูปโปรไฟล์",
      });
    }

    const metadata = await head(pathname);
    if (
      metadata.size < 1 ||
      metadata.size > maximumAvatarBytes ||
      !avatarContentTypes.includes(metadata.contentType)
    ) {
      return response.status(400).json({
        message: "รูปโปรไฟล์ต้องเป็น JPG, PNG หรือ WebP และไม่เกิน 1.5 MB",
      });
    }

    const previous = await database.get(
      "SELECT avatar_path FROM users WHERE id = ?",
      request.user.id
    );
    await database.run(
      "UPDATE users SET avatar_path = ? WHERE id = ?",
      pathname,
      request.user.id
    );
    let warning = "";
    if (previous?.avatar_path && previous.avatar_path !== pathname) {
      try {
        await del(previous.avatar_path);
      } catch (error) {
        console.error("Could not remove replaced profile image:", error);
        warning = "เปลี่ยนรูปแล้ว แต่ลบรูปเดิมจากพื้นที่จัดเก็บไม่สำเร็จ";
      }
    }
    const updatedUser = await database.get(
      "SELECT id, name, email, avatar_path FROM users WHERE id = ?",
      request.user.id
    );
    response.json({
      user: safeUser(updatedUser),
      message: warning || "เปลี่ยนรูปโปรไฟล์แล้ว",
    });
  });

  app.delete("/api/me/avatar", auth, async (request, response) => {
    const previous = await database.get(
      "SELECT avatar_path FROM users WHERE id = ?",
      request.user.id
    );
    await database.run(
      "UPDATE users SET avatar_path = NULL WHERE id = ?",
      request.user.id
    );
    let warning = "";
    if (previous?.avatar_path && blobStorageConfigured()) {
      try {
        await del(previous.avatar_path);
      } catch (error) {
        console.error("Could not remove profile image:", error);
        warning = "ลบรูปจากบัญชีแล้ว แต่ลบไฟล์ต้นฉบับไม่สำเร็จ";
      }
    }
    const updatedUser = await database.get(
      "SELECT id, name, email, avatar_path FROM users WHERE id = ?",
      request.user.id
    );
    response.json({
      user: safeUser(updatedUser),
      message: warning || "ลบรูปโปรไฟล์แล้ว",
    });
  });

  app.get("/api/users/:userId/avatar", auth, async (request, response) => {
    const user = await database.get(
      "SELECT avatar_path FROM users WHERE id = ?",
      request.params.userId
    );
    if (!user?.avatar_path) {
      return response.status(404).json({ message: "ไม่พบรูปโปรไฟล์" });
    }
    if (!blobStorageConfigured()) {
      return response.status(503).json({
        message: "ยังไม่ได้เชื่อมต่อ Vercel Blob",
      });
    }
    response.redirect(302, await signedPrivateBlobUrl(user.avatar_path));
  });

  app.post("/api/auth/logout", async (request, response) => {
    const token = readCookie(request, sessionCookie);
    if (token) {
      await database.run(
        "DELETE FROM sessions WHERE token_hash = ?",
        hashToken(token)
      );
    }
    clearSessionCookie(response);
    response.json({ success: true });
  });

  app.delete("/api/me/account", auth, async (request, response) => {
    const password = request.body?.password;
    if (
      typeof password !== "string" ||
      password.length > 200 ||
      request.body?.confirmation !== "ลบบัญชี"
    ) {
      return response.status(400).json({
        message: "กรุณากรอกรหัสผ่านและพิมพ์ “ลบบัญชี” เพื่อยืนยัน",
      });
    }

    const account = await database.get(
      "SELECT password_salt, password_hash FROM users WHERE id = ?",
      request.user.id
    );
    if (!account) {
      clearSessionCookie(response);
      return response.status(401).json({ message: "กรุณาเข้าสู่ระบบอีกครั้ง" });
    }
    const candidate = await scryptAsync(password, account.password_salt, 64);
    const expected = Buffer.from(account.password_hash, "hex");
    if (
      expected.length !== candidate.length ||
      !timingSafeEqual(expected, candidate)
    ) {
      return response.status(401).json({ message: "รหัสผ่านไม่ถูกต้อง" });
    }

    const directAttachmentPaths = await database.all(
      `SELECT attachments.blob_path
       FROM direct_message_attachments AS attachments
       JOIN direct_messages AS messages ON messages.id = attachments.message_id
       WHERE messages.sender_id = ? OR messages.recipient_id = ?`,
      request.user.id,
      request.user.id
    );
    const deletedGroupAttachmentPaths = await database.all(
      `SELECT attachments.blob_path
       FROM group_message_attachments AS attachments
       JOIN group_messages AS messages ON messages.id = attachments.message_id
       JOIN groups ON groups.id = messages.group_id
       WHERE groups.creator_id = ? AND groups.leader_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM group_members
           WHERE group_members.group_id = groups.id
             AND group_members.user_id <> ?
         )`,
      request.user.id,
      request.user.id,
      request.user.id
    );
    const blobPaths = [
      account.avatar_path,
      ...directAttachmentPaths.map((row) => row.blob_path),
      ...deletedGroupAttachmentPaths.map((row) => row.blob_path),
    ].filter(Boolean);

    await withTransaction(database, async (transaction) => {
      await transaction.run(
        "UPDATE users SET name = name WHERE id = ?",
        request.user.id
      );

      const createdGroups = await transaction.all(
        "SELECT id, leader_id FROM groups WHERE creator_id = ?",
        request.user.id
      );
      for (const group of createdGroups) {
        if (group.leader_id === request.user.id) {
          const nextLeader = await transaction.get(
            `SELECT user_id FROM group_members
             WHERE group_id = ? AND user_id <> ?
             ORDER BY joined_at, user_id
             LIMIT 1`,
            group.id,
            request.user.id
          );
          if (!nextLeader) {
            await transaction.run("DELETE FROM groups WHERE id = ?", group.id);
            continue;
          }

          await transaction.run(
            `UPDATE groups
             SET creator_id = ?, leader_id = ?,
                 deputy_id = CASE WHEN deputy_id = ? THEN NULL ELSE deputy_id END
             WHERE id = ?`,
            nextLeader.user_id,
            nextLeader.user_id,
            nextLeader.user_id,
            group.id
          );
        } else {
          await transaction.run(
            `UPDATE groups
             SET creator_id = leader_id,
                 deputy_id = CASE WHEN deputy_id = ? THEN NULL ELSE deputy_id END
             WHERE id = ?`,
            request.user.id,
            group.id
          );
        }
      }

      await transaction.run(
        `UPDATE groups
         SET leader_id = creator_id,
             deputy_id = CASE
               WHEN deputy_id = ? OR deputy_id = creator_id THEN NULL
               ELSE deputy_id
             END
         WHERE leader_id = ? AND creator_id <> ?`,
        request.user.id,
        request.user.id,
        request.user.id
      );
      await transaction.run(
        "UPDATE groups SET deputy_id = NULL WHERE deputy_id = ?",
        request.user.id
      );
      await transaction.run("DELETE FROM users WHERE id = ?", request.user.id);
    });

    let cleanupFailed = false;
    if (blobPaths.length > 0) {
      if (!blobUploadsConfigured()) {
        cleanupFailed = true;
      } else {
        for (const pathname of new Set(blobPaths)) {
          try {
            await del(pathname);
          } catch (error) {
            console.error("Could not remove account-owned Blob:", error);
            cleanupFailed = true;
          }
        }
      }
    }

    clearSessionCookie(response);
    response.json({
      message: cleanupFailed
        ? "ลบบัญชีแล้ว แต่ลบไฟล์บางส่วนจากพื้นที่จัดเก็บไม่สำเร็จ"
        : "ลบบัญชีและข้อมูลส่วนตัวเรียบร้อยแล้ว",
    });
  });

  app.get("/api/groups", optionalAuth, async (request, response) => {
    const rows = await groupRows(database, request.user?.id);
    const groups = rows.map((row) =>
      groupDto(row, request.user?.id)
    );
    response.json({ groups });
  });

  app.post("/api/groups", auth, async (request, response) => {
    const validation = validateGroup(request.body ?? {});
    if (validation.error) {
      return response.status(400).json({ message: validation.error });
    }

    const group = validation.value;
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    await withTransaction(database, async (transaction) => {
      await transaction.run(
        `INSERT INTO groups (
           id, title, category_id, category_name, subject_id, subject_name,
           topic, date, start_time, end_time, mode, location, max_members,
           description, creator_id, leader_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        group.title,
        group.categoryId,
        group.categoryName,
        group.subjectId,
        group.subjectName,
        group.topic,
        group.date,
        group.startTime,
        group.endTime,
        group.mode,
        group.location,
        group.maxMembers,
        group.description,
        request.user.id,
        request.user.id,
        createdAt
      );
      await transaction.run(
        "INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)",
        id,
        request.user.id,
        createdAt
      );
    });

    const rows = await groupRows(database, request.user.id);
    const row = rows.find(
      (item) => item.id === id
    );
    response.status(201).json({
      group: groupDto(row, request.user.id),
      message: "สร้างกลุ่มเรียบร้อยแล้ว",
    });
  });

  app.get("/api/me/groups", auth, async (request, response) => {
    const rows = await groupRows(database, request.user.id);
    const created = await Promise.all(rows
      .filter((row) => row.creator_id === request.user.id)
      .map((row) => groupManagement(database, row, request.user.id)));
    const joined = await Promise.all(rows
      .filter(
        (row) =>
          row.membership_status === "member" &&
          row.creator_id !== request.user.id
      )
      .map((row) => groupManagement(database, row, request.user.id)));
    const pending = rows
      .filter((row) => row.membership_status === "pending")
      .map((row) => groupDto(row, request.user.id));

    response.json({ created, joined, pending });
  });

  app.post(
    "/api/groups/:groupId/join-requests",
    auth,
    async (request, response) => {
      const group = await database.get(
        "SELECT id, max_members, date, end_time FROM groups WHERE id = ?",
        request.params.groupId
      );
      if (!group) {
        return response.status(404).json({ message: "ไม่พบกลุ่มนี้" });
      }
      if (groupHasEnded(group)) {
        return response.status(410).json({ message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" });
      }

      const now = new Date().toISOString();
      const result = await withTransaction(database, async (transaction) => {
        await transaction.run(
          "UPDATE groups SET max_members = max_members WHERE id = ?",
          group.id
        );

        const isMember = await transaction.get(
          "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
          group.id,
          request.user.id
        );
        if (isMember) {
          return {
            status: 409,
            message: "คุณเป็นสมาชิกกลุ่มนี้แล้ว",
          };
        }

        const memberCount = Number(
          (await transaction.get(
            "SELECT COUNT(*) AS count FROM group_members WHERE group_id = ?",
            group.id
          )).count
        );
        if (memberCount >= group.max_members) {
          return { status: 409, message: "กลุ่มนี้เต็มแล้ว" };
        }

        const existing = await transaction.get(
          "SELECT id, status FROM join_requests WHERE group_id = ? AND user_id = ?",
          group.id,
          request.user.id
        );
        if (existing?.status === "pending") {
          return {
            status: 409,
            message: "คำขอของคุณกำลังรออนุมัติ",
          };
        }

        if (existing) {
          await transaction.run(
            "UPDATE join_requests SET status = 'pending', updated_at = ? WHERE id = ?",
            now,
            existing.id
          );
        } else {
          await transaction.run(
            `INSERT INTO join_requests (id, group_id, user_id, status, created_at, updated_at)
             VALUES (?, ?, ?, 'pending', ?, ?)`,
            randomUUID(),
            group.id,
            request.user.id,
            now,
            now
          );
        }

        return { status: 201, message: "ส่งคำขอเข้าร่วมกลุ่มแล้ว" };
      });

      response.status(result.status).json({ message: result.message });
    }
  );

  app.patch(
    "/api/groups/:groupId/join-requests/:requestId",
    auth,
    async (request, response) => {
      const decision = text(request.body?.decision);
      if (!["approve", "reject"].includes(decision)) {
        return response.status(400).json({ message: "คำสั่งไม่ถูกต้อง" });
      }

      const group = await database.get(
        "SELECT id, leader_id, deputy_id, max_members, date, end_time FROM groups WHERE id = ?",
        request.params.groupId
      );
      if (!group) {
        return response.status(404).json({ message: "ไม่พบกลุ่มนี้" });
      }
      if (groupHasEnded(group)) {
        return response.status(410).json({ message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" });
      }
      if (![group.leader_id, group.deputy_id].includes(request.user.id)) {
        return response.status(403).json({
          message: "เฉพาะหัวหน้าหรือรองหัวหน้ากลุ่มเท่านั้นที่จัดการคำขอได้",
        });
      }

      const joinRequest = await database.get(
        `SELECT id, user_id FROM join_requests
         WHERE id = ? AND group_id = ? AND status = 'pending'`,
        request.params.requestId,
        group.id
      );
      if (!joinRequest) {
        return response.status(404).json({
          message: "ไม่พบคำขอที่รออนุมัตินี้",
        });
      }

      const now = new Date().toISOString();
      await withTransaction(database, async (transaction) => {
        if (decision === "approve") {
          await transaction.run(
            "UPDATE groups SET max_members = max_members WHERE id = ?",
            group.id
          );
          const memberCount = Number(
            (await transaction.get(
              "SELECT COUNT(*) AS count FROM group_members WHERE group_id = ?",
              group.id
            )).count
          );
          if (memberCount >= group.max_members) {
            const error = new Error("กลุ่มนี้เต็มแล้ว ไม่สามารถอนุมัติสมาชิกเพิ่มได้");
            error.status = 409;
            throw error;
          }

          await transaction.run(
            "INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)",
            group.id,
            joinRequest.user_id,
            now
          );
        }

        await transaction.run(
          "UPDATE join_requests SET status = ?, updated_at = ? WHERE id = ?",
          decision === "approve" ? "approved" : "rejected",
          now,
          joinRequest.id
        );
      });

      response.json({
        message:
          decision === "approve"
            ? "อนุมัติคำขอเข้าร่วมแล้ว"
            : "ปฏิเสธคำขอเข้าร่วมแล้ว",
      });
    }
  );

  app.put("/api/groups/:groupId/leader", auth, async (request, response) => {
    const group = await database.get(
      "SELECT id, creator_id, deputy_id, date, end_time FROM groups WHERE id = ?",
      request.params.groupId
    );
    if (!group) {
      return response.status(404).json({ message: "ไม่พบกลุ่มนี้" });
    }
    if (groupHasEnded(group)) {
      return response.status(410).json({ message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" });
    }
    if (group.creator_id !== request.user.id) {
      return response.status(403).json({
        message: "เฉพาะผู้สร้างกลุ่มเท่านั้นที่แต่งตั้งหัวหน้าได้",
      });
    }

    const leaderId = text(request.body?.userId);
    const isMember = await database.get(
      "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
      group.id,
      leaderId
    );
    if (!isMember) {
      return response.status(400).json({
        message: "หัวหน้ากลุ่มต้องเป็นสมาชิกของกลุ่มก่อน",
      });
    }

    await database.run(
      `UPDATE groups
       SET leader_id = ?,
           deputy_id = CASE WHEN deputy_id = ? THEN NULL ELSE deputy_id END
       WHERE id = ?`,
      leaderId,
      leaderId,
      group.id
    );
    response.json({ message: "เปลี่ยนหัวหน้ากลุ่มแล้ว" });
  });

  app.put("/api/groups/:groupId/deputy", auth, async (request, response) => {
    const group = await database.get(
      "SELECT id, leader_id, date, end_time FROM groups WHERE id = ?",
      request.params.groupId
    );
    if (!group) {
      return response.status(404).json({ message: "ไม่พบกลุ่มนี้" });
    }
    if (groupHasEnded(group)) {
      return response.status(410).json({ message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" });
    }
    if (group.leader_id !== request.user.id) {
      return response.status(403).json({
        message: "เฉพาะหัวหน้ากลุ่มเท่านั้นที่แต่งตั้งรองหัวหน้าได้",
      });
    }

    const deputyId = request.body?.userId === null
      ? null
      : text(request.body?.userId);
    if (deputyId === request.user.id) {
      return response.status(400).json({
        message: "หัวหน้ากลุ่มไม่สามารถแต่งตั้งตัวเองเป็นรองได้",
      });
    }
    if (deputyId) {
      const isMember = await database.get(
        "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
        group.id,
        deputyId
      );
      if (!isMember) {
        return response.status(400).json({
          message: "รองหัวหน้าต้องเป็นสมาชิกของกลุ่มก่อน",
        });
      }
    }

    await database.run(
      "UPDATE groups SET deputy_id = ? WHERE id = ?",
      deputyId,
      group.id
    );
    response.json({
      message: deputyId ? "แต่งตั้งรองหัวหน้ากลุ่มแล้ว" : "ถอดรองหัวหน้ากลุ่มแล้ว",
    });
  });

  app.put("/api/groups/:groupId", auth, async (request, response) => {
    const result = await withTransaction(database, async (transaction) => {
      await transaction.run(
        "UPDATE groups SET id = id WHERE id = ?",
        request.params.groupId
      );
      const group = await transaction.get(
        "SELECT creator_id, leader_id, deputy_id, date, end_time FROM groups WHERE id = ?",
        request.params.groupId
      );
      if (!group) return { status: 404, message: "ไม่พบกลุ่มนี้" };
      if (groupHasEnded(group)) {
        return { status: 410, message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" };
      }
      if (![group.creator_id, group.leader_id, group.deputy_id].includes(request.user.id)) {
        return {
          status: 403,
          message: "เฉพาะผู้สร้าง หัวหน้า หรือรองหัวหน้ากลุ่มเท่านั้นที่แก้ไขรายละเอียดได้",
        };
      }

      const validation = validateGroup(request.body ?? {}, {
        allowPastStart:
          group.date === text(request.body?.date) &&
          group.start_time === text(request.body?.startTime),
      });
      if (validation.error) return { status: 400, message: validation.error };
      const updated = validation.value;
      const memberCount = Number(
        (await transaction.get(
          "SELECT COUNT(*) AS count FROM group_members WHERE group_id = ?",
          request.params.groupId
        )).count
      );
      if (updated.maxMembers < memberCount) {
        return {
          status: 409,
          message: `จำนวนสมาชิกสูงสุดต้องไม่น้อยกว่าจำนวนสมาชิกปัจจุบัน (${memberCount} คน)`,
        };
      }

      await transaction.run(
        `UPDATE groups
         SET title = ?, category_id = ?, category_name = ?,
             subject_id = ?, subject_name = ?, topic = ?, date = ?,
             start_time = ?, end_time = ?, mode = ?, location = ?,
             max_members = ?, description = ?
         WHERE id = ?`,
        updated.title,
        updated.categoryId,
        updated.categoryName,
        updated.subjectId,
        updated.subjectName,
        updated.topic,
        updated.date,
        updated.startTime,
        updated.endTime,
        updated.mode,
        updated.location,
        updated.maxMembers,
        updated.description,
        request.params.groupId
      );
      return { status: 200, message: "บันทึกรายละเอียดกลุ่มแล้ว" };
    });
    response.status(result.status).json({ message: result.message });
  });

  app.delete("/api/groups/:groupId", auth, async (request, response) => {
    const result = await withTransaction(database, async (transaction) => {
      await transaction.run(
        "UPDATE groups SET id = id WHERE id = ?",
        request.params.groupId
      );
      const group = await transaction.get(
        "SELECT creator_id FROM groups WHERE id = ?",
        request.params.groupId
      );
      if (!group) return { status: 404, message: "ไม่พบกลุ่มนี้" };
      if (group.creator_id !== request.user.id) {
        return {
          status: 403,
          message: "เฉพาะผู้สร้างกลุ่มเท่านั้นที่ปิดกลุ่มได้",
        };
      }
      const attachments = await transaction.all(
        `SELECT attachments.blob_path
         FROM group_message_attachments AS attachments
         JOIN group_messages AS messages ON messages.id = attachments.message_id
         WHERE messages.group_id = ?`,
        request.params.groupId
      );
      await enqueueBlobPaths(
        transaction,
        attachments.map((attachment) => attachment.blob_path)
      );
      await transaction.run(
        "DELETE FROM groups WHERE id = ?",
        request.params.groupId
      );
      return { status: 200 };
    });
    if (result.status !== 200) {
      return response.status(result.status).json({ message: result.message });
    }

    const cleanup = await processBlobDeletionQueue(database);
    response.json({
      message: cleanup.pending
        ? "ปิดกลุ่มแล้ว กำลังรอลบไฟล์ที่เหลือจากพื้นที่จัดเก็บ"
        : "ปิดกลุ่มและลบข้อมูลทั้งหมดแล้ว",
    });
  });

  app.get("/api/users/search", auth, async (request, response) => {
    const query = text(request.query.q);
    if (query.length < 2 || query.length > 50) {
      return response.status(400).json({
        message: "คำค้นหาต้องมีความยาว 2-50 ตัวอักษร",
      });
    }

    const escapedQuery = query
      .toLocaleLowerCase()
      .replace(/[\\%_]/g, "\\$&");
    const rows = await database.all(
      `SELECT users.id, users.name, users.avatar_path,
              EXISTS (
                SELECT 1 FROM friendships
                WHERE (friendships.user_low_id = ? AND friendships.user_high_id = users.id)
                   OR (friendships.user_high_id = ? AND friendships.user_low_id = users.id)
              ) AS "isFriend",
              outgoing.id AS "outgoingRequestId",
              outgoing.status AS "outgoingStatus",
              incoming.id AS "incomingRequestId",
              incoming.status AS "incomingStatus"
       FROM users
       LEFT JOIN friend_requests AS outgoing
         ON outgoing.requester_id = ? AND outgoing.addressee_id = users.id
       LEFT JOIN friend_requests AS incoming
         ON incoming.requester_id = users.id AND incoming.addressee_id = ?
       WHERE users.id <> ?
         AND LOWER(users.name) LIKE LOWER(?) ESCAPE '\\'
       ORDER BY LOWER(users.name), users.id
       LIMIT 20`,
      request.user.id,
      request.user.id,
      request.user.id,
      request.user.id,
      request.user.id,
      `%${escapedQuery}%`
    );

    response.json({
      users: rows.map((row) => ({
        id: row.id,
        name: row.name,
        avatarUrl: avatarUrl(row.id, row.avatar_path),
        isFriend: Boolean(row.isFriend),
        outgoingRequestId: row.outgoingRequestId ?? null,
        outgoingStatus: row.outgoingStatus ?? null,
        incomingRequestId: row.incomingRequestId ?? null,
        incomingStatus: row.incomingStatus ?? null,
      })),
    });
  });

  app.post("/api/friend-requests", auth, async (request, response) => {
    const addresseeId = text(request.body?.userId);
    if (!addresseeId || addresseeId === request.user.id) {
      return response.status(400).json({ message: "ไม่สามารถส่งคำขอนี้ได้" });
    }

    const addressee = await database.get(
      "SELECT id FROM users WHERE id = ?",
      addresseeId
    );
    if (!addressee) {
      return response.status(404).json({ message: "ไม่พบบัญชีผู้ใช้นี้" });
    }

    const now = new Date().toISOString();
    const [firstUserId, secondUserId] = canonicalUserPair(
      request.user.id,
      addresseeId
    );
    const result = await withTransaction(database, async (transaction) => {
      await transaction.run("UPDATE users SET name = name WHERE id = ?", firstUserId);
      await transaction.run("UPDATE users SET name = name WHERE id = ?", secondUserId);

      const outgoing = await transaction.get(
        `SELECT id, status FROM friend_requests
         WHERE requester_id = ? AND addressee_id = ?`,
        request.user.id,
        addresseeId
      );
      const incoming = await transaction.get(
        `SELECT id, status FROM friend_requests
         WHERE requester_id = ? AND addressee_id = ?`,
        addresseeId,
        request.user.id
      );

      if (outgoing?.status === "accepted" || incoming?.status === "accepted") {
        return { status: 409, message: "คุณเป็นเพื่อนกันอยู่แล้ว" };
      }
      if (outgoing?.status === "pending") {
        return { status: 409, message: "คำขอเป็นเพื่อนกำลังรอการตอบรับ" };
      }

      if (incoming?.status === "pending") {
        await transaction.run(
          "UPDATE friend_requests SET status = 'accepted', updated_at = ? WHERE id = ?",
          now,
          incoming.id
        );
        await transaction.run(
          `INSERT INTO friendships (user_low_id, user_high_id, created_at)
           VALUES (?, ?, ?)
           ON CONFLICT (user_low_id, user_high_id) DO NOTHING`,
          firstUserId,
          secondUserId,
          now
        );
        return { status: 200, message: "ตอบรับคำขอเป็นเพื่อนแล้ว" };
      }

      if (outgoing) {
        await transaction.run(
          "UPDATE friend_requests SET status = 'pending', updated_at = ? WHERE id = ?",
          now,
          outgoing.id
        );
      } else {
        await transaction.run(
          `INSERT INTO friend_requests (
             id, requester_id, addressee_id, status, created_at, updated_at
           ) VALUES (?, ?, ?, 'pending', ?, ?)`,
          randomUUID(),
          request.user.id,
          addresseeId,
          now,
          now
        );
      }
      return { status: 201, message: "ส่งคำขอเป็นเพื่อนแล้ว" };
    });

    response.status(result.status).json({ message: result.message });
  });

  app.patch("/api/friend-requests/:requestId", auth, async (request, response) => {
    const decision = text(request.body?.decision);
    if (!["accept", "reject"].includes(decision)) {
      return response.status(400).json({ message: "คำสั่งไม่ถูกต้อง" });
    }

    const now = new Date().toISOString();
    const result = await withTransaction(database, async (transaction) => {
      const friendRequest = await transaction.get(
        `SELECT id, requester_id, addressee_id, status
         FROM friend_requests WHERE id = ?`,
        request.params.requestId
      );
      if (!friendRequest) {
        return { status: 404, message: "ไม่พบคำขอเป็นเพื่อนนี้" };
      }
      if (friendRequest.addressee_id !== request.user.id) {
        return { status: 403, message: "คุณไม่มีสิทธิ์จัดการคำขอนี้" };
      }
      if (friendRequest.status !== "pending") {
        return { status: 409, message: "คำขอนี้ได้รับการจัดการแล้ว" };
      }

      await transaction.run(
        "UPDATE friend_requests SET updated_at = updated_at WHERE id = ?",
        friendRequest.id
      );
      const currentRequest = await transaction.get(
        "SELECT status FROM friend_requests WHERE id = ?",
        friendRequest.id
      );
      if (currentRequest?.status !== "pending") {
        return { status: 409, message: "คำขอนี้ได้รับการจัดการแล้ว" };
      }

      if (decision === "accept") {
        const [firstUserId, secondUserId] = canonicalUserPair(
          friendRequest.requester_id,
          friendRequest.addressee_id
        );
        await transaction.run(
          `INSERT INTO friendships (user_low_id, user_high_id, created_at)
           VALUES (?, ?, ?)
           ON CONFLICT (user_low_id, user_high_id) DO NOTHING`,
          firstUserId,
          secondUserId,
          now
        );
      }

      await transaction.run(
        "UPDATE friend_requests SET status = ?, updated_at = ? WHERE id = ?",
        decision === "accept" ? "accepted" : "rejected",
        now,
        friendRequest.id
      );
      return {
        status: 200,
        message: decision === "accept" ? "เพิ่มเพื่อนเรียบร้อยแล้ว" : "ปฏิเสธคำขอแล้ว",
      };
    });

    response.status(result.status).json({ message: result.message });
  });

  app.get("/api/me/friends", auth, async (request, response) => {
    const userId = request.user.id;
    const [friends, incoming, outgoing] = await Promise.all([
      database.all(
        `SELECT users.id, users.name, users.avatar_path,
                friendships.created_at AS "createdAt"
         FROM friendships
         JOIN users ON users.id = friendships.user_high_id
         WHERE friendships.user_low_id = ?
         UNION ALL
         SELECT users.id, users.name, users.avatar_path,
                friendships.created_at AS "createdAt"
         FROM friendships
         JOIN users ON users.id = friendships.user_low_id
         WHERE friendships.user_high_id = ?
         ORDER BY name`,
        userId,
        userId
      ),
      database.all(
        `SELECT friend_requests.id, users.id AS "userId", users.name,
                users.avatar_path,
                friend_requests.created_at AS "createdAt"
         FROM friend_requests
         JOIN users ON users.id = friend_requests.requester_id
         WHERE friend_requests.addressee_id = ?
           AND friend_requests.status = 'pending'
         ORDER BY friend_requests.created_at`,
        userId
      ),
      database.all(
        `SELECT friend_requests.id, users.id AS "userId", users.name,
                users.avatar_path,
                friend_requests.created_at AS "createdAt"
         FROM friend_requests
         JOIN users ON users.id = friend_requests.addressee_id
         WHERE friend_requests.requester_id = ?
           AND friend_requests.status = 'pending'
         ORDER BY friend_requests.created_at`,
        userId
      ),
    ]);

    response.json({
      friends: friends.map((friend) => ({
        ...friend,
        avatarUrl: avatarUrl(friend.id, friend.avatar_path),
      })),
      incoming: incoming.map((friendRequest) => ({
        ...friendRequest,
        avatarUrl: avatarUrl(friendRequest.userId, friendRequest.avatar_path),
      })),
      outgoing: outgoing.map((friendRequest) => ({
        ...friendRequest,
        avatarUrl: avatarUrl(friendRequest.userId, friendRequest.avatar_path),
      })),
    });
  });

  app.get("/api/friends/:friendId/messages", auth, async (request, response) => {
    const friendId = text(request.params.friendId);
    if (!(await hasFriendship(database, request.user.id, friendId))) {
      return response.status(403).json({
        message: "คุณต้องเป็นเพื่อนกันก่อนจึงจะเปิดแชตได้",
      });
    }
    const messageCutoff = new Date(Date.now() - messageRetentionMs).toISOString();

    const beforeCreatedAt = text(request.query.beforeCreatedAt);
    const beforeId = text(request.query.beforeId);
    if (
      Boolean(beforeCreatedAt) !== Boolean(beforeId) ||
      (beforeCreatedAt &&
        (Number.isNaN(Date.parse(beforeCreatedAt)) || beforeId.length > 100))
    ) {
      return response.status(400).json({ message: "ตำแหน่งข้อความไม่ถูกต้อง" });
    }

    const cursorClause = beforeCreatedAt
      ? "AND (created_at < ? OR (created_at = ? AND id < ?))"
      : "";
    const parameters = [
      request.user.id,
      friendId,
      friendId,
      request.user.id,
      messageCutoff,
    ];
    if (beforeCreatedAt) {
      parameters.push(beforeCreatedAt, beforeCreatedAt, beforeId);
    }
    const rows = await database.all(
      `SELECT id, sender_id AS "senderId", recipient_id AS "recipientId",
              body, created_at AS "createdAt"
       FROM direct_messages
       WHERE ((sender_id = ? AND recipient_id = ?)
          OR (sender_id = ? AND recipient_id = ?))
         AND created_at >= ?
         ${cursorClause}
       ORDER BY created_at DESC, id DESC
       LIMIT 51`,
      ...parameters
    );
    const hasMore = rows.length > 50;
    const pageRows = rows.slice(0, 50);
    const attachments = await loadMessageAttachments(
      database,
      "direct_message_attachments",
      pageRows.map((row) => row.id),
      new Date(Date.now() - fileRetentionMs).toISOString()
    );
    const attachmentsByMessage = new Map();
    for (const attachment of attachments) {
      const current = attachmentsByMessage.get(attachment.messageId) ?? [];
      current.push({
        id: attachment.id,
        fileName: attachment.fileName,
        contentType: attachment.contentType,
        size: attachment.size,
        createdAt: attachment.createdAt,
        downloadUrl: `/api/attachments/${attachment.id}`,
      });
      attachmentsByMessage.set(attachment.messageId, current);
    }
    const messages = pageRows.reverse().map((row) => ({
        id: row.id,
        senderId: row.senderId,
        body: row.body,
        createdAt: row.createdAt,
        attachments: attachmentsByMessage.get(row.id) ?? [],
      }));
    const oldestMessage = messages[0];

    response.json({
      messages,
      nextBefore: hasMore
        ? {
            createdAt: oldestMessage.createdAt,
            id: oldestMessage.id,
          }
        : null,
    });
  });

  app.post("/api/friends/:friendId/messages", auth, async (request, response) => {
    const friendId = text(request.params.friendId);
    const body = text(request.body?.body);
    if (body.length > 2000) {
      return response.status(400).json({
        message: "ข้อความต้องไม่เกิน 2000 ตัวอักษร",
      });
    }
    if (!friendId || friendId === request.user.id) {
      return response.status(400).json({ message: "ไม่สามารถส่งข้อความนี้ได้" });
    }

    if (!(await hasFriendship(database, request.user.id, friendId))) {
      return response.status(403).json({
        message: "คุณต้องเป็นเพื่อนกันก่อนจึงจะส่งข้อความได้",
      });
    }
    const attachments = await verifyChatAttachments(
      database,
      request.user.id,
      request.body?.attachments
    );
    if (!body && attachments.length === 0) {
      return response.status(400).json({
        message: "พิมพ์ข้อความหรือแนบไฟล์ก่อนส่ง",
      });
    }

    const message = {
      id: randomUUID(),
      senderId: request.user.id,
      recipientId: friendId,
      body,
      createdAt: new Date().toISOString(),
    };
    await withTransaction(database, async (transaction) => {
      await transaction.run(
        `INSERT INTO direct_messages (
           id, sender_id, recipient_id, body, created_at
         ) VALUES (?, ?, ?, ?, ?)`,
        message.id,
        message.senderId,
        message.recipientId,
        message.body,
        message.createdAt
      );
      for (const attachment of attachments) {
        await transaction.run(
          `INSERT INTO direct_message_attachments (
             id, message_id, blob_path, file_name, content_type, file_size, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          attachment.id,
          message.id,
          attachment.pathname,
          attachment.fileName,
          attachment.contentType,
          attachment.size,
          attachment.createdAt
        );
      }
    });
    response.status(201).json({
      message: {
        id: message.id,
        senderId: message.senderId,
        body: message.body,
        createdAt: message.createdAt,
        attachments: attachments.map((attachment) => ({
          id: attachment.id,
          fileName: attachment.fileName,
          contentType: attachment.contentType,
          size: attachment.size,
          createdAt: attachment.createdAt,
          downloadUrl: `/api/attachments/${attachment.id}`,
        })),
      },
    });
  });

  app.get("/api/groups/:groupId/messages", auth, async (request, response) => {
    const groupId = text(request.params.groupId);
    const group = await database.get(
      "SELECT date, end_time FROM groups WHERE id = ?",
      groupId
    );
    if (!group) {
      return response.status(404).json({ message: "ไม่พบกลุ่มนี้" });
    }
    if (groupHasEnded(group)) {
      return response.status(410).json({ message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" });
    }
    const membership = await database.get(
      "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
      groupId,
      request.user.id
    );
    if (!membership) {
      return response.status(403).json({
        message: "เฉพาะสมาชิกกลุ่มเท่านั้นที่เปิดแชตได้",
      });
    }

    const beforeCreatedAt = text(request.query.beforeCreatedAt);
    const beforeId = text(request.query.beforeId);
    if (
      Boolean(beforeCreatedAt) !== Boolean(beforeId) ||
      (beforeCreatedAt &&
        (Number.isNaN(Date.parse(beforeCreatedAt)) || beforeId.length > 100))
    ) {
      return response.status(400).json({ message: "ตำแหน่งข้อความไม่ถูกต้อง" });
    }
    const cursorClause = beforeCreatedAt
      ? "AND (created_at < ? OR (created_at = ? AND id < ?))"
      : "";
    const messageCutoff = new Date(Date.now() - messageRetentionMs).toISOString();
    const parameters = [groupId, messageCutoff];
    if (beforeCreatedAt) {
      parameters.push(beforeCreatedAt, beforeCreatedAt, beforeId);
    }
    const rows = await database.all(
      `SELECT id, sender_id AS "senderId", sender_name AS "senderName",
              body, created_at AS "createdAt"
       FROM group_messages
       WHERE group_id = ? AND created_at >= ? ${cursorClause}
       ORDER BY created_at DESC, id DESC
       LIMIT 51`,
      ...parameters
    );
    const hasMore = rows.length > 50;
    const pageRows = rows.slice(0, 50);
    const attachments = await loadMessageAttachments(
      database,
      "group_message_attachments",
      pageRows.map((row) => row.id),
      new Date(Date.now() - fileRetentionMs).toISOString()
    );
    const attachmentsByMessage = new Map();
    for (const attachment of attachments) {
      const current = attachmentsByMessage.get(attachment.messageId) ?? [];
      current.push({
        id: attachment.id,
        fileName: attachment.fileName,
        contentType: attachment.contentType,
        size: attachment.size,
        createdAt: attachment.createdAt,
        downloadUrl: `/api/attachments/${attachment.id}`,
      });
      attachmentsByMessage.set(attachment.messageId, current);
    }
    const messages = pageRows.reverse().map((row) => ({
      id: row.id,
      senderId: row.senderId,
      senderName: row.senderName,
      body: row.body,
      createdAt: row.createdAt,
      attachments: attachmentsByMessage.get(row.id) ?? [],
    }));
    const oldestMessage = messages[0];
    response.json({
      messages,
      nextBefore: hasMore
        ? { createdAt: oldestMessage.createdAt, id: oldestMessage.id }
        : null,
    });
  });

  app.post("/api/groups/:groupId/messages", auth, async (request, response) => {
    const groupId = text(request.params.groupId);
    const body = text(request.body?.body);
    if (body.length > 2000) {
      return response.status(400).json({
        message: "ข้อความต้องไม่เกิน 2000 ตัวอักษร",
      });
    }
    const group = await database.get(
      "SELECT date, end_time FROM groups WHERE id = ?",
      groupId
    );
    if (!group) {
      return response.status(404).json({ message: "ไม่พบกลุ่มนี้" });
    }
    if (groupHasEnded(group)) {
      return response.status(410).json({ message: "กลุ่มนี้สิ้นสุดเวลาแล้ว" });
    }
    const membership = await database.get(
      "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
      groupId,
      request.user.id
    );
    if (!membership) {
      return response.status(403).json({
        message: "เฉพาะสมาชิกกลุ่มเท่านั้นที่ส่งข้อความได้",
      });
    }
    const attachments = await verifyChatAttachments(
      database,
      request.user.id,
      request.body?.attachments
    );
    if (!body && attachments.length === 0) {
      return response.status(400).json({
        message: "พิมพ์ข้อความหรือแนบไฟล์ก่อนส่ง",
      });
    }

    const message = {
      id: randomUUID(),
      groupId,
      senderId: request.user.id,
      senderName: request.user.name,
      body,
      createdAt: new Date().toISOString(),
    };
    const quotaResult = await withTransaction(database, async (transaction) => {
      await transaction.run("UPDATE groups SET id = id WHERE id = ?", groupId);
      const currentGroup = await transaction.get(
        "SELECT date, end_time FROM groups WHERE id = ?",
        groupId
      );
      if (!currentGroup || groupHasEnded(currentGroup)) {
        const error = new Error("กลุ่มนี้สิ้นสุดเวลาแล้ว");
        error.status = 410;
        throw error;
      }
      const currentMembership = await transaction.get(
        "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
        groupId,
        request.user.id
      );
      if (!currentMembership) {
        const error = new Error("เฉพาะสมาชิกกลุ่มเท่านั้นที่ส่งข้อความได้");
        error.status = 403;
        throw error;
      }

      const incomingAttachmentSize = attachments.reduce(
        (total, attachment) => total + attachment.size,
        0
      );
      const result = await makeRoomForGroupMessage(
        transaction,
        groupId,
        body,
        incomingAttachmentSize
      );

      await transaction.run(
        `INSERT INTO group_messages (
           id, group_id, sender_id, sender_name, body, created_at
         ) VALUES (?, ?, ?, ?, ?, ?)`,
        message.id,
        message.groupId,
        message.senderId,
        message.senderName,
        message.body,
        message.createdAt
      );
      for (const attachment of attachments) {
        await transaction.run(
          `INSERT INTO group_message_attachments (
             id, message_id, blob_path, file_name, content_type, file_size, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          attachment.id,
          message.id,
          attachment.pathname,
          attachment.fileName,
          attachment.contentType,
          attachment.size,
          attachment.createdAt
        );
      }
      return result;
    });
    await processBlobDeletionQueue(database);
    response.status(201).json({
      evictedMessages: quotaResult.evictedMessages,
      message: {
        id: message.id,
        senderId: message.senderId,
        senderName: message.senderName,
        body: message.body,
        createdAt: message.createdAt,
        attachments: attachments.map((attachment) => ({
          id: attachment.id,
          fileName: attachment.fileName,
          contentType: attachment.contentType,
          size: attachment.size,
          createdAt: attachment.createdAt,
          downloadUrl: `/api/attachments/${attachment.id}`,
        })),
      },
    });
  });

  app.get("/api/attachments/:attachmentId", auth, async (request, response) => {
    if (!blobStorageConfigured()) {
      return response.status(503).json({
        message: "ระบบจัดเก็บไฟล์ยังไม่ได้ตั้งค่า",
      });
    }

    const fileCutoff = new Date(Date.now() - fileRetentionMs).toISOString();
    const messageCutoff = new Date(Date.now() - messageRetentionMs).toISOString();
    const directAttachment = await database.get(
      `SELECT attachments.blob_path, messages.sender_id, messages.recipient_id
       FROM direct_message_attachments AS attachments
       JOIN direct_messages AS messages ON messages.id = attachments.message_id
       WHERE attachments.id = ?
         AND (messages.sender_id = ? OR messages.recipient_id = ?)
         AND attachments.created_at >= ? AND messages.created_at >= ?`,
      request.params.attachmentId,
      request.user.id,
      request.user.id,
      fileCutoff,
      messageCutoff
    );
    if (
      directAttachment &&
      await hasFriendship(
        database,
        directAttachment.sender_id,
        directAttachment.recipient_id
      )
    ) {
      return response.redirect(
        302,
        await signedPrivateBlobUrl(directAttachment.blob_path)
      );
    }

    const groupAttachment = await database.get(
      `SELECT attachments.blob_path, groups.date, groups.end_time
       FROM group_message_attachments AS attachments
       JOIN group_messages AS messages ON messages.id = attachments.message_id
       JOIN groups ON groups.id = messages.group_id
       JOIN group_members ON group_members.group_id = messages.group_id
       WHERE attachments.id = ? AND group_members.user_id = ?
         AND attachments.created_at >= ? AND messages.created_at >= ?`,
      request.params.attachmentId,
      request.user.id,
      fileCutoff,
      messageCutoff
    );
    if (!groupAttachment || groupHasEnded(groupAttachment)) {
      return response.status(404).json({ message: "ไม่พบไฟล์หรือไม่มีสิทธิ์ดูไฟล์นี้" });
    }
    response.redirect(302, await signedPrivateBlobUrl(groupAttachment.blob_path));
  });

  app.get("/api/cron/cleanup", async (request, response) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return response.status(503).json({
        message: "ยังไม่ได้ตั้งค่า CRON_SECRET สำหรับล้างข้อมูลอัตโนมัติ",
      });
    }

    const expected = Buffer.from(`Bearer ${secret}`);
    const supplied = Buffer.from(request.get("authorization") || "");
    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    ) {
      return response.status(401).json({ message: "ไม่มีสิทธิ์เรียกงานล้างข้อมูล" });
    }

    response.json(await runRetentionCleanup(database));
  });

  app.use("/api", (_request, response) => {
    response.status(404).json({ message: "ไม่พบ API นี้" });
  });

  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.status) {
      return response.status(error.status).json({ message: error.message });
    }
    console.error("API error:", error);
    return response.status(500).json({
      message: "เกิดข้อผิดพลาดในระบบ กรุณาลองใหม่อีกครั้ง",
    });
  });

  if (serveStatic) {
    app.use(express.static("dist"));
    app.use((request, response, next) => {
      if (request.method !== "GET") return next();
      response.sendFile("index.html", { root: "dist" }, (error) => {
        if (error) next(error);
      });
    });
  }

  return app;
}
