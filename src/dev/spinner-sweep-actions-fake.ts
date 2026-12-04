// 送出中轉圈截圖台專用（只給本機截圖，不參與正式 build）：成員管理動作照原模組，只把剔除換成永遠不結束，
// 讓截圖停在「剔除送出中」；不連 Firestore、不呼叫 Functions。
export * from '@/features/clubs/components/legacy/member-management-actions';

export function kickTeamMember(): Promise<never> {
  return new Promise<never>(() => undefined);
}
