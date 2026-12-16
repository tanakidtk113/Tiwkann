import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./app.js";
import { createDatabase } from "./db.js";

const groupInput = {
  title: "ติวแคลคูลัส",
  categoryId: "mathematics",
  subjectId: "calculus",
  topic: "ลิมิต",
  date: futureDate(),
  startTime: "14:00",
  endTime: "15:00",
  mode: "ออนไลน์",
  location: "ห้องเรียนทดสอบ",
  maxMembers: 6,
  description: "",
};

function futureDate() {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 2);
  return date.toISOString().slice(0, 10);
}

async function createTestContext(t) {
  const database = createDatabase(":memory:");
  const server = createApp(database).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    database.close();
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function request(path, { method = "GET", cookie, body, authorization } = {}) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (authorization) headers.authorization = authorization;
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    return {
      status: response.status,
      data,
      cookie: response.headers.get("set-cookie")?.split(";")[0],
    };
  }

  async function register(name, email) {
    const result = await request("/api/auth/register", {
      method: "POST",
      body: { name, email, password: "secure-pass-123" },
    });
    assert.equal(result.status, 201);
    assert.ok(result.cookie);
    return { ...result, user: result.data.user };
  }

  return { request, register, database };
}

test("SQLite migration preserves old messages and allows file-only messages", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "tiwkann-migration-"));
  const filename = join(directory, "legacy.sqlite");
  let database;
  t.after(() => {
    database?.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const legacy = new DatabaseSync(filename);
  legacy.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO users VALUES
      ('legacy-sender', 'ผู้ส่ง', 'sender@example.test', 'salt', 'hash', '2025-01-01'),
      ('legacy-recipient', 'ผู้รับ', 'recipient@example.test', 'salt', 'hash', '2025-01-01');
    CREATE TABLE direct_messages (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
      created_at TEXT NOT NULL,
      CHECK (sender_id <> recipient_id)
    );
    INSERT INTO direct_messages VALUES
      ('legacy-message', 'legacy-sender', 'legacy-recipient', 'ข้อความเดิม', '2025-01-01');
  `);
  legacy.close();

  database = createDatabase(filename);
  const oldMessage = await database.get(
    "SELECT body FROM direct_messages WHERE id = ?",
    "legacy-message"
  );
  assert.equal(oldMessage.body, "ข้อความเดิม");

  await database.run(
    `INSERT INTO direct_messages (id, sender_id, recipient_id, body, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    "file-only-message",
    "legacy-sender",
    "legacy-recipient",
    "",
    "2025-01-02"
  );
  const fileOnlyMessage = await database.get(
    "SELECT body FROM direct_messages WHERE id = ?",
    "file-only-message"
  );
  assert.equal(fileOnlyMessage.body, "");
});

test("accounts authenticate and reject duplicate email addresses", async (t) => {
  const { request, register } = await createTestContext(t);
  const account = await register("ผู้สร้าง", "owner@example.test");

  assert.equal(account.data.user.email, "owner@example.test");
  assert.equal("passwordHash" in account.data.user, false);

  const unauthorized = await request("/api/me/groups");
  assert.equal(unauthorized.status, 401);

  const duplicate = await request("/api/auth/register", {
    method: "POST",
    body: {
      name: "อีกคน",
      email: "OWNER@example.test",
      password: "secure-pass-123",
    },
  });
  assert.equal(duplicate.status, 409);

  const badLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "owner@example.test", password: "wrong-pass" },
  });
  assert.equal(badLogin.status, 401);
});

