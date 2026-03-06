import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const db = new Database(join(__dirname, '../data.db'));

// Enable foreign keys
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER UNIQUE NOT NULL,
    username TEXT,
    first_name TEXT,
    centers TEXT DEFAULT '[]',
    paid_until INTEGER,
    lifetime INTEGER DEFAULT 0,
    is_freebie INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER NOT NULL,
    center TEXT NOT NULL,
    slots INTEGER NOT NULL,
    sent_at INTEGER DEFAULT (strftime('%s', 'now'))
  );

  CREATE TABLE IF NOT EXISTS slot_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    center TEXT NOT NULL,
    slots INTEGER NOT NULL,
    days_data TEXT,
    found_at INTEGER DEFAULT (strftime('%s', 'now'))
  );
`);

// Add is_freebie column if it doesn't exist (migration)
try {
  db.exec(`ALTER TABLE users ADD COLUMN is_freebie INTEGER DEFAULT 0`);
} catch (e) {
  // Column already exists
}

// User operations
export const getUser = (telegramId) => {
  const stmt = db.prepare('SELECT * FROM users WHERE telegram_id = ?');
  return stmt.get(telegramId);
};

export const createUser = (telegramId, username, firstName) => {
  const stmt = db.prepare(`
    INSERT INTO users (telegram_id, username, first_name)
    VALUES (?, ?, ?)
  `);
  return stmt.run(telegramId, username, firstName);
};

export const updateUserCenters = (telegramId, centers) => {
  const stmt = db.prepare(`
    UPDATE users 
    SET centers = ?, updated_at = strftime('%s', 'now')
    WHERE telegram_id = ?
  `);
  return stmt.run(JSON.stringify(centers), telegramId);
};

export const updateUserPayment = (telegramId, paidUntil, lifetime = 0, isFreebie = 0) => {
  const stmt = db.prepare(`
    UPDATE users 
    SET paid_until = ?, lifetime = ?, is_freebie = ?, updated_at = strftime('%s', 'now')
    WHERE telegram_id = ?
  `);
  return stmt.run(paidUntil, lifetime, isFreebie, telegramId);
};

export const getActiveUsersForCenter = (centerId) => {
  const now = Math.floor(Date.now() / 1000);
  // Priority order: lifetime users first, then monthly by freshness
  const stmt = db.prepare(`
    SELECT * FROM users 
    WHERE centers LIKE ? 
    AND (paid_until > ? OR lifetime = 1)
    ORDER BY 
      lifetime DESC,
      paid_until DESC,
      created_at ASC
  `);
  const pattern = `%"${centerId}"%`;
  return stmt.all(pattern, now);
};

// Notification operations
export const saveNotification = (telegramId, center, slots) => {
  const stmt = db.prepare(`
    INSERT INTO notifications (telegram_id, center, slots)
    VALUES (?, ?, ?)
  `);
  return stmt.run(telegramId, center, slots);
};

// Slot history operations
export const saveSlotHistory = (center, slots, daysData) => {
  const stmt = db.prepare(`
    INSERT INTO slot_history (center, slots, days_data)
    VALUES (?, ?, ?)
  `);
  return stmt.run(center, slots, JSON.stringify(daysData));
};

// Get latest slot status for a center
export const getLatestSlotStatus = (centerId) => {
  const stmt = db.prepare(`
    SELECT * FROM slot_history 
    WHERE center = ? 
    ORDER BY found_at DESC 
    LIMIT 1
  `);
  return stmt.get(centerId);
};

// Admin operations
export const getTotalUsers = () => {
  const stmt = db.prepare('SELECT COUNT(*) as count FROM users');
  return stmt.get().count;
};

export const getPaidUsers = () => {
  const now = Math.floor(Date.now() / 1000);
  const stmt = db.prepare(`
    SELECT * FROM users 
    WHERE (paid_until > ? OR lifetime = 1)
    ORDER BY created_at DESC
  `);
  return stmt.all(now);
};

export const getRevenueStats = () => {
  const now = Math.floor(Date.now() / 1000);

  // PAYING lifetime users only (exclude freebies)
  const lifetimeStmt = db.prepare('SELECT COUNT(*) as count FROM users WHERE lifetime = 1 AND is_freebie = 0');
  const lifetimeCount = lifetimeStmt.get().count;
  const lifetimeRevenue = lifetimeCount * 5000;

  // PAYING monthly subscriptions only (exclude freebies)
  const monthlyStmt = db.prepare(`
    SELECT COUNT(*) as count FROM users 
    WHERE paid_until > ? AND lifetime = 0 AND is_freebie = 0
  `);
  const monthlyCount = monthlyStmt.get(now).count;
  const monthlyRevenue = monthlyCount * 500;

  // Freebies (secret code users) - don't count in revenue
  const freebieStmt = db.prepare(`
    SELECT COUNT(*) as count FROM users 
    WHERE is_freebie = 1 AND (paid_until > ? OR lifetime = 1)
  `);
  const freebieCount = freebieStmt.get(now).count;

  return {
    lifetime: { count: lifetimeCount, revenue: lifetimeRevenue },
    monthly: { count: monthlyCount, revenue: monthlyRevenue },
    total: { count: lifetimeCount + monthlyCount, revenue: lifetimeRevenue + monthlyRevenue },
    freebies: freebieCount,
  };
};

// Better user stats
export const getUserStats = () => {
  const now = Math.floor(Date.now() / 1000);

  // Active subscribers (paid and not expired)
  const activeStmt = db.prepare(`
    SELECT COUNT(*) as count FROM users 
    WHERE (paid_until > ? OR lifetime = 1)
  `);
  const active = activeStmt.get(now).count;

  // Inactive (had subscription but expired)
  const inactiveStmt = db.prepare(`
    SELECT COUNT(*) as count FROM users 
    WHERE paid_until IS NOT NULL AND paid_until <= ? AND lifetime = 0
  `);
  const inactive = inactiveStmt.get(now).count;

  // Never paid (just started bot, no subscription ever)
  const neverPaidStmt = db.prepare(`
    SELECT COUNT(*) as count FROM users 
    WHERE paid_until IS NULL AND lifetime = 0
  `);
  const neverPaid = neverPaidStmt.get().count;

  // Total registered
  const totalStmt = db.prepare('SELECT COUNT(*) as count FROM users');
  const total = totalStmt.get().count;

  return { active, inactive, neverPaid, total };
};

export const getChecksToday = () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayTimestamp = Math.floor(today.getTime() / 1000);

  const stmt = db.prepare(`
    SELECT COUNT(*) as count FROM slot_history 
    WHERE found_at >= ?
  `);
  return stmt.get(todayTimestamp).count;
};

export const getSlotsToday = () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayTimestamp = Math.floor(today.getTime() / 1000);

  const stmt = db.prepare(`
    SELECT SUM(slots) as total FROM slot_history 
    WHERE found_at >= ? AND slots > 0
  `);
  const result = stmt.get(todayTimestamp);
  return result?.total || 0;
};

export const getAllUsersForBroadcast = () => {
  const now = Math.floor(Date.now() / 1000);
  const stmt = db.prepare(`
    SELECT telegram_id FROM users 
    WHERE (paid_until > ? OR lifetime = 1)
  `);
  return stmt.all(now);
};

// Get users whose subscription expires in X days (for warnings)
export const getUsersExpiringIn = (days) => {
  const now = Math.floor(Date.now() / 1000);
  const targetStart = now + (days * 24 * 60 * 60);
  const targetEnd = targetStart + (24 * 60 * 60); // 1 day window

  const stmt = db.prepare(`
    SELECT * FROM users 
    WHERE lifetime = 0 
    AND paid_until >= ? 
    AND paid_until < ?
  `);
  return stmt.all(targetStart, targetEnd);
};

// Get users whose subscription expired recently (last 24h)
export const getUsersJustExpired = () => {
  const now = Math.floor(Date.now() / 1000);
  const yesterday = now - (24 * 60 * 60);

  const stmt = db.prepare(`
    SELECT * FROM users 
    WHERE lifetime = 0 
    AND paid_until < ? 
    AND paid_until >= ?
  `);
  return stmt.all(now, yesterday);
};

// Get EXPIRED users for a specific center (for teaser)
export const getExpiredUsersForCenter = (centerId) => {
  const now = Math.floor(Date.now() / 1000);
  const stmt = db.prepare(`
    SELECT * FROM users 
    WHERE centers LIKE ? 
    AND lifetime = 0
    AND paid_until IS NOT NULL
    AND paid_until <= ?
  `);
  const pattern = `%"${centerId}"%`;
  return stmt.all(pattern, now);
};

export default db;
