export interface Reminder {
  id: number;
  title: string;
  dueAt: number;
  createdAt: number;
  deliveredAt: number | null;
  cancelledAt: number | null;
}