test("users can update their display name and change their password", async (t) => {
  const { request, register } = await createTestContext(t);
  const account = await register("ชื่อเดิม", "profile@example.test");

  const invalidName = await request("/api/me/profile", {
    method: "PATCH",
    cookie: account.cookie,
    body: { name: "ก" },
  });
  assert.equal(invalidName.status, 400);

  const updatedProfile = await request("/api/me/profile", {
    method: "PATCH",
    cookie: account.cookie,
    body: { name: "ชื่อใหม่" },
  });
  assert.equal(updatedProfile.status, 200);
  assert.equal(updatedProfile.data.user.name, "ชื่อใหม่");

  const invalidPassword = await request("/api/me/password", {
    method: "PUT",
    cookie: account.cookie,
    body: {
      currentPassword: "wrong-password",
      newPassword: "new-secure-pass-456",
    },
  });
  assert.equal(invalidPassword.status, 401);

  const changedPassword = await request("/api/me/password", {
    method: "PUT",
    cookie: account.cookie,
    body: {
      currentPassword: "secure-pass-123",
      newPassword: "new-secure-pass-456",
    },
  });
  assert.equal(changedPassword.status, 200);
  assert.equal(
    (await request("/api/auth/me", { cookie: account.cookie })).data.user.name,
    "ชื่อใหม่"
  );

  const oldPasswordLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "profile@example.test", password: "secure-pass-123" },
  });
  assert.equal(oldPasswordLogin.status, 401);

  const newPasswordLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "profile@example.test", password: "new-secure-pass-456" },
  });
  assert.equal(newPasswordLogin.status, 200);
});

