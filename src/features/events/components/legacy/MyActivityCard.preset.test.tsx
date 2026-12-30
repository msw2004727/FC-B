import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import type { OperateContext } from '../../data/operate-permissions';
import type { EventDoc } from '../../data/types';

vi.mock('@/data/user-roles', () => ({ useUserRoles: () => ({}), getCachedUserLevel: () => 0 }));

const { MyActivityCard } = await import('./MyActivityCard');

const ctx: OperateContext = { uid: 'host', role: 'user', rolePermissions: [], userGrants: null, capabilities: [], customRoles: [] };
const noop = (): void => undefined;

afterEach(cleanup);

it.each([
  ['有已有人數：顯示總人數', 16, '21/24 人（已約 16）'],
  ['沒有已有人數：照舊', undefined, '5/8 人'],
])('我的活動卡人數：%s', (_name, presetCount, text) => {
  const event = {
    id: 'ev1', _docId: 'ev1', title: '活動', status: 'open', date: '2999/01/01 10:00~12:00', creatorUid: 'host',
    max: 8, current: 5, realCurrent: 5, waitlist: 0, presetCount,
  } as unknown as EventDoc;
  const { getByText } = render(
    <MyActivityCard event={event} nowMs={0} operateCtx={ctx} onEdit={noop} onLifecycle={noop} onDelete={noop} onPin={noop} onUnavailable={noop} onNavigate={noop} />,
  );
  expect(getByText(text)).toBeTruthy();
});
