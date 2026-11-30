// 成員晉升／降級確認框預覽 harness（只給本機截圖，不參與正式 build）。正式 TeamRoleConfirmDialog，不連 Firestore、不呼叫 Functions。
// ?busy=1 顯示送出中（轉圈＋處理中）；?dir=demote 降級；?theme=light|dark。畫完設 window.__RC_READY。
import { render } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/features/clubs/legacy/team.css';
import '@/features/clubs/legacy/team-detail-v2.css';
import { TeamRoleConfirmDialog } from '@/features/clubs/components/legacy/TeamRoleConfirmDialog';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const busy = params.get('busy') === '1';
const demote = params.get('dir') === 'demote';

render(
  <TeamRoleConfirmDialog
    memberName="王示範"
    currentRole={demote ? 'coach' : 'member'}
    target={demote ? { key: 'member', level: 0, direction: 'demote' } : { key: 'coach', level: 1, direction: 'promote' }}
    busy={busy}
    onConfirm={() => undefined}
    onCancel={() => undefined}
  />,
  document.getElementById('app')!,
);
(window as unknown as { __RC_READY: boolean }).__RC_READY = true;
