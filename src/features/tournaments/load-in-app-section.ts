/** 站內賽事區塊的下載。獨立成一檔，測試才能控制下載中、失敗與回空值（守門已排重載時 Vite 回 undefined）。 */
export function loadInAppSection(): Promise<typeof import('@/features/competitions/components/InAppSection') | undefined> {
  return import('@/features/competitions/components/InAppSection');
}
