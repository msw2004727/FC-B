// 本隊名單頁右上角分享鈕（邀請隊員登錄）＋登錄名單頁未登入先登入。

import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { memberActor, screenEnv } from '../testing/screen-fixtures';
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
  it('右上角有「分享」圖示鈕（44px 觸控區），按下帶隊伍與組別、entry', () => {
    const view = mount(RosterPage, shareableEnv('roster'));
    const button = screen.getByRole('button', { name: '分享' });
    expect(view.container.querySelector('.cp3-roster-head')?.contains(button)).toBe(true);
    expect(button.className).toContain('cps-iconbtn');
    expect(button.className).not.toContain('cps-iconbtn--flat');
    fireEvent.click(button);
    expect(shareSpy).toHaveBeenCalledTimes(1);
    const call = shareSpy.mock.calls[0] as unknown as [{ id: string }, { invite: unknown }];
    expect(call[0].id).toBe(CID);
    expect(call[1].invite).toEqual({ enId: 'en_a', teamName: '示範隊A', divisionName: expect.any(String) });
  });

  it('名單已鎖定：不顯示分享鈕（連結進去也登錄不了）', () => {
    mount(RosterPage, screenEnv('roster-locked'));
    expect(screen.queryByRole('button', { name: '分享' })).toBeNull();
  });
});

describe('登錄名單頁：從分享連結進來', () => {
  it('還沒登入：顯示登入鈕，按下呼叫登入，不顯示表單', () => {
    const signIn = vi.fn(async () => undefined);
    const base = screenEnv('roster-member');
    mount(JoinRosterPage, { ...base, preview: undefined, actor: { ...memberActor, uid: null }, signIn });
    expect(screen.getByText('登入後才能登錄名單')).toBeTruthy();
    expect(screen.queryByText('背號')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '登入' }));
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('登入驗證中：只轉圈，不閃登入鈕', () => {
    const base = screenEnv('roster-member');
    mount(JoinRosterPage, { ...base, preview: undefined, actor: { ...memberActor, uid: null, authPending: true } });
    expect(screen.queryByRole('button', { name: '登入' })).toBeNull();
  });
});
