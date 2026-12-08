// 截圖台：useViewer 固定給已登入的一般會員（?viewer=admin 時給管理員，拍後台站內信找人）。
import type { ViewerView } from '../../features/profile/data/viewer';
import { ME } from './store';

export * from '../../features/profile/data/viewer';

const admin = new URLSearchParams(location.search).get('viewer') === 'admin';
const VIEWER = {
  uid: ME,
  displayName: '我自己',
  pictureUrl: null,
  role: admin ? 'super_admin' : 'user',
  roleLevel: admin ? 0 : 9,
  teamIds: new Set<string>(),
  capabilities: [],
  hasPermission: () => admin,
} as unknown as ViewerView;

export function useViewer(): ViewerView {
  return VIEWER;
}
export function getSettledViewerRole(): string {
  return VIEWER.role;
}
export function useSettledViewerRole(): string {
  return VIEWER.role;
}
