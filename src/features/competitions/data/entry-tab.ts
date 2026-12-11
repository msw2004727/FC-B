// 報隊管理一進頁停哪個分頁（站長 12-09）：待審 > 已核准 > 已拒絕，有數字的權重最高者勝；
// 三個都 0 維持待審。只在第一次載入決定一次，之後使用者點的或審核造成的數字變動都不再自動跳。

export type EntryTab = 'pending' | 'approved' | 'rejected';

export function defaultEntryTab(counts: { pending: number; approved: number; rejected: number }): EntryTab {
  if (counts.pending > 0) return 'pending';
  if (counts.approved > 0) return 'approved';
  if (counts.rejected > 0) return 'rejected';
  return 'pending';
}
