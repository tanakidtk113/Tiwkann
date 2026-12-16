import { del } from "@vercel/blob";

export const messageRetentionMs = 14 * 24 * 60 * 60 * 1000;
export const fileRetentionMs = 7 * 24 * 60 * 60 * 1000;
export const maximumGroupDataBytes = 100 * 1024 * 1024;

export function thailandDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map(({ type, value }) => [type, value])
  );
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

export function groupHasEnded(group, now = new Date()) {
  const current = thailandDateTime(now);
  return (
    group.date < current.date ||
    (group.date === current.date && group.end_time <= current.time)
  );
}

export async function enqueueBlobPaths(
  database,
  paths,
  createdAt = new Date().toISOString()
) {
  for (const pathname of new Set(paths.filter(Boolean))) {
    await database.run(
      `INSERT INTO blob_deletion_queue (blob_path, created_at)
       VALUES (?, ?)
       ON CONFLICT (blob_path) DO NOTHING`,
      pathname,
      createdAt
    );
  }
}

export async function makeRoomForGroupMessage(
  transaction,
  groupId,
  body,
  incomingAttachmentSize,
  now = new Date()
) {
  const incomingSize =
    Buffer.byteLength(body, "utf8") + incomingAttachmentSize;
  if (incomingSize > maximumGroupDataBytes) {
    const error = new Error("ข้อความและไฟล์แนบกลุ่มมีขนาดรวมเกิน 100 MB");
    error.status = 413;
    throw error;
  }

  const fileCutoff = new Date(now.getTime() - fileRetentionMs).toISOString();
  const messageCutoff = new Date(now.getTime() - messageRetentionMs).toISOString();
  const expiredAttachments = await transaction.all(
    `SELECT attachments.id, attachments.blob_path
     FROM group_message_attachments AS attachments
     JOIN group_messages AS messages ON messages.id = attachments.message_id
     WHERE messages.group_id = ?
       AND (attachments.created_at < ? OR messages.created_at < ?)
     ORDER BY attachments.created_at, attachments.id`,
    groupId,
    fileCutoff,
    messageCutoff
  );
  await enqueueBlobPaths(
    transaction,
    expiredAttachments.map((attachment) => attachment.blob_path),
    now.toISOString()
  );
  for (const attachment of expiredAttachments) {
    await transaction.run(
      "DELETE FROM group_message_attachments WHERE id = ?",
      attachment.id
    );
  }

  const expiredMessages = await transaction.all(
    `SELECT id FROM group_messages
     WHERE group_id = ? AND created_at < ?
     ORDER BY created_at, id`,
    groupId,
    messageCutoff
  );
  for (const message of expiredMessages) {
    await transaction.run("DELETE FROM group_messages WHERE id = ?", message.id);
  }

  const messages = await transaction.all(
    `SELECT messages.id, messages.body,
            COALESCE(SUM(attachments.file_size), 0) AS attachment_size
     FROM group_messages AS messages
     LEFT JOIN group_message_attachments AS attachments
       ON attachments.message_id = messages.id
     WHERE messages.group_id = ?
     GROUP BY messages.id, messages.body, messages.created_at
     ORDER BY messages.created_at, messages.id`,
    groupId
  );
  let remainingSize = messages.reduce(
    (total, message) =>
      total +
      Buffer.byteLength(message.body, "utf8") +
      Number(message.attachment_size),
    0
  );
  let evictedMessages = 0;
  let evictedAttachments = 0;
  for (const message of messages) {
    if (remainingSize + incomingSize <= maximumGroupDataBytes) break;
    const attachments = await transaction.all(
      `SELECT blob_path FROM group_message_attachments
       WHERE message_id = ?`,
      message.id
    );
    await enqueueBlobPaths(
      transaction,
      attachments.map((attachment) => attachment.blob_path),
      now.toISOString()
    );
    await transaction.run("DELETE FROM group_messages WHERE id = ?", message.id);
    remainingSize -=
      Buffer.byteLength(message.body, "utf8") +
      Number(message.attachment_size);
    evictedMessages += 1;
    evictedAttachments += attachments.length;
  }

  if (remainingSize + incomingSize > maximumGroupDataBytes) {
    const error = new Error("ข้อความและไฟล์แนบกลุ่มมีขนาดรวมเกิน 100 MB");
    error.status = 413;
    throw error;
  }
  return { evictedMessages, evictedAttachments };
}

function blobStorageConfigured() {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN ||
      (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)
  );
}

export async function processBlobDeletionQueue(
  database,
  {
    deleteBlob = del,
    isConfigured = blobStorageConfigured(),
    limit = 100,
  } = {}
) {
  const queue = await database.all(
    `SELECT blob_path AS "blobPath"
     FROM blob_deletion_queue
     ORDER BY created_at, blob_path
     LIMIT ?`,
    limit
  );
  if (!isConfigured) {
    const pending = Number(
      (await database.get(
        "SELECT COUNT(*) AS count FROM blob_deletion_queue"
      )).count
    );
    return { deleted: 0, pending };
  }

  let deleted = 0;
  for (const item of queue) {
    try {
      await deleteBlob(item.blobPath);
      await database.run(
        "DELETE FROM blob_deletion_queue WHERE blob_path = ?",
        item.blobPath
      );
      deleted += 1;
    } catch (error) {
      console.error("Could not remove queued Blob:", error);
      await database.run(
        `UPDATE blob_deletion_queue
         SET attempts = attempts + 1, last_attempt_at = ?
         WHERE blob_path = ?`,
        new Date().toISOString(),
        item.blobPath
      );
    }
  }

  const pending = Number(
    (await database.get(
      "SELECT COUNT(*) AS count FROM blob_deletion_queue"
    )).count
  );
  return { deleted, pending };
}