test("group requests require approval and roles stay distinct", async (t) => {
  const { request, register } = await createTestContext(t);
  const owner = await register("เจ้าของ", "owner@example.test");
  const member = await register("หัวหน้าคนใหม่", "leader@example.test");
  const applicant = await register("ผู้ขอเข้ากลุ่ม", "applicant@example.test");
  const deputy = await register("รองหัวหน้า", "deputy@example.test");

  const unauthenticatedCreate = await request("/api/groups", {
    method: "POST",
    body: groupInput,
  });

  test("group details are editable by managers and creator can permanently close a group", async (t) => {
    const { request, register, database } = await createTestContext(t);
    const owner = await register("ผู้สร้าง", "group-owner@example.test");
    const deputy = await register("รองหัวหน้า", "group-deputy@example.test");
    const outsider = await register("คนนอก", "group-outsider@example.test");
    const created = await request("/api/groups", {
      method: "POST",
      cookie: owner.cookie,
      body: groupInput,
    });
    const groupId = created.data.group.id;

    const joinRequest = await request(`/api/groups/${groupId}/join-requests`, {
      method: "POST",
      cookie: deputy.cookie,
    });
    assert.equal(joinRequest.status, 201);
    const pendingRequest = (
      await request("/api/me/groups", { cookie: owner.cookie })
    ).data.created[0].requests[0];
    assert.equal(
      (await request(`/api/groups/${groupId}/join-requests/${pendingRequest.id}`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { decision: "approve" },
      })).status,
      200
    );
    assert.equal(
      (await request(`/api/groups/${groupId}/deputy`, {
        method: "PUT",
        cookie: owner.cookie,
        body: { userId: deputy.user.id },
      })).status,
      200
    );

    const updated = await request(`/api/groups/${groupId}`, {
      method: "PUT",
      cookie: deputy.cookie,
      body: { ...groupInput, title: "กลุ่มที่แก้แล้ว", location: "ห้องใหม่" },
    });
    assert.equal(updated.status, 200);
    const memberCannotEdit = await request(`/api/groups/${groupId}`, {
      method: "PUT",
      cookie: outsider.cookie,
      body: groupInput,
    });
    assert.equal(memberCannotEdit.status, 403);

    await database.run(
      `INSERT INTO group_messages (
         id, group_id, sender_id, sender_name, body, created_at
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      "group-message-to-delete",
      groupId,
      owner.user.id,
      owner.user.name,
      "ข้อความ",
      new Date().toISOString()
    );
    const outsiderCannotClose = await request(`/api/groups/${groupId}`, {
      method: "DELETE",
      cookie: outsider.cookie,
    });
    assert.equal(outsiderCannotClose.status, 403);

    const closed = await request(`/api/groups/${groupId}`, {
      method: "DELETE",
      cookie: owner.cookie,
    });
    assert.equal(closed.status, 200);
    assert.equal(
      await database.get("SELECT id FROM groups WHERE id = ?", groupId),
      undefined
    );
    assert.equal(
      await database.get(
        "SELECT id FROM group_messages WHERE id = ?",
        "group-message-to-delete"
      ),
      undefined
    );
  });

  test("chat reads hide messages older than 14 days and attachments older than 7 days", async (t) => {
    const { request, register, database } = await createTestContext(t);
    const first = await register("First", "retention-first@example.test");
    const second = await register("Second", "retention-second@example.test");
    const [userLowId, userHighId] = [first.user.id, second.user.id].sort();
    await database.run(
      `INSERT INTO friendships (user_low_id, user_high_id, created_at)
       VALUES (?, ?, ?)`,
      userLowId,
      userHighId,
      new Date().toISOString()
    );
    const group = await request("/api/groups", {
      method: "POST",
      cookie: first.cookie,
      body: groupInput,
    });
    const now = Date.now();
    const oldMessageDate = new Date(now - 15 * 24 * 60 * 60 * 1000).toISOString();
    const freshMessageDate = new Date(now - 60 * 60 * 1000).toISOString();
    const oldFileDate = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();
    const freshFileDate = new Date(now - 24 * 60 * 60 * 1000).toISOString();

    for (const [id, createdAt] of [
      ["old-direct-message", oldMessageDate],
      ["fresh-direct-message", freshMessageDate],
    ]) {
      await database.run(
        `INSERT INTO direct_messages (
           id, sender_id, recipient_id, body, created_at
         ) VALUES (?, ?, ?, ?, ?)`,
        id,
        first.user.id,
        second.user.id,
        id,
        createdAt
      );
    }
    await database.run(
      `INSERT INTO direct_message_attachments (
         id, message_id, blob_path, file_name, content_type, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      "old-direct-file",
      "fresh-direct-message",
      `uploads/${first.user.id}/chat/old-direct`,
      "old.pdf",
      "application/pdf",
      100,
      oldFileDate
    );
    await database.run(
      `INSERT INTO direct_message_attachments (
         id, message_id, blob_path, file_name, content_type, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      "fresh-direct-file",
      "fresh-direct-message",
      `uploads/${first.user.id}/chat/fresh-direct`,
      "fresh.pdf",
      "application/pdf",
      100,
      freshFileDate
    );

    for (const [id, createdAt] of [
      ["old-group-message", oldMessageDate],
      ["fresh-group-message", freshMessageDate],
    ]) {
      await database.run(
        `INSERT INTO group_messages (
           id, group_id, sender_id, sender_name, body, created_at
         ) VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        group.data.group.id,
        first.user.id,
        first.user.name,
        id,
        createdAt
      );
    }
    await database.run(
      `INSERT INTO group_message_attachments (
         id, message_id, blob_path, file_name, content_type, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      "old-group-file",
      "fresh-group-message",
      `uploads/${first.user.id}/chat/old-group`,
      "old.png",
      "image/png",
      100,
      oldFileDate
    );

    const directMessages = await request(
      `/api/friends/${second.user.id}/messages`,
      { cookie: first.cookie }
    );
    assert.deepEqual(
      directMessages.data.messages.map((message) => message.id),
      ["fresh-direct-message"]
    );
    assert.deepEqual(
      directMessages.data.messages[0].attachments.map((attachment) => attachment.id),
      ["fresh-direct-file"]
    );

    const groupMessages = await request(
      `/api/groups/${group.data.group.id}/messages`,
      { cookie: first.cookie }
    );
    assert.deepEqual(
      groupMessages.data.messages.map((message) => message.id),
      ["fresh-group-message"]
    );
    assert.deepEqual(groupMessages.data.messages[0].attachments, []);
  });
  assert.equal(unauthenticatedCreate.status, 401);

  const created = await request("/api/groups", {
    method: "POST",
    cookie: owner.cookie,
    body: groupInput,
  });
  assert.equal(created.status, 201);
  const groupId = created.data.group.id;
  assert.deepEqual(created.data.group.roles, ["creator", "leader"]);
  const ownerGroups = await request("/api/me/groups", {
    cookie: owner.cookie,
  });
  assert.equal(ownerGroups.data.created[0].members, 1);
  assert.deepEqual(ownerGroups.data.created[0].memberOptions, [
    { id: owner.user.id, name: "เจ้าของ" },
  ]);

  const memberRequests = await Promise.all([
    request(`/api/groups/${groupId}/join-requests`, {
      method: "POST",
      cookie: member.cookie,
    }),
    request(`/api/groups/${groupId}/join-requests`, {
      method: "POST",
      cookie: member.cookie,
    }),
  ]);
  assert.deepEqual(
    memberRequests.map((result) => result.status).sort(),
    [201, 409]
  );

  const memberGroupList = await request("/api/groups", {
    cookie: member.cookie,
  });
  assert.equal(memberGroupList.data.groups[0].membershipStatus, "pending");
  assert.equal(memberGroupList.data.groups[0].members, 1);

  const pendingRequestId = (
    await request("/api/me/groups", { cookie: owner.cookie })
  ).data.created[0].requests[0].id;

  const applicantCannotApproveOwnRequest = await request(
    `/api/groups/${groupId}/join-requests/${pendingRequestId}`,
    {
      method: "PATCH",
      cookie: member.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(applicantCannotApproveOwnRequest.status, 403);

  const approved = await request(
    `/api/groups/${groupId}/join-requests/${pendingRequestId}`,
    {
      method: "PATCH",
      cookie: owner.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(approved.status, 200);
  const memberAfterApproval = await request("/api/groups", {
    cookie: member.cookie,
  });
  assert.equal(memberAfterApproval.data.groups[0].membershipStatus, "member");
  assert.equal(memberAfterApproval.data.groups[0].members, 2);

  const appointedLeader = await request(`/api/groups/${groupId}/leader`, {
    method: "PUT",
    cookie: owner.cookie,
    body: { userId: member.user.id },
  });
  assert.equal(appointedLeader.status, 200);

  const secondRequest = await request(
    `/api/groups/${groupId}/join-requests`,
    { method: "POST", cookie: applicant.cookie }
  );
  assert.equal(secondRequest.status, 201);

  const secondRequestId = (
    await request("/api/me/groups", { cookie: member.cookie })
  ).data.joined[0].requests[0].id;

  const formerLeaderCannotApprove = await request(
    `/api/groups/${groupId}/join-requests/${secondRequestId}`,
    {
      method: "PATCH",
      cookie: owner.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(formerLeaderCannotApprove.status, 403);

  const appointedDeputy = await request(`/api/groups/${groupId}/deputy`, {
    method: "PUT",
    cookie: member.cookie,
    body: { userId: owner.user.id },
  });
  assert.equal(appointedDeputy.status, 200);

  const approvedByDeputy = await request(
    `/api/groups/${groupId}/join-requests/${secondRequestId}`,
    {
      method: "PATCH",
      cookie: owner.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(approvedByDeputy.status, 200);

  const assignedDeputyCannotApprove = await request(
    `/api/groups/${groupId}/deputy`,
    {
      method: "PUT",
      cookie: owner.cookie,
      body: { userId: deputy.user.id },
    }
  );
  assert.equal(assignedDeputyCannotApprove.status, 403);

  const mine = await request("/api/me/groups", { cookie: owner.cookie });
  assert.equal(mine.data.created[0].permissions.canAssignLeader, true);
  assert.equal(mine.data.created[0].permissions.canAssignDeputy, false);
  assert.equal(mine.data.created[0].permissions.canReviewRequests, true);
});

test("ended groups disappear immediately and their chats are blocked", async (t) => {
  const { request, register, database } = await createTestContext(t);
  const owner = await register("ผู้สร้าง", "ended-owner@example.test");
  const applicant = await register("ผู้ขอ", "ended-applicant@example.test");
  const created = await request("/api/groups", {
    method: "POST",
    cookie: owner.cookie,
    body: groupInput,
  });
  const groupId = created.data.group.id;
  await database.run(
    "UPDATE groups SET date = ?, end_time = ? WHERE id = ?",
    "2020-01-01",
    "15:00",
    groupId
  );

  assert.deepEqual((await request("/api/groups")).data.groups, []);
  assert.equal(
    (await request(`/api/groups/${groupId}/messages`, {
      cookie: owner.cookie,
    })).status,
    410
  );
  assert.equal(
    (await request(`/api/groups/${groupId}/join-requests`, {
      method: "POST",
      cookie: applicant.cookie,
    })).status,
    410
  );
});

test("concurrent approvals cannot exceed the group member limit", async (t) => {
  const { request, register } = await createTestContext(t);
  const owner = await register("เจ้าของ", "owner@example.test");
  const firstApplicant = await register("ผู้ขอหนึ่ง", "first@example.test");
  const secondApplicant = await register("ผู้ขอสอง", "second@example.test");

  const created = await request("/api/groups", {
    method: "POST",
    cookie: owner.cookie,
    body: { ...groupInput, maxMembers: 2 },
  });
  const groupId = created.data.group.id;

  await Promise.all([
    request(`/api/groups/${groupId}/join-requests`, {
      method: "POST",
      cookie: firstApplicant.cookie,
    }),
    request(`/api/groups/${groupId}/join-requests`, {
      method: "POST",
      cookie: secondApplicant.cookie,
    }),
  ]);
  const pending = (
    await request("/api/me/groups", { cookie: owner.cookie })
  ).data.created[0].requests;

  const decisions = await Promise.all(
    pending.map((joinRequest) =>
      request(
        `/api/groups/${groupId}/join-requests/${joinRequest.id}`,
        {
          method: "PATCH",
          cookie: owner.cookie,
          body: { decision: "approve" },
        }
      )
    )
  );
  assert.deepEqual(
    decisions.map((decision) => decision.status).sort(),
    [200, 409]
  );

  const groups = await request("/api/groups", { cookie: owner.cookie });
  assert.equal(groups.data.groups[0].members, 2);
});

test("friend requests support search, approval, rejection, and private messages", async (t) => {
  const { request, register, database } = await createTestContext(t);
  const alice = await register("Alice Study", "alice@example.test");
  const bob = await register("Bob Tutor", "bob@example.test");
  const charlie = await register("Charlie", "charlie@example.test");

  assert.equal((await request("/api/users/search?q=bo")).status, 401);
  const search = await request("/api/users/search?q=bo", {
    cookie: alice.cookie,
  });
  assert.equal(search.status, 200);
  assert.equal(search.data.users.length, 1);
  assert.equal(search.data.users[0].name, "Bob Tutor");
  assert.equal("email" in search.data.users[0], false);

  const escapedSearch = await request("/api/users/search?q=%25_%25", {
    cookie: alice.cookie,
  });
  assert.equal(escapedSearch.status, 200);
  assert.deepEqual(escapedSearch.data.users, []);

  const created = await request("/api/friend-requests", {
    method: "POST",
    cookie: alice.cookie,
    body: { userId: bob.user.id },
  });
  assert.equal(created.status, 201);

  const duplicate = await request("/api/friend-requests", {
    method: "POST",
    cookie: alice.cookie,
    body: { userId: bob.user.id },
  });
  assert.equal(duplicate.status, 409);

  const bobRequests = await request("/api/me/friends", { cookie: bob.cookie });
  const requestId = bobRequests.data.incoming[0].id;
  assert.equal(bobRequests.data.incoming[0].name, "Alice Study");
  assert.equal(bobRequests.data.outgoing.length, 0);

  const otherUserCannotReject = await request(
    `/api/friend-requests/${requestId}`,
    {
      method: "PATCH",
      cookie: charlie.cookie,
      body: { decision: "reject" },
    }
  );
  assert.equal(otherUserCannotReject.status, 403);

  const requesterCannotAccept = await request(
    `/api/friend-requests/${requestId}`,
    {
      method: "PATCH",
      cookie: alice.cookie,
      body: { decision: "accept" },
    }
  );
  assert.equal(requesterCannotAccept.status, 403);

  const rejected = await request(`/api/friend-requests/${requestId}`, {
    method: "PATCH",
    cookie: bob.cookie,
    body: { decision: "reject" },
  });
  assert.equal(rejected.status, 200);

  const secondRequest = await request("/api/friend-requests", {
    method: "POST",
    cookie: alice.cookie,
    body: { userId: bob.user.id },
  });
  assert.equal(secondRequest.status, 201);
  const requestToAccept = (
    await request("/api/me/friends", { cookie: bob.cookie })
  ).data.incoming[0];
  const accepted = await request(
    `/api/friend-requests/${requestToAccept.id}`,
    {
      method: "PATCH",
      cookie: bob.cookie,
      body: { decision: "accept" },
    }
  );
  assert.equal(accepted.status, 200);

  const aliceFriends = await request("/api/me/friends", {
    cookie: alice.cookie,
  });
  assert.equal(aliceFriends.data.friends.length, 1);
  assert.equal(aliceFriends.data.friends[0].id, bob.user.id);
  assert.equal(aliceFriends.data.outgoing.length, 0);

  const nowFriends = await request("/api/users/search?q=bob", {
    cookie: alice.cookie,
  });
  assert.equal(nowFriends.data.users[0].isFriend, true);

  const notFriendsChat = await request(
    `/api/friends/${charlie.user.id}/messages`,
    { cookie: alice.cookie }
  );
  assert.equal(notFriendsChat.status, 403);

  const sent = await request(`/api/friends/${bob.user.id}/messages`, {
    method: "POST",
    cookie: alice.cookie,
    body: { body: "สวัสดี" },
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.message.body, "สวัสดี");

  const received = await request(
    `/api/friends/${alice.user.id}/messages`,
    { cookie: bob.cookie }
  );
  assert.equal(received.status, 200);
  assert.equal(received.data.messages[0].senderId, alice.user.id);
  assert.equal(received.data.messages[0].body, "สวัสดี");

  const baseTime = Date.now() - 60_000;
  for (let index = 0; index < 50; index += 1) {
    await database.run(
      `INSERT INTO direct_messages (
         id, sender_id, recipient_id, body, created_at
       ) VALUES (?, ?, ?, ?, ?)`,
      `seed-message-${index}`,
      alice.user.id,
      bob.user.id,
      `ข้อความก่อนหน้า ${index}`,
      new Date(baseTime + index * 1000).toISOString()
    );
  }
  const latestPage = await request(
    `/api/friends/${bob.user.id}/messages`,
    { cookie: alice.cookie }
  );
  assert.equal(latestPage.data.messages.length, 50);
  assert.ok(latestPage.data.nextBefore);

  const olderPage = await request(
    `/api/friends/${bob.user.id}/messages?beforeCreatedAt=${encodeURIComponent(latestPage.data.nextBefore.createdAt)}&beforeId=${encodeURIComponent(latestPage.data.nextBefore.id)}`,
    { cookie: alice.cookie }
  );
  assert.equal(olderPage.data.messages.length, 1);
  assert.equal(olderPage.data.nextBefore, null);

  const invalidMessage = await request(
    `/api/friends/${bob.user.id}/messages`,
    {
      method: "POST",
      cookie: alice.cookie,
      body: { body: "x".repeat(2001) },
    }
  );
  assert.equal(invalidMessage.status, 400);
});

test("group chat requires membership and stores messages for its members", async (t) => {
  const { request, register } = await createTestContext(t);
  const owner = await register("หัวหน้ากลุ่ม", "chat-owner@example.test");
  const member = await register("สมาชิกกลุ่ม", "chat-member@example.test");
  const outsider = await register("คนนอกกลุ่ม", "chat-outsider@example.test");

  const created = await request("/api/groups", {
    method: "POST",
    cookie: owner.cookie,
    body: groupInput,
  });
  const groupId = created.data.group.id;

  const outsiderRead = await request(`/api/groups/${groupId}/messages`, {
    cookie: outsider.cookie,
  });
  assert.equal(outsiderRead.status, 403);

  const outsiderSend = await request(`/api/groups/${groupId}/messages`, {
    method: "POST",
    cookie: outsider.cookie,
    body: { body: "ข้อความจากคนนอก" },
  });
  assert.equal(outsiderSend.status, 403);

  const emptyMessage = await request(`/api/groups/${groupId}/messages`, {
    method: "POST",
    cookie: owner.cookie,
    body: { body: "", attachments: [] },
  });
  assert.equal(emptyMessage.status, 400);

  const requestToJoin = await request(`/api/groups/${groupId}/join-requests`, {
    method: "POST",
    cookie: member.cookie,
  });
  assert.equal(requestToJoin.status, 201);
  const pendingRequest = (
    await request("/api/me/groups", { cookie: owner.cookie })
  ).data.created[0].requests[0];
  const approved = await request(
    `/api/groups/${groupId}/join-requests/${pendingRequest.id}`,
    {
      method: "PATCH",
      cookie: owner.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(approved.status, 200);

  const sent = await request(`/api/groups/${groupId}/messages`, {
    method: "POST",
    cookie: member.cookie,
    body: { body: "เจอกันตอนบ่าย" },
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.message.senderName, "สมาชิกกลุ่ม");

  const history = await request(`/api/groups/${groupId}/messages`, {
    cookie: owner.cookie,
  });
  assert.equal(history.data.messages.length, 1);
  assert.equal(history.data.messages[0].body, "เจอกันตอนบ่าย");
});

test("Blob upload endpoints report missing write-token configuration", async (t) => {
  const { request, register } = await createTestContext(t);
  const account = await register("ผู้ใช้", "blob@example.test");
  const originalToken = process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  try {
    const uploadResult = await request("/api/blob-upload", {
      method: "POST",
      cookie: account.cookie,
      body: {},
    });
    assert.equal(uploadResult.status, 503);

    const cleanupResult = await request("/api/blob-upload/cleanup", {
      method: "POST",
      cookie: account.cookie,
      body: { paths: [] },
    });
    assert.equal(cleanupResult.status, 503);
  } finally {
    if (originalToken === undefined) {
      delete process.env.BLOB_READ_WRITE_TOKEN;
    } else {
      process.env.BLOB_READ_WRITE_TOKEN = originalToken;
    }
  }
});

test("scheduled retention cleanup is protected by CRON_SECRET", async (t) => {
  const { request } = await createTestContext(t);
  const previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-cron-secret";
  try {
    const unauthorized = await request("/api/cron/cleanup");
    assert.equal(unauthorized.status, 401);

    const authorized = await request("/api/cron/cleanup", {
      authorization: "Bearer test-cron-secret",
    });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.data.expiredGroups, 0);
    assert.equal(authorized.data.pendingBlobDeletions, 0);
  } finally {
    if (previousSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = previousSecret;
    }
  }
});

test("sending a request in response to an incoming request accepts it", async (t) => {
  const { request, register } = await createTestContext(t);
  const first = await register("First User", "first@example.test");
  const second = await register("Second User", "second@example.test");

  const incoming = await request("/api/friend-requests", {
    method: "POST",
    cookie: first.cookie,
    body: { userId: second.user.id },
  });
  assert.equal(incoming.status, 201);

  const reciprocal = await request("/api/friend-requests", {
    method: "POST",
    cookie: second.cookie,
    body: { userId: first.user.id },
  });
  assert.equal(reciprocal.status, 200);

  const friends = await request("/api/me/friends", { cookie: first.cookie });
  assert.equal(friends.data.friends.length, 1);
  assert.equal(friends.data.friends[0].id, second.user.id);
});

test("account deletion verifies the password and reassigns or removes owned data", async (t) => {
  const { request, register, database } = await createTestContext(t);
  const account = await register("เจ้าของบัญชี", "account@example.test");
  const successor = await register("ผู้รับช่วง", "successor@example.test");

  async function createGroup(creator, title) {
    const result = await request("/api/groups", {
      method: "POST",
      cookie: creator.cookie,
      body: { ...groupInput, title },
    });
    assert.equal(result.status, 201);
    return result.data.group;
  }

  const ownedGroup = await createGroup(account, "กลุ่มที่โอนให้หัวหน้า");
  const emptyOwnedGroup = await createGroup(account, "กลุ่มที่ไม่มีผู้รับช่วง");
  const otherOwnedGroup = await createGroup(successor, "กลุ่มของผู้รับช่วง");

  await request(`/api/groups/${ownedGroup.id}/join-requests`, {
    method: "POST",
    cookie: successor.cookie,
  });
  let ownerGroups = (
    await request("/api/me/groups", { cookie: account.cookie })
  ).data.created;
  const ownerRequest = ownerGroups
    .find((group) => group.id === ownedGroup.id)
    .requests[0];
  const approvedByOwner = await request(
    `/api/groups/${ownedGroup.id}/join-requests/${ownerRequest.id}`,
    {
      method: "PATCH",
      cookie: account.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(approvedByOwner.status, 200);

  const newLeader = await request(`/api/groups/${ownedGroup.id}/leader`, {
    method: "PUT",
    cookie: account.cookie,
    body: { userId: successor.user.id },
  });
  assert.equal(newLeader.status, 200);
  const deputy = await request(`/api/groups/${ownedGroup.id}/deputy`, {
    method: "PUT",
    cookie: successor.cookie,
    body: { userId: account.user.id },
  });
  assert.equal(deputy.status, 200);

  await request(`/api/groups/${otherOwnedGroup.id}/join-requests`, {
    method: "POST",
    cookie: account.cookie,
  });
  const successorGroups = (
    await request("/api/me/groups", { cookie: successor.cookie })
  ).data.created;
  const accountRequest = successorGroups
    .find((group) => group.id === otherOwnedGroup.id)
    .requests[0];
  const approvedBySuccessor = await request(
    `/api/groups/${otherOwnedGroup.id}/join-requests/${accountRequest.id}`,
    {
      method: "PATCH",
      cookie: successor.cookie,
      body: { decision: "approve" },
    }
  );
  assert.equal(approvedBySuccessor.status, 200);
  const otherGroupLeader = await request(
    `/api/groups/${otherOwnedGroup.id}/leader`,
    {
      method: "PUT",
      cookie: successor.cookie,
      body: { userId: account.user.id },
    }
  );
  assert.equal(otherGroupLeader.status, 200);

  const friendRequest = await request("/api/friend-requests", {
    method: "POST",
    cookie: account.cookie,
    body: { userId: successor.user.id },
  });
  assert.equal(friendRequest.status, 201);
  const incoming = (
    await request("/api/me/friends", { cookie: successor.cookie })
  ).data.incoming[0];
  await request(`/api/friend-requests/${incoming.id}`, {
    method: "PATCH",
    cookie: successor.cookie,
    body: { decision: "accept" },
  });
  await request(`/api/friends/${successor.user.id}/messages`, {
    method: "POST",
    cookie: account.cookie,
    body: { body: "ข้อความที่จะถูกลบ" },
  });

  const missingConfirmation = await request("/api/me/account", {
    method: "DELETE",
    cookie: account.cookie,
    body: { password: "secure-pass-123", confirmation: "" },
  });
  assert.equal(missingConfirmation.status, 400);

  const wrongPassword = await request("/api/me/account", {
    method: "DELETE",
    cookie: account.cookie,
    body: { password: "incorrect-password", confirmation: "ลบบัญชี" },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(
    (await request("/api/auth/me", { cookie: account.cookie })).data.user.id,
    account.user.id
  );

  const deleted = await request("/api/me/account", {
    method: "DELETE",
    cookie: account.cookie,
    body: {
      password: "secure-pass-123",
      confirmation: "ลบบัญชี",
    },
  });
  assert.equal(deleted.status, 200);
  assert.equal(
    await database.get("SELECT id FROM users WHERE id = ?", account.user.id),
    undefined
  );
  assert.equal(
    await database.get("SELECT token_hash FROM sessions WHERE user_id = ?", account.user.id),
    undefined
  );
  const signedOut = await request("/api/auth/me", { cookie: account.cookie });
  assert.equal(signedOut.status, 200);
  assert.equal(signedOut.data.user, null);
  assert.equal(
    Number(
      (
        await database.get(
          `SELECT COUNT(*) AS count FROM direct_messages
           WHERE sender_id = ? OR recipient_id = ?`,
          account.user.id,
          account.user.id
        )
      ).count
    ),
    0
  );

  const groups = (await request("/api/groups")).data.groups;
  const transferredGroup = groups.find((group) => group.id === ownedGroup.id);
  assert.equal(transferredGroup.creatorId, successor.user.id);
  assert.equal(transferredGroup.leaderId, successor.user.id);
  assert.equal(transferredGroup.deputyId, null);
  assert.equal(transferredGroup.members, 1);
  assert.equal(groups.some((group) => group.id === emptyOwnedGroup.id), false);

  const preservedOtherGroup = groups.find(
    (group) => group.id === otherOwnedGroup.id
  );
  assert.equal(preservedOtherGroup.creatorId, successor.user.id);
  assert.equal(preservedOtherGroup.leaderId, successor.user.id);
  assert.equal(preservedOtherGroup.members, 1);
  assert.equal(
    (await request("/api/me/friends", { cookie: successor.cookie })).data.friends
      .length,
    0
  );
});
