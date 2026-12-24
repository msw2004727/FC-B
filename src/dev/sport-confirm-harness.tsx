// 俱樂部改運動確認框預覽 harness（只給本機截圖，不參與正式 build）。正式 TeamFormModal＋SportChangeConfirmDialog，不連 Firestore、不呼叫 Functions。
// 開啟後把運動換成 ?to=（預設籃球）再按儲存；?theme=light|dark。
import { render } from 'preact';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-line-height.css';
import '@/features/clubs/legacy/team.css';
import { TeamFormModal } from '@/features/clubs/components/legacy/TeamFormModal';

const params = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', params.get('theme') === 'dark' ? 'dark' : 'light');
const noop = (): void => undefined;

render(
  <TeamFormModal
    open
    mode="edit"
    team={{ id: 't1', _docId: 't1', name: '示範俱樂部', sportTag: params.get('from') ?? 'football', type: 'competitive', region: '台北市', captainUid: 'demo', captain: '示範' }}
    viewer={{ uid: 'demo', displayName: '示範', hasPermission: () => true, role: 'super_admin' }}
    onClose={noop}
    onSaved={noop}
  />,
  document.getElementById('app')!,
);
