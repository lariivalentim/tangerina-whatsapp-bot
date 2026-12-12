import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomInt } from 'node:crypto';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  phone TEXT,
  name TEXT NOT NULL,
  people INTEGER NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'confirmada', -- confirmada | cancelada | compareceu | nao_compareceu
  source TEXT NOT NULL DEFAULT 'whatsapp',   -- whatsapp | manual
  reminder_sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_res_date ON reservations(date, time);
CREATE INDEX IF NOT EXISTS idx_res_phone ON reservations(phone);

CREATE TABLE IF NOT EXISTS sessions (
  phone TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  handoff_until INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  phone TEXT PRIMARY KEY,
  name TEXT,
  last_inbound_at INTEGER
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  direction TEXT NOT NULL, -- in | bot | staff
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_phone ON messages(phone, at);

CREATE TABLE IF NOT EXISTS processed_messages (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
`;

const ACTIVE = `status IN ('confirmada','compareceu')`;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);

  const s = (sql) => db.prepare(sql);
  const st = {
    getSession: s('SELECT * FROM sessions WHERE phone = ?'),
    saveSession: s(`INSERT INTO sessions (phone, state, data, handoff_until, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(phone) DO UPDATE SET state = excluded.state, data = excluded.data,
      handoff_until = excluded.handoff_until, updated_at = excluded.updated_at`),
    touchContact: s(`INSERT INTO contacts (phone, name, last_inbound_at) VALUES (?, ?, ?)
      ON CONFLICT(phone) DO UPDATE SET name = COALESCE(excluded.name, contacts.name), last_inbound_at = excluded.last_inbound_at`),
    getContact: s('SELECT * FROM contacts WHERE phone = ?'),
    logMessage: s('INSERT INTO messages (phone, direction, body, at) VALUES (?, ?, ?, ?)'),
    recentMessages: s('SELECT * FROM (SELECT * FROM messages WHERE phone = ? ORDER BY at DESC, id DESC LIMIT ?) ORDER BY at, id'),
    markProcessed: s('INSERT OR IGNORE INTO processed_messages (id, at) VALUES (?, ?)'),
    pruneProcessed: s('DELETE FROM processed_messages WHERE at < ?'),
    handoffs: s(`SELECT s.phone, s.handoff_until, s.updated_at, c.name, c.last_inbound_at
      FROM sessions s LEFT JOIN contacts c ON c.phone = s.phone
      WHERE s.state = 'handoff' ORDER BY s.updated_at DESC`),
    insertRes: s(`INSERT INTO reservations (code, phone, name, people, date, time, notes, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    codeExists: s('SELECT 1 FROM reservations WHERE code = ?'),
    getRes: s('SELECT * FROM reservations WHERE id = ?'),
    byDate: s('SELECT * FROM reservations WHERE date = ? ORDER BY time, created_at'),
    upcomingByPhone: s(`SELECT * FROM reservations WHERE phone = ? AND status = 'confirmada'
      AND (date || ' ' || time) >= ? ORDER BY date, time`),
    booked: s(`SELECT COALESCE(SUM(people), 0) AS n FROM reservations WHERE date = ? AND time = ? AND ${ACTIVE}`),
    setStatus: s('UPDATE reservations SET status = ?, updated_at = ? WHERE id = ?'),
    dueReminders: s(`SELECT * FROM reservations WHERE status = 'confirmada' AND reminder_sent = 0
      AND phone IS NOT NULL AND phone <> '' AND (date || ' ' || time) > ? AND (date || ' ' || time) <= ?`),
    markReminder: s('UPDATE reservations SET reminder_sent = 1, updated_at = ? WHERE id = ?'),
  };

  const newCode = () => {
    for (;;) {
      let c = 'TG-';
      for (let i = 0; i < 4; i++) c += CODE_CHARS[randomInt(CODE_CHARS.length)];
      if (!st.codeExists.get(c)) return c;
    }
  };

  return {
    raw: db,

    getSession(phone) {
      const r = st.getSession.get(phone);
      if (!r) return { phone, state: 'idle', data: {}, handoffUntil: null };
      return { phone, state: r.state, data: JSON.parse(r.data), handoffUntil: r.handoff_until };
    },
    saveSession(phone, state, data = {}, handoffUntil = null) {
      st.saveSession.run(phone, state, JSON.stringify(data), handoffUntil, Date.now());
    },

    touchContact(phone, name) { st.touchContact.run(phone, name || null, Date.now()); },
    getContact(phone) { return st.getContact.get(phone); },
    logMessage(phone, direction, body) { if (body) st.logMessage.run(phone, direction, String(body), Date.now()); },
    recentMessages(phone, limit = 12) { return st.recentMessages.all(phone, limit); },
    handoffs() { return st.handoffs.all(); },

    /** true se a mensagem é nova (a Meta às vezes reenvia o mesmo webhook). */
    markProcessed(id) {
      st.pruneProcessed.run(Date.now() - 3 * 24 * 3600e3);
      return st.markProcessed.run(id, Date.now()).changes > 0;
    },

    createReservation({ phone = null, name, people, date, time, notes = '', source = 'whatsapp' }) {
      const now = Date.now();
      const { lastInsertRowid } = st.insertRes.run(newCode(), phone, name, people, date, time, notes, source, now, now);
      return st.getRes.get(lastInsertRowid);
    },
    getReservation(id) { return st.getRes.get(id); },
    reservationsOn(date) { return st.byDate.all(date); },
    upcomingByPhone(phone, fromLocal) { return st.upcomingByPhone.all(phone, fromLocal); },
    bookedPeople(date, time) { return Number(st.booked.get(date, time).n); },
    setStatus(id, status) { st.setStatus.run(status, Date.now(), id); },
    dueReminders(fromLocal, toLocal) { return st.dueReminders.all(fromLocal, toLocal); },
    markReminderSent(id) { st.markReminder.run(Date.now(), id); },
  };
}
