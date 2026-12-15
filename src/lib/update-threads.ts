export type UpdateThreadSummary = {
  rootId: string; messageIds: string[]; sourceIds?: string[]; unreadCount: number; updateCount: number; unreadUpdateCount?: number; read: boolean; firstUnreadId?: string;
};
