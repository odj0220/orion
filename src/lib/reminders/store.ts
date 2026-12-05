import "server-only";

import { getDb } from "@/lib/db";
import type { Reminder } from "@/types/reminder";

const COLUMNS = `id, title, due_at AS dueAt, created_at AS createdAt,
  delivered_at AS deliveredAt, cancelled_at AS cancelledAt`;

export function createReminder(title: string, dueAt: number): number {
  const result = getDb()
    .prepare("INSERT INTO reminders (title, due_at, created_at) VALUES (?, ?, ?)")
    .run(title.trim(), dueAt, Date.now());
  return Number(result.lastInsertRowid);
}

/** 아직 알리지 않은(취소 안 된) 알림, 시간 순 */
export function listUpcoming(limit = 50): Reminder[] {
  return getDb()
    .prepare(
      `SELECT ${COLUMNS} FROM reminders
       WHERE delivered_at IS NULL AND cancelled_at IS NULL ORDER BY due_at LIMIT ?`,
    )
    .all(limit) as unknown as Reminder[];
}

/** 최근에 알렸거나 취소한 알림 (웹 목록용) */
export function listRecentPast(limit = 20): Reminder[] {
  return getDb()
    .prepare(
      `SELECT ${COLUMNS} FROM reminders
       WHERE delivered_at IS NOT NULL OR cancelled_at IS NOT NULL
       ORDER BY COALESCE(delivered_at, cancelled_at) DESC LIMIT ?`,
    )
    .all(limit) as unknown as Reminder[];
}

/** 시간이 된(지난) 알림 — 폰이 가져가서 말한다 */
export function listDue(now = Date.now()): Reminder[] {
  return getDb()
    .prepare(
      `SELECT ${COLUMNS} FROM reminders
       WHERE delivered_at IS NULL AND cancelled_at IS NULL AND due_at <= ? ORDER BY due_at`,
    )
    .all(now) as unknown as Reminder[];
}

export function markDelivered(id: number): boolean {
  return (
    getDb()
      .prepare("UPDATE reminders SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL")
      .run(Date.now(), id).changes > 0
  );
}

export function cancelReminder(id: number): boolean {
  return (
    getDb()
      .prepare("UPDATE reminders SET cancelled_at = ? WHERE id = ? AND delivered_at IS NULL AND cancelled_at IS NULL")
      .run(Date.now(), id).changes > 0
  );
}
