// 本隊名單頁右上角分享鈕（邀請隊員登錄）＋登錄名單頁未登入時自動導去登入。

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { on } from '@/core/events';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { NOW, memberActor, screenEnv } from '../testing/screen-fixtures';
import JoinRosterPage from './JoinRosterPage';
import RosterPage from './RosterPage';

const shareSpy = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../data/competition-share', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/competition-share')>();
  return { ...actual, shareCompetition: shareSpy };
});

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}

const dict = {
  ...flatten(coreZh as unknown as Record<string, unknown>),
  ...flatten(cpZh as unknown as Record<string, unknown>, 'competitions'),
};

vi.mock('../rep-clubs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../rep-clubs')>();
  return { ...actual, loadMyRosterProfile: () => Promise.resolve({ birthday: null, lineDisplayName: null, displayName: null, role: null, stealth: false }) };
});

vi.mock('@/i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/i18n')>();
  return {
    ...actual,
    useT: () => (key: string, params?: Record<string, unknown>) => {
      let text = dict[key] ?? key;
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
      return text;
    },
  };
});

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

const CID = 'cp_TESTabcdefghij012345';
const EN = 'en_TESTabcdefghij012345';

afterEach(() => {
  cleanup();
  shareSpy.mockClear();
});

function mount(Page: ComponentType, env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
      </CpEnvProvider>
    </LocationProvider>,
  );
}

/** 分享要求 cid 合格，夾具的 id 是 cup，這裡換成合格形狀。 */
function shareableEnv(screen: string): CpInjectedEnv {
  const env = screenEnv(screen);
  return { ...env, bundle: { ...env.bundle!, competition: { ...env.bundle!.competition!, id: CID } } };
}

describe('本隊名單：分享鈕', () => {
  it('右上角有「圖示＋邀請登錄」膠囊鈕，按下帶隊伍與組別、entry', () => {
    const view = mount(RosterPage, shareableEnv('roster'));
    const button = screen.getByRole('button', { name: '分享，邀請隊員登錄名單' });
    expect(view.container.querySelector('.cp3-roster-head')?.contains(button)).toBe(true);
    expect(button.textContent).toBe('邀請登錄');
    expect(button.querySelector('svg')).toBeTruthy();
    fireEvent.click(button);
    expect(shareSpy).toHaveBeenCalledTimes(1);
    const call = shareSpy.mock.calls[0] as unknown as [{ id: string }, { invite: unknown }];
    expect(call[0].id).toBe(CID);
    expect(call[1].invite).toEqual({ enId: 'en_a', teamName: '示範隊A', divisionName: expect.any(String) });
  });

  it('名單已鎖定：不顯示分享鈕（連結進去也登錄不了）', () => {
    mount(RosterPage, screenEnv('roster-locked'));
    expect(screen.queryByRole('button', { name: '分享，邀請隊員登錄名單' })).toBeNull();
  });
});

describe('登錄名單頁：從分享連結進來', () => {
  function listen(): { calls: unknown[]; stop: () => void } {
    const calls: unknown[] = [];
    const stop = on('auth:login-request', (payload) => { calls.push(payload); });
    return { calls, stop };
  }

  it('還沒登入：發一次登入請求（同「我的」頁），只轉圈、不出表單與登入卡；重繪不重發', () => {
    const { calls, stop } = listen();
    const base = screenEnv('roster-member');
    const env = { ...base, preview: undefined, actor: { ...memberActor, uid: null } };
    const view = mount(JoinRosterPage, env);
    expect(calls).toEqual([{ auto: true }]);
    expect(screen.queryByRole('button')).toBeNull();
    expect(view.container.textContent ?? '').not.toContain('登入');
    view.rerender(
      <LocationProvider><CpEnvProvider value={{ ...env, now: NOW + 1 }}><JoinRosterPage /></CpEnvProvider></LocationProvider>,
    );
    expect(calls).toHaveLength(1);
    stop();
  });

  it('登入狀態確認中：不發；確認是未登入才發，且只發一次', () => {
    const { calls, stop } = listen();
    const base = screenEnv('roster-member');
    const pending = { ...base, preview: undefined, actor: { ...memberActor, uid: null, authPending: true } };
    const view = mount(JoinRosterPage, pending);
    expect(calls).toHaveLength(0);
    const settled = { ...pending, actor: { ...pending.actor, authPending: false } };
    view.rerender(<LocationProvider><CpEnvProvider value={settled}><JoinRosterPage /></CpEnvProvider></LocationProvider>);
    expect(calls).toHaveLength(1);
    stop();
  });

  it('未登入轉圈超過 8 秒：出現「登入」鈕，按下發不帶 auto 的登入請求；之前不出現', () => {
    vi.useFakeTimers();
    try {
      const { calls, stop } = listen();
      const base = screenEnv('roster-member');
      mount(JoinRosterPage, { ...base, preview: undefined, actor: { ...memberActor, uid: null } });
      act(() => { vi.advanceTimersByTime(7999); });
      expect(screen.queryByRole('button', { name: '登入' })).toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      fireEvent.click(screen.getByRole('button', { name: '登入' }));
      expect(calls).toEqual([{ auto: true }, {}]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('登入狀態確認中：超過 8 秒也不出登入鈕', () => {
    vi.useFakeTimers();
    try {
      const base = screenEnv('roster-member');
      mount(JoinRosterPage, { ...base, preview: undefined, actor: { ...memberActor, uid: null, authPending: true } });
      act(() => { vi.advanceTimersByTime(9000); });
      expect(screen.queryByRole('button')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('已登入：不發登入請求', () => {
    const { calls, stop } = listen();
    mount(JoinRosterPage, screenEnv('roster-member'));
    expect(calls).toHaveLength(0);
    stop();
  });
});

it('登入後不重整就變會員：登錄名單頁收掉轉圈、換成會員畫面，不留登入鈕', async () => {
  const base = screenEnv('roster-member');
  const env = { ...base, preview: undefined };
  const view = mount(JoinRosterPage, { ...env, actor: { ...memberActor, uid: null } });
  expect(view.container.textContent ?? '').not.toContain('本隊名單');
  view.rerender(<LocationProvider><CpEnvProvider value={env}><JoinRosterPage /></CpEnvProvider></LocationProvider>);
  await waitFor(() => expect(view.container.textContent ?? '').toContain('本隊名單'));
  expect(screen.queryByRole('button', { name: '登入' })).toBeNull();
});