export async function runRetentionCleanup(
  database,
  { deleteBlob, isConfigured, now = new Date() } = {}
) {
  const messageCutoff = new Date(now.getTime() - messageRetentionMs).toISOString();
  const fileCutoff = new Date(now.getTime() - fileRetentionMs).toISOString();
  const localNow = thailandDateTime(now);
  let expiredGroupCount = 0;
  let expiredMessageCount = 0;
  let expiredFileCount = 0;

  await database.transaction(async (transaction) => {
    const expiredGroups = await transaction.all(
      `SELECT id FROM groups
       WHERE date < ? OR (date = ? AND end_time <= ?)`,
      localNow.date,
      localNow.date,
      localNow.time
    );

    for (const expiredGroup of expiredGroups) {
      await transaction.run(
        "UPDATE groups SET id = id WHERE id = ?",
        expiredGroup.id
      );
      const group = await transaction.get(
        "SELECT date, end_time FROM groups WHERE id = ?",
        expiredGroup.id
      );
      if (!group || !groupHasEnded(group, now)) continue;

      const groupMessages = await transaction.get(
        "SELECT COUNT(*) AS count FROM group_messages WHERE group_id = ?",
        expiredGroup.id
      );
      const groupAttachments = await transaction.get(
        `SELECT COUNT(*) AS count
         FROM group_message_attachments AS attachments
         JOIN group_messages AS messages ON messages.id = attachments.message_id
         WHERE messages.group_id = ?`,
        expiredGroup.id
      );
      expiredMessageCount += Number(groupMessages.count);
      expiredFileCount += Number(groupAttachments.count);
      expiredGroupCount += 1;
      const attachments = await transaction.all(
        `SELECT attachments.blob_path
         FROM group_message_attachments AS attachments
         JOIN group_messages AS messages ON messages.id = attachments.message_id
         WHERE messages.group_id = ?`,
        expiredGroup.id
      );
      await enqueueBlobPaths(
        transaction,
        attachments.map((attachment) => attachment.blob_path),
        now.toISOString()
      );
      await transaction.run("DELETE FROM groups WHERE id = ?", expiredGroup.id);
    }

    const oldDirectMessages = await transaction.get(
      "SELECT COUNT(*) AS count FROM direct_messages WHERE created_at < ?",
      messageCutoff
    );
    const oldGroupMessages = await transaction.get(
      "SELECT COUNT(*) AS count FROM group_messages WHERE created_at < ?",
      messageCutoff
    );
    expiredMessageCount +=
      Number(oldDirectMessages.count) + Number(oldGroupMessages.count);

    const expiredDirectAttachments = await transaction.all(
      `SELECT attachments.id, attachments.blob_path
       FROM direct_message_attachments AS attachments
       JOIN direct_messages AS messages ON messages.id = attachments.message_id
       WHERE attachments.created_at < ? OR messages.created_at < ?`,
      fileCutoff,
      messageCutoff
    );
    const expiredGroupAttachments = await transaction.all(
      `SELECT attachments.id, attachments.blob_path
       FROM group_message_attachments AS attachments
       JOIN group_messages AS messages ON messages.id = attachments.message_id
       WHERE attachments.created_at < ? OR messages.created_at < ?`,
      fileCutoff,
      messageCutoff
    );
    expiredFileCount +=
      expiredDirectAttachments.length + expiredGroupAttachments.length;
    await enqueueBlobPaths(
      transaction,
      [
        ...expiredDirectAttachments,
        ...expiredGroupAttachments,
      ].map((attachment) => attachment.blob_path),
      now.toISOString()
    );

    for (const attachment of expiredDirectAttachments) {
      await transaction.run(
        "DELETE FROM direct_message_attachments WHERE id = ?",
        attachment.id
      );
    }
    for (const attachment of expiredGroupAttachments) {
      await transaction.run(
        "DELETE FROM group_message_attachments WHERE id = ?",
        attachment.id
      );
    }
    await transaction.run(
      "DELETE FROM direct_messages WHERE created_at < ?",
      messageCutoff
    );
    await transaction.run(
      "DELETE FROM group_messages WHERE created_at < ?",
      messageCutoff
    );
  });

  const queued = await processBlobDeletionQueue(database, {
    deleteBlob,
    isConfigured,
    limit: 100,
  });
  return {
    expiredGroups: expiredGroupCount,
    expiredMessages: expiredMessageCount,
    expiredFiles: expiredFileCount,
    deletedBlobs: queued.deleted,
    pendingBlobDeletions: queued.pending,
  };
}
