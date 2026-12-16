import test from "node:test";
import assert from "node:assert/strict";
import { createDatabase } from "./db.js";
import {
  makeRoomForGroupMessage,
  maximumGroupDataBytes,
  runRetentionCleanup,
} from "./retention.js";

async function seedGroup(database, id, date, endTime = "15:00") {
  await database.run(
    `INSERT INTO users (
       id, name, email, password_salt, password_hash, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
    `user-${id}`,
    "ผู้สร้าง",
    `${id}@example.test`,
    "salt",
    "hash",
    "2026-01-01T00:00:00.000Z"
  );
  await database.run(
    `INSERT INTO groups (
       id, title, category_id, category_name, subject_id, subject_name,
       topic, date, start_time, end_time, mode, location, max_members,
       description, creator_id, leader_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    "กลุ่มทดสอบ",
    "mathematics",
    "คณิตศาสตร์",
    "calculus",
    "แคลคูลัส",
    "ทดสอบ",
    date,
    "14:00",
    endTime,
    "ออนไลน์",
    "ห้องทดสอบ",
    6,
    "",
    `user-${id}`,
    `user-${id}`,
    "2026-01-01T00:00:00.000Z"
  );
  await database.run(
    "INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)",
    id,
    `user-${id}`,
    "2026-01-01T00:00:00.000Z"
  );
}

test("group quota removes the oldest messages and their attachments until the upload fits", async (t) => {
  const database = createDatabase(":memory:");
  t.after(() => database.close());
  const now = new Date("2026-12-17T03:00:00.000Z");
  await seedGroup(database, "quota", "2026-12-20");

  for (let index = 0; index < 5; index += 1) {
    const messageId = `message-${index}`;
    await database.run(
      `INSERT INTO group_messages (
         id, group_id, sender_id, sender_name, body, created_at
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      messageId,
      "quota",
      "user-quota",
      "ผู้สร้าง",
      "",
      new Date(now.getTime() - (5 - index) * 60 * 60 * 1000).toISOString()
    );
    await database.run(
      `INSERT INTO group_message_attachments (
         id, message_id, blob_path, file_name, content_type, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      `attachment-${index}`,
      messageId,
      `uploads/user-quota/chat/file-${index}`,
      `file-${index}.pdf`,
      "application/pdf",
      25 * 1024 * 1024,
      new Date(now.getTime() - (5 - index) * 60 * 60 * 1000).toISOString()
    );
  }

  const result = await database.transaction((transaction) =>
    makeRoomForGroupMessage(
      transaction,
      "quota",
      "",
      25 * 1024 * 1024,
      now
    )
  );
  const remainingMessages = await database.all(
    "SELECT id FROM group_messages ORDER BY created_at, id"
  );
  const remaining = await database.all(
    `SELECT id FROM group_message_attachments
     ORDER BY created_at, id`
  );
  const queued = await database.all(
    "SELECT blob_path AS path FROM blob_deletion_queue ORDER BY blob_path"
  );

  assert.equal(result.evictedMessages, 2);
  assert.equal(result.evictedAttachments, 2);
  assert.deepEqual(remainingMessages.map((row) => row.id), [
    "message-2",
    "message-3",
    "message-4",
  ]);
  assert.deepEqual(remaining.map((row) => row.id), [
    "attachment-2",
    "attachment-3",
    "attachment-4",
  ]);
  assert.deepEqual(queued.map((row) => row.path), [
    "uploads/user-quota/chat/file-0",
    "uploads/user-quota/chat/file-1",
  ]);
});

test("group quota counts UTF-8 message text toward 100 MB", async (t) => {
  const database = createDatabase(":memory:");
  t.after(() => database.close());
  const now = new Date("2026-12-17T03:00:00.000Z");
  await seedGroup(database, "text-quota", "2026-12-20");
  await database.run(
    `INSERT INTO group_messages (
       id, group_id, sender_id, sender_name, body, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
    "old-text-message",
    "text-quota",
    "user-text-quota",
    "ผู้สร้าง",
    "ก",
    now.toISOString()
  );

  const maximumFileSize = 25 * 1024 * 1024;
  const attachmentSizes = [
    maximumFileSize,
    maximumFileSize,
    maximumFileSize,
    maximumGroupDataBytes - 3 * maximumFileSize - 5,
  ];
  for (const [index, size] of attachmentSizes.entries()) {
    await database.run(
      `INSERT INTO group_message_attachments (
         id, message_id, blob_path, file_name, content_type, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      `text-quota-attachment-${index}`,
      "old-text-message",
      `uploads/user-text-quota/chat/file-${index}`,
      `file-${index}.pdf`,
      "application/pdf",
      size,
      now.toISOString()
    );
  }

  const result = await database.transaction((transaction) =>
    makeRoomForGroupMessage(transaction, "text-quota", "ก", 0, now)
  );

  assert.equal(result.evictedMessages, 1);
  assert.equal(
    Number(
      (await database.get(
        "SELECT COUNT(*) AS count FROM group_messages WHERE group_id = ?",
        "text-quota"
      )).count
    ),
    0
  );
  assert.equal(
    Number(
      (await database.get(
        "SELECT COUNT(*) AS count FROM blob_deletion_queue"
      )).count
    ),
    4
  );
});

test("retention removes expired chats, files, and ended groups", async (t) => {
  const database = createDatabase(":memory:");
  t.after(() => database.close());
  const now = new Date("2026-12-17T03:00:00.000Z");
  await seedGroup(database, "ended", "2026-12-17", "08:00");
  await seedGroup(database, "active", "2026-12-20");
  await database.run(
    `INSERT INTO users (
       id, name, email, password_salt, password_hash, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
    "friend",
    "เพื่อน",
    "friend@example.test",
    "salt",
    "hash",
    now.toISOString()
  );

  for (const [id, groupId, createdAt] of [
    ["ended-message", "ended", "2026-12-01T00:00:00.000Z"],
    ["old-message", "active", "2026-12-01T00:00:00.000Z"],
    ["new-message", "active", "2026-12-17T02:00:00.000Z"],
  ]) {
    await database.run(
      `INSERT INTO group_messages (
         id, group_id, sender_id, sender_name, body, created_at
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      groupId,
      "user-active",
      "ผู้สร้าง",
      "ข้อความ",
      createdAt
    );
  }
  await database.run(
    `INSERT INTO direct_messages (id, sender_id, recipient_id, body, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    "old-direct",
    "user-active",
    "friend",
    "ข้อความเก่า",
    "2026-12-01T00:00:00.000Z"
  );
  await database.run(
    `INSERT INTO direct_messages (id, sender_id, recipient_id, body, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    "new-direct",
    "user-active",
    "friend",
    "ข้อความใหม่",
    "2026-12-17T02:00:00.000Z"
  );

  for (const [id, messageId, path, createdAt] of [
    ["ended-file", "ended-message", "ended/path", "2026-12-01T00:00:00.000Z"],
    ["old-group-file", "old-message", "old-group/path", "2026-12-01T00:00:00.000Z"],
    ["expired-file", "new-message", "expired/path", "2026-12-09T00:00:00.000Z"],
    ["recent-file", "new-message", "recent/path", "2026-12-16T00:00:00.000Z"],
  ]) {
    await database.run(
      `INSERT INTO group_message_attachments (
         id, message_id, blob_path, file_name, content_type, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      messageId,
      path,
      `${id}.png`,
      "image/png",
      1024,
      createdAt
    );
  }
  await database.run(
    `INSERT INTO direct_message_attachments (
       id, message_id, blob_path, file_name, content_type, file_size, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    "direct-file",
    "old-direct",
    "direct/path",
    "direct.pdf",
    "application/pdf",
    1024,
    "2026-12-01T00:00:00.000Z"
  );

  const deletedPaths = [];
  const result = await runRetentionCleanup(database, {
    now,
    isConfigured: true,
    deleteBlob: async (pathname) => deletedPaths.push(pathname),
  });

  assert.equal(result.expiredGroups, 1);
  assert.equal(result.expiredMessages, 3);
  assert.equal(result.deletedBlobs, 4);
  assert.equal(result.pendingBlobDeletions, 0);
  assert.deepEqual(new Set(deletedPaths), new Set([
    "ended/path",
    "old-group/path",
    "expired/path",
    "direct/path",
  ]));
  assert.deepEqual(
    (await database.all("SELECT id FROM groups ORDER BY id")).map((row) => row.id),
    ["active"]
  );
  assert.deepEqual(
    (await database.all("SELECT id FROM group_messages ORDER BY id")).map((row) => row.id),
    ["new-message"]
  );
  assert.deepEqual(
    (await database.all("SELECT id FROM direct_messages ORDER BY id")).map((row) => row.id),
    ["new-direct"]
  );
  assert.deepEqual(
    (await database.all("SELECT id FROM group_message_attachments")).map((row) => row.id),
    ["recent-file"]
  );
});
