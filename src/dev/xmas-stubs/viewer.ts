// 聖誕裝飾截圖台用：沿用正式 viewer 模組，只把目前檢視者換成假的 super_admin（持有 admin.announcements.entry）。
export * from '../../features/profile/data/viewer';
import type { ViewerView } from '../../features/profile/data/viewer';
const fake = {
  uid: 'U-harness',
  displayName: '站長',
  pictureUrl: null,
  role: 'super_admin',
  roleLevel: 99,
  teamIds: new Set<string>(),
  capabilities: [],
  hasPermission: (code: string) => code === 'admin.announcements.entry',
} as unknown as ViewerView;
export function useViewer(): ViewerView {
  return fake;
}
