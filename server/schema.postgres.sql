CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_path TEXT,
  created_at TEXT NOT NULL
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_path TEXT;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_expiry_idx
  ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category_id TEXT NOT NULL,
  category_name TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  topic TEXT NOT NULL,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('ออนไลน์', 'ออนไซต์')),
  location TEXT NOT NULL,
  max_members INTEGER NOT NULL CHECK (max_members BETWEEN 2 AND 100),
  description TEXT NOT NULL DEFAULT '',
  creator_id TEXT NOT NULL REFERENCES users(id),
  leader_id TEXT NOT NULL REFERENCES users(id),
  deputy_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS groups_creator_idx
  ON groups(creator_id);
CREATE INDEX IF NOT EXISTS groups_leader_idx
  ON groups(leader_id);
CREATE INDEX IF NOT EXISTS groups_deputy_idx
  ON groups(deputy_id);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS group_members_user_idx
  ON group_members(user_id);

CREATE TABLE IF NOT EXISTS join_requests (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS join_requests_group_status_idx
  ON join_requests(group_id, status);

CREATE TABLE IF NOT EXISTS friend_requests (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);

CREATE INDEX IF NOT EXISTS friend_requests_addressee_status_idx
  ON friend_requests(addressee_id, status);
CREATE INDEX IF NOT EXISTS friend_requests_requester_status_idx
  ON friend_requests(requester_id, status);

CREATE TABLE IF NOT EXISTS friendships (
  user_low_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_low_id, user_high_id),
  CHECK (user_low_id < user_high_id)
);

CREATE TABLE IF NOT EXISTS direct_messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 0 AND 2000),
  created_at TEXT NOT NULL,
  CHECK (sender_id <> recipient_id)
);

ALTER TABLE direct_messages
  DROP CONSTRAINT IF EXISTS direct_messages_body_check;
ALTER TABLE direct_messages
  ADD CONSTRAINT direct_messages_body_check CHECK (length(body) BETWEEN 0 AND 2000);

CREATE INDEX IF NOT EXISTS direct_messages_sender_idx
  ON direct_messages(sender_id, recipient_id, created_at, id);
CREATE INDEX IF NOT EXISTS direct_messages_recipient_idx
  ON direct_messages(recipient_id, sender_id, created_at, id);

CREATE TABLE IF NOT EXISTS direct_message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,
  blob_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 26214400),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS direct_message_attachments_message_idx
  ON direct_message_attachments(message_id);

CREATE TABLE IF NOT EXISTS group_messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  sender_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) <= 2000),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS group_messages_group_created_idx
  ON group_messages(group_id, created_at, id);

CREATE TABLE IF NOT EXISTS group_message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE,
  blob_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size BETWEEN 1 AND 26214400),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS group_message_attachments_message_idx
  ON group_message_attachments(message_id);

CREATE TABLE IF NOT EXISTS blob_deletion_queue (
  blob_path TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT
);
