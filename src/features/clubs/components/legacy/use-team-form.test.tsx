// @vitest-environment jsdom
// 依附件撰寫；未在專案環境執行，不代表 TS／Vitest／瀏覽器驗收已通過。
// 主席降職預覽為本段範圍外；本檔不執行遠端寫入或部署。
import { on } from '@/core/events';
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImageCropperProps } from '@/features/events/components/event-form/ImageCropper';
import {
  getUserDirectory,
  getUserDirectoryScope,
  isUserDirectoryTruncated,
  loadUserDirectory,
  searchUserDirectory,
  verifyUserDirectorySelection,
} from '@/features/events/data/user-directory';
import type {
  DirectoryUser,
  DirectoryVerification,
} from '@/features/events/data/user-directory';
import { toast } from '@/ui/Toast';
import { t } from '@/i18n/i18n';
import { appConfirm } from '@/ui/AppConfirm';
import {
  submitCreateTeam,
  submitEditTeam,
} from '../../data/team-form-actions';
import type { SubmitTeamResult } from '../../data/team-form-actions';
import { loadTeamMembers } from '../../data/teams-repo';
import { useTeamForm } from './use-team-form';
import type { TeamFormApi, TeamFormProps } from './use-team-form';

const cropper = vi.hoisted(() => ({ props: null as ImageCropperProps | null }));

vi.mock('@/features/events/data/user-directory', () => ({
  onUserDirectoryChange: () => () => {},
  getUserDirectoryOwner: () => 'me',
  getUserDirectoryScope: vi.fn(),
  isUserDirectoryTruncated: vi.fn(),
  getUserDirectory: vi.fn(),
  loadUserDirectory: vi.fn(),
  searchUserDirectory: vi.fn(),
  verifyUserDirectorySelection: vi.fn(),
}));
vi.mock('../../data/team-form-actions', () => ({
  submitCreateTeam: vi.fn(),
  submitEditTeam: vi.fn(),
  // T-090d：use-team-form 開表單時產生 requestId，mock 需補上此匯出（測試同步更新）。
  createUserTeamRequestId: vi.fn(() => 'req_test_00000001'),
}));
// T-090 P2-1：自建俱樂部編輯會載入成員名單；mock 避免連 Firestore（測試同步更新）。
vi.mock('../../data/teams-repo', () => ({ loadTeamMembers: vi.fn() }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: vi.fn() }));
vi.mock('@/features/events/components/event-form/ImageCropper', () => ({
  ImageCropper: (props: ImageCropperProps) => {
    cropper.props = props;
    return null;
  },
}));

let api: TeamFormApi;
let renders = 0;
function Harness(props: TeamFormProps) {
  renders += 1;
  api = useTeamForm(props);
  return api.image.cropper;
}

function user(uid: string, name = uid): DirectoryUser {
  return { uid, name, displayName: name, pictureUrl: '', role: 'user' };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function props(overrides: Partial<TeamFormProps> = {}): TeamFormProps {
  return {
    mode: 'create',
    viewer: {
      uid: 'me',
      displayName: '創立者',
      hasPermission: code => code === 'team.create' || code === 'team.assign_coach',
    },
    onClose: vi.fn(),
    onSaved: vi.fn(),
    ...overrides,
  };
}

// 12-07 俱樂部統一（§3.1390／§3.1391 a）：直接寫 teams 只留給 canManageAnyTeam，「既有權限建立」改用 team.manage_all。
const ADMIN_CREATOR = {
  uid: 'me',
  displayName: '創立者',
  hasPermission: (code: string) => code === 'team.create' || code === 'team.assign_coach' || code === 'team.manage_all',
};

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(appConfirm).mockResolvedValue(true);
  renders = 0;
  cropper.props = null;
  vi.mocked(getUserDirectory).mockReturnValue([]);
  vi.mocked(loadUserDirectory).mockResolvedValue(true);
  vi.mocked(searchUserDirectory).mockImplementation((users, query, excluded) =>
    users.filter(item =>
      !excluded.includes(item.uid)
      && [item.name, item.displayName, item.uid]
        .some(value => value.toLowerCase().includes(query.trim().toLowerCase())),
    ).slice(0, 5),
  );
  vi.mocked(verifyUserDirectorySelection).mockImplementation(async uids => ({
    ok: true, users: uids.map(uid => user(uid, `姓名-${uid}`)), missingUids: [], reason: '',
  }));
  vi.mocked(submitCreateTeam).mockResolvedValue({
    ok: true, teamId: 'new-team', roleSyncOk: true,
  });
  vi.mocked(submitEditTeam).mockResolvedValue({
    ok: true, teamId: 'old-team', roleSyncOk: true,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useTeamForm', () => {
  it.each(
    [true, false].flatMap(directoryOk =>
      ['', '   '].flatMap(blank =>
        [true, false].map(withUid => ({ directoryOk, blank, withUid })),
      ),
    ),
  )('空白姓名回退並保留身分界線：%j', async ({ directoryOk, blank, withUid }) => {
    vi.mocked(loadUserDirectory).mockResolvedValue(directoryOk);
    vi.mocked(getUserDirectory).mockReturnValue(directoryOk
      ? [user('leader', '目錄經理'), user('coach', '目錄教練'), user('same', '舊經理')]
      : []);
    render(<Harness {...props({
      mode: 'edit',
      team: {
        id: 'old-team',
        captainUid: 'me',
        leaderNames: [blank],
        leader: '舊經理',
        leaderUids: withUid ? ['leader'] : [],
        coachNames: [blank],
        coaches: ['舊教練'],
        coachUids: withUid ? ['coach'] : [],
      },
    })} />);
    await flush();

    expect(api.values.leaders).toEqual(withUid
      ? [{ uid: 'leader', name: directoryOk ? '目錄經理' : '舊經理' }]
      : []);
    expect(api.values.coaches).toEqual(withUid
      ? [{ uid: 'coach', name: directoryOk ? '目錄教練' : '舊教練' }]
      : []);
    expect(api.values.unresolvedLeaderNames).toEqual(withUid ? [] : ['舊經理']);
    expect(api.values.unresolvedCoachNames).toEqual(withUid ? [] : ['舊教練']);
  });

  it('經理空白陣列優先回退 leaders，仍保留未連結姓名', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([user('same', '舊經理甲')]);
    render(<Harness {...props({
      mode: 'edit',
      team: {
        id: 'old-team',
        captainUid: 'me',
        leaderNames: ['', ' '],
        leaders: ['舊經理甲', '舊經理乙'],
        leader: '單一舊經理',
      },
    })} />);
    await flush();
    expect(api.values.leaders).toEqual([]);
    expect(api.values.unresolvedLeaderNames).toEqual(['舊經理甲', '舊經理乙']);
  });

  it.each([true, false])('回退姓名保留空白位置，目錄成功=%s', async directoryOk => {
    vi.mocked(loadUserDirectory).mockResolvedValue(directoryOk);
    vi.mocked(getUserDirectory).mockReturnValue(directoryOk
      ? [user('first', '第一位'), user('second', '第二位')]
      : []);
    render(<Harness {...props({
      mode: 'edit',
      team: {
        id: 'old-team',
        captainUid: 'me',
        leaderUids: ['first', 'second'],
        leaderNames: [' ', ''],
        leader: '第一位舊名',
        coachUids: ['first', 'second'],
        coachNames: ['', '第二位舊名'],
      },
    })} />);
    await flush();
    expect(api.values.leaders).toEqual([
      { uid: 'first', name: directoryOk ? '第一位' : '第一位舊名' },
      { uid: 'second', name: directoryOk ? '第二位' : '' },
    ]);
    expect(api.values.coaches).toEqual([
      { uid: 'first', name: directoryOk ? '第一位' : '' },
      { uid: 'second', name: directoryOk ? '第二位' : '第二位舊名' },
    ]);
    expect(api.values.unresolvedLeaderNames).toEqual([]);
    expect(api.values.unresolvedCoachNames).toEqual([]);
  });

  it.each(['leaders', 'coaches'] as const)(
    '%s 未連結 tag 可在同一 act 依原 key 連刪，重複舊 key 不誤刪',
    async role => {
      render(<Harness {...props({
        mode: 'edit',
        team: {
          id: 'old-team',
          captainUid: 'me',
          leaderNames: ['甲', '乙', '丙'],
          coachNames: ['甲', '乙', '丙'],
        },
      })} />);
      await flush();
      const original = api[role].tags;
      const first = original[0]!;
      const second = original[1]!;
      const third = original[2]!;
      act(() => {
        api[role].remove(first.key);
        api[role].remove(second.key);
        api[role].remove(first.key);
      });
      expect(api[role].tags).toEqual([third]);
      act(() => api[role].remove(second.key));
      expect(api[role].tags).toEqual([third]);
    },
  );

  it.each(['create', 'edit'] as const)(
    '%s action 回傳失敗：優先採 message，缺少時使用模式文案',
    async mode => {
      const action = vi.mocked(mode === 'create' ? submitCreateTeam : submitEditTeam);
      const options = props({
        mode,
        team: mode === 'edit' ? { id: 'old-team', captainUid: 'me' } : undefined,
      });
      render(<Harness {...options} />);
      await flush();
      for (const message of ['action 指定訊息', undefined]) {
        action.mockResolvedValue({
          ok: false,
          reason: 'write-failed',
          ...(message ? { message } : {}),
        });
        vi.mocked(toast.show).mockClear();
        await act(async () => { await api.submit(); });
        expect(toast.show).toHaveBeenCalledExactlyOnceWith({
          message: message || (mode === 'edit' ? '俱樂部更新失敗，請重試' : '儲存失敗：'),
          tone: 'error',
        });
        expect(api.busy).toBe(false);
      }
      expect(options.onSaved).not.toHaveBeenCalled();
    },
  );

  it.each(['create', 'edit'] as const)(
    '%s action reject／同步例外使用模式文案並解鎖',
    async mode => {
      const action = vi.mocked(mode === 'create' ? submitCreateTeam : submitEditTeam);
      const options = props({
        mode,
        team: mode === 'edit' ? { id: 'old-team', captainUid: 'me' } : undefined,
      });
      render(<Harness {...options} />);
      await flush();
      for (const synchronous of [false, true]) {
        for (const error of [new Error('offline'), '字串錯誤', undefined]) {
          if (synchronous) {
            action.mockImplementationOnce(() => { throw error; });
          } else {
            action.mockRejectedValueOnce(error);
          }
          vi.mocked(toast.show).mockClear();
          await act(async () => { await api.submit(); });
          expect(toast.show).toHaveBeenCalledExactlyOnceWith({
            message: mode === 'edit'
              ? '俱樂部更新失敗，請重試'
              : `儲存失敗：${error instanceof Error ? error.message : error ?? ''}`,
            tone: 'error',
          });
          expect(api.busy).toBe(false);
        }
      }
      expect(options.onSaved).not.toHaveBeenCalled();
    },
  );

  it.each(['edit', 'create'] as const)(
    '%s 主席欄不能經 setValue 更換，送出不跳確認',
    async mode => {
      render(<Harness {...props({
        mode,
        viewer: { uid: 'me', displayName: '本人', hasPermission: () => true },
        team: mode === 'edit' ? { id: 'old-team', captainUid: 'me' } : undefined,
      })} />);
      await flush();
      const original = api.values.captain;
      act(() => api.setValue('captain', { uid: 'next', name: '新主席' }));
      act(() => api.setValue('unresolvedCaptainName', '新姓名'));
      expect(api.values.captain).toEqual(original);
      await act(async () => { await api.submit(); });
      expect(appConfirm).not.toHaveBeenCalled();
      expect(mode === 'create' ? submitCreateTeam : submitEditTeam).toHaveBeenCalledTimes(1);
    },
  );

  it('編輯存檔成功且運動有改才請全站重讀檢視者；沒改、失敗都不發', async () => {
    const refresh = vi.fn();
    const off = on('viewer:refresh', refresh);
    try {
      render(<Harness {...props({ mode: 'edit', team: { id: 'old-team', captainUid: 'me', sportTag: 'football' } })} />);
      await flush();
      await act(async () => { await api.submit(); });
      expect(submitEditTeam).toHaveBeenCalledTimes(1);
      expect(refresh).not.toHaveBeenCalled();
      act(() => api.setValue('sportTag', 'basketball'));
      vi.mocked(submitEditTeam).mockResolvedValueOnce({ ok: false, message: '失敗' } as never);
      await act(async () => { await api.submit(); });
      expect(refresh).not.toHaveBeenCalled();
      await act(async () => { await api.submit(); });
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });

  it('新增初始值、文案、運動 key 與單次目錄載入', async () => {
    render(<Harness {...props()} />);
    await flush();
    expect(api.values).toMatchObject({
      type: 'competitive',
      nationality: '台灣',
      eduAccepting: true,
      captain: { uid: 'me', name: '創立者' },
    });
    expect(api.title).toBe('新增俱樂部');
    expect(api.submitLabel).toBe('建立俱樂部');
    expect(api.busyLabel).toBe('建立中...');
    expect(api.captain.displayText).toBe('俱樂部主席（創立者）：創立者');
    expect(api.captain.lockedText).toBe('（創立者自動成為俱樂部主席）');
    expect(api.sportOptions).toHaveLength(22);
    expect(api.sportOptions[0]).toEqual({ key: '', label: '未指定' });
    expect(api.sportOptions[1]).toEqual({ key: 'football', label: '⚽ 足球' });
    expect(loadUserDirectory).toHaveBeenCalledTimes(1);

    act(() => {
      api.setValue('name', '測試俱樂部');
      api.setValue('type', 'education');
      api.setValue('sportTag', 'football');
      api.setValue('captain', { uid: 'other', name: '其他人' });
    });
    expect(api.values.name).toBe('測試俱樂部');
    expect(api.values.sportTag).toBe('football');
    expect(api.showEduSettings).toBe(true);
    expect(api.categoryHint).toBe('教學標籤會啟用課程、學員與待審核功能。');
    expect(api.values.captain?.uid).toBe('me');
  });

  // T-090 P2-1：修正前 categoryOptions 一律是完整四類，一般用戶建立與自建俱樂部編輯仍可選「教學」。
  it('一般用戶建立與自建俱樂部編輯不提供教學分類；既有權限建立仍提供', async () => {
    const keys = () => api.categoryOptions.map(option => option.key);
    render(<Harness {...props({ viewer: ADMIN_CREATOR })} />);
    await flush();
    expect(keys()).toEqual(['none', 'competitive', 'education', 'leisure']);
    cleanup();

    render(<Harness {...props({
      viewer: {
        uid: 'me',
        displayName: '一般用戶',
        hasPermission: () => false,
        role: 'user',
        capabilities: ['user.activity.team_create'],
      },
    })} />);
    await flush();
    expect(keys()).toEqual(['none', 'competitive', 'leisure']);
    cleanup();

    render(<Harness {...props({
      mode: 'edit',
      team: { id: 'own-team', captainUid: 'me', createdVia: 'user_capability' },
    })} />);
    await flush();
    expect(keys()).toEqual(['none', 'competitive', 'leisure']);
  });

  // 12-07 俱樂部統一（F3、站長 D1）：管理員編輯自建俱樂部可選教學；課程設定只給管理員（建立時照舊）。
  it('管理員編輯自建俱樂部可選教學且顯示課程設定；非管理員編輯不顯示課程設定', async () => {
    const keys = () => api.categoryOptions.map(option => option.key);
    render(<Harness {...props({
      mode: 'edit',
      viewer: {
        uid: 'admin', displayName: '管理員', role: 'admin',
        hasPermission: code => code === 'team.manage_all',
      },
      team: { id: 'own-team', captainUid: 'me', createdVia: 'user_capability', type: 'education' },
    })} />);
    await flush();
    expect(keys()).toEqual(['none', 'competitive', 'education', 'leisure']);
    expect(api.showEduSettings).toBe(true);
    cleanup();

    render(<Harness {...props({
      mode: 'edit',
      team: { id: 'club', captainUid: 'me', type: 'education' },
    })} />);
    await flush();
    expect(keys()).toEqual(['none', 'competitive', 'education', 'leisure']);
    expect(api.showEduSettings).toBe(false);
  });

  // Opus 審查 F-3：自建俱樂部已是教學（管理員設的）時，非管理員編輯仍看得到教學選項。
  it('非管理員編輯已是教學的自建俱樂部：教學選項保留', async () => {
    render(<Harness {...props({
      mode: 'edit',
      team: { id: 'own-team', captainUid: 'me', createdVia: 'user_capability', type: 'education' },
    })} />);
    await flush();
    expect(api.categoryOptions.map(option => option.key)).toEqual(['none', 'competitive', 'education', 'leisure']);
    expect(api.values.type).toBe('education');
  });

  // 12-07 俱樂部統一（§3.1391 a）：修正前持有 team.create 但沒有 team.manage_all 走直接寫 teams，可選教學、可指派教練（應失敗）。
  it('持有 team.create 但沒有 team.manage_all：照一般用戶建立（無教學、不能指派教練與經理）', async () => {
    render(<Harness {...props()} />);
    await flush();
    expect(api.categoryOptions.map(option => option.key)).toEqual(['none', 'competitive', 'leisure']);
    expect(api.coaches.allowed).toBe(false);
    expect(api.leaders.allowed).toBe(false);
    expect(api.values.leaders).toEqual([{ uid: 'me', name: '創立者' }]);
  });

  // b2c 審查 P3-4：修正前檢查在等選人結果之前，經理、教練兩個搜尋框連點，兩位都會加入（應失敗）。
  // 同一個搜尋框連點時，選人器本身只採用最後一次（sequence），所以用兩個框。
  it('非管理員編輯：經理與教練連點兩位新幹部，選人結果回來後只加入第一位並提示', async () => {
    const team = { id: 'club', captainUid: 'me', leaderUids: ['old-leader'], coachUids: [] };
    vi.mocked(loadTeamMembers).mockResolvedValue(['me', 'old-leader', 'new-1', 'new-2'].map(uid => ({ uid })) as never);
    render(<Harness {...props({ mode: 'edit', viewer: { uid: 'me', displayName: '主席', hasPermission: code => code === 'team.assign_coach' }, team })} />);
    await flush();
    const first = deferred<Awaited<ReturnType<typeof verifyUserDirectorySelection>>>();
    const second = deferred<Awaited<ReturnType<typeof verifyUserDirectorySelection>>>();
    vi.mocked(verifyUserDirectorySelection)
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    vi.mocked(toast.show).mockClear();
    let adds!: Promise<unknown>;
    act(() => {
      adds = Promise.all([api.leaders.add('new-1'), api.coaches.add('new-2')]);
    });
    await act(async () => {
      first.resolve({ ok: true, users: [user('new-1', '甲')], missingUids: [], reason: '' });
      second.resolve({ ok: true, users: [user('new-2', '乙')], missingUids: [], reason: '' });
      await adds;
    });
    expect(api.values.leaders.map(member => member.uid)).toEqual(['old-leader', 'new-1']);
    expect(api.values.coaches).toEqual([]);
    expect(toast.show).toHaveBeenCalledExactlyOnceWith({ message: t('clubs.staffOneAtATime'), tone: 'error' });
  });

  // Opus 審查 F-1、顧問 §3.1393：非管理員編輯一次只能新增一位經理或教練（第 3 批 Rules isUserCreatedStaffChangeSafe）。
  it('非管理員編輯：新增第二位幹部被擋並提示；原有幹部與本人不算新增；管理員不限', async () => {
    const team = { id: 'club', captainUid: 'me', leaderUids: ['old-leader'], coachUids: ['old-coach'] };
    vi.mocked(loadTeamMembers).mockResolvedValue(
      ['me', 'old-leader', 'old-coach', 'new-1', 'new-2'].map(uid => ({ uid })) as never,
    );
    render(<Harness {...props({ mode: 'edit', viewer: { uid: 'me', displayName: '主席', hasPermission: code => code === 'team.assign_coach' }, team })} />);
    await flush();
    expect(api.staffOneAtATime).toBe(true);
    await act(async () => {
      await api.leaders.add('new-1');
    });
    vi.mocked(toast.show).mockClear();
    await act(async () => {
      await api.coaches.add('new-2');
    });
    expect(api.values.coaches.map(member => member.uid)).not.toContain('new-2');
    expect(toast.show).toHaveBeenCalledExactlyOnceWith({ message: t('clubs.staffOneAtATime'), tone: 'error' });
    // 同一位改放教練、原有幹部移回、本人都不算第二位。
    // b2c 審查 P3-1：removeStaff 只認 uid:／legacy: 開頭的 key；原本寫 remove('old-leader') 沒有作用（假陽性）。
    vi.mocked(toast.show).mockClear();
    await act(async () => {
      api.leaders.remove('uid:old-leader');
    });
    expect(api.values.leaders.map(member => member.uid)).not.toContain('old-leader');
    await act(async () => {
      await api.coaches.add('new-1');
      await api.leaders.add('old-leader');
      await api.coaches.add('me');
    });
    expect(api.values.coaches.map(member => member.uid)).toEqual(['old-coach', 'new-1', 'me']);
    expect(api.values.leaders.map(member => member.uid)).toEqual(['new-1', 'old-leader']);
    expect(toast.show).not.toHaveBeenCalledWith({ message: t('clubs.staffOneAtATime'), tone: 'error' });
    cleanup();

    render(<Harness {...props({ mode: 'edit', viewer: { ...ADMIN_CREATOR, role: 'admin' }, team })} />);
    await flush();
    expect(api.staffOneAtATime).toBe(false);
    await act(async () => {
      await api.leaders.add('new-1');
      await api.coaches.add('new-2');
    });
    expect(api.values.leaders.map(member => member.uid)).toContain('new-1');
    expect(api.values.coaches.map(member => member.uid)).toContain('new-2');
  });

  // T-090d C-04：修正前 coaches.allowed 只看 canAssignCoach，一般用戶建立若帶 team.manage.entry 仍為 true（應失敗）。
  it('一般用戶建立不能指派教練（含帶教練權限碼）；既有權限建立仍可', async () => {
    render(<Harness {...props({ viewer: ADMIN_CREATOR })} />);
    await flush();
    expect(api.coaches.allowed).toBe(true);
    cleanup();

    render(<Harness {...props({
      viewer: {
        uid: 'me',
        displayName: '一般用戶',
        hasPermission: code => code === 'team.manage.entry',
        role: 'user',
        capabilities: ['user.activity.team_create'],
      },
    })} />);
    await flush();
    expect(api.coaches.allowed).toBe(false);
    expect(api.leaders.allowed).toBe(false);
    await act(async () => {
      await api.coaches.add('coach');
    });
    expect(api.values.coaches).toEqual([]);
    expect(verifyUserDirectorySelection).not.toHaveBeenCalled();
  });

  it('編輯預填、legacy UID 回退、未連結姓名不以同名配對', async () => {
    vi.mocked(getUserDirectory).mockReturnValue([
      user('same-name', '舊教練'),
      user('leader', '最新經理'),
    ]);
    render(<Harness {...props({
      mode: 'edit',
      team: {
        id: 'old-team',
        captainUid: 'me',
        captainName: '原主席',
        leaderUids: [],
        leaderUid: 'leader',
        leader: '舊經理',
        coachNames: ['舊教練'],
        name: '俱樂部',
        nationality: '日本',
        founded: 2020,
        type: 'education',
        sportTag: 'basketball',
        eduSettings: { acceptingStudents: false },
        image: 'old.jpg',
        imageVariants: { cover: 'cover.jpg' },
      },
    })} />);
    await flush();
    expect(api.title).toBe('編輯俱樂部');
    expect(api.submitLabel).toBe('儲存變更');
    expect(api.values).toMatchObject({
      name: '俱樂部',
      nationality: '日本',
      founded: '2020',
      eduAccepting: false,
      leaders: [{ uid: 'leader', name: '最新經理' }],
      coaches: [],
      unresolvedCoachNames: ['舊教練'],
    });
    expect(api.coaches.tags).toEqual([
      { key: expect.stringMatching(/^legacy:\d+$/), uid: null, name: '舊教練' },
    ]);
    expect(api.image.coverUrl).toBe('cover.jpg');
    // 相對路徑不是有效網址，不當隊徽預覽。
    expect(api.image.crestUrl).toBeNull();
    expect(api.captain.displayText).toBe('目前俱樂部主席：原主席');
    expect(api.captain.lockedText).toBe('（轉移主席請到俱樂部設定）');
  });

  it('目錄失敗保留 UID、姓名與尚未連結姓名', async () => {
    vi.mocked(loadUserDirectory).mockResolvedValue(false);
    render(<Harness {...props({
      mode: 'edit',
      team: {
        id: 'old-team',
        captainUid: 'me',
        captainName: '舊主席',
        leaderUids: ['missing-leader'],
        leaderNames: ['舊經理'],
        coachNames: ['未連結教練'],
      },
    })} />);
    await flush();
    expect(api.values.captain).toEqual({ uid: 'me', name: '舊主席' });
    expect(api.values.leaders).toEqual([{ uid: 'missing-leader', name: '舊經理' }]);
    expect(api.values.unresolvedCoachNames).toEqual(['未連結教練']);
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('延遲目錄不覆蓋已編輯欄位或已移除幹部', async () => {
    const loading = deferred<boolean>();
    vi.mocked(loadUserDirectory).mockReturnValue(loading.promise);
    render(<Harness {...props({
      mode: 'edit',
      team: { id: 'old-team', captainUid: 'me', leaderUids: ['leader'], leaderNames: ['舊名'] },
    })} />);
    act(() => {
      api.setValue('name', '使用者輸入');
      api.leaders.remove('uid:leader');
    });
    vi.mocked(getUserDirectory).mockReturnValue([user('leader', '新名')]);
    await act(async () => { loading.resolve(true); await loading.promise; });
    expect(api.values.name).toBe('使用者輸入');
    expect(api.values.leaders).toEqual([]);
  });

  it('地區聚焦顯示全部、模糊搜尋、200ms 失焦與重聚焦取消計時', async () => {
    vi.useFakeTimers();
    render(<Harness {...props()} />);
    await flush();
    act(() => api.region.onFocus());
    expect(api.region.suggestions).toHaveLength(23);
    expect(api.region.open).toBe(true);
    act(() => api.region.onInput('臺北'));
    expect(api.region.suggestions).toEqual(['台北市']);
    act(() => api.region.onBlur());
    act(() => { vi.advanceTimersByTime(199); });
    expect(api.region.open).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(api.region.open).toBe(false);
    act(() => {
      api.region.onFocus();
      api.region.onBlur();
      api.region.onFocus();
      vi.advanceTimersByTime(200);
    });
    expect(api.region.open).toBe(true);
    act(() => api.region.pick('新北市'));
    expect(api.values.region).toBe('新北市');
    expect(api.region.open).toBe(false);
  });

  it('聯絡連結開啟補列、預覽、保留草稿、最多五列與最後一列不可刪', async () => {
    render(<Harness {...props()} />);
    await flush();
    act(() => api.contactLinks.setEnabled(true));
    expect(api.contactLinks.drafts).toEqual(['']);
    act(() => api.contactLinks.remove(0));
    expect(api.contactLinks.drafts).toEqual(['']);
    act(() => {
      api.contactLinks.setDraft(0, 'https://line.me/test');
      api.contactLinks.add();
      api.contactLinks.add();
      api.contactLinks.add();
      api.contactLinks.add();
      api.contactLinks.add();
    });
    expect(api.contactLinks.drafts).toHaveLength(5);
    expect(api.contactLinks.canAdd).toBe(false);
    expect(api.contactLinks.previews[0]).toEqual({ platform: 'line', label: 'LINE' });
    expect(toast.show).toHaveBeenCalledWith({
      message: '聯絡連結最多 5 個', tone: 'error',
    });
    act(() => {
      api.contactLinks.remove(1);
      api.contactLinks.setEnabled(false);
    });
    expect(api.contactLinks.drafts).toHaveLength(4);
    expect(api.values.contactLinksEnabled).toBe(false);
  });

  it('經理／教練新增需驗證，拒絕與重複 uid 不加入', async () => {
    render(<Harness {...props({ viewer: ADMIN_CREATOR })} />);
    await flush();
    await act(async () => {
      await api.leaders.add('leader');
      await api.coaches.add('coach');
      await api.leaders.add('leader');
    });
    expect(api.values.leaders).toEqual([{ uid: 'leader', name: '姓名-leader' }]);
    expect(api.values.coaches).toEqual([{ uid: 'coach', name: '姓名-coach' }]);
    expect(verifyUserDirectorySelection).toHaveBeenCalledTimes(2);
    vi.mocked(verifyUserDirectorySelection).mockResolvedValue({
      ok: false, users: [], missingUids: ['bad'], reason: 'missing',
    });
    await act(async () => {
      await api.leaders.add('bad');
      await api.coaches.add('bad');
    });
    expect(api.values.leaders).toHaveLength(1);
    expect(api.values.coaches).toHaveLength(1);
  });

  it('無教練權限不驗證、不改 state；已有主席時 creator 不能送出', async () => {
    render(<Harness {...props({
      mode: 'edit',
      viewer: { uid: 'me', displayName: null, hasPermission: () => false },
      team: { id: 'old-team', creatorUid: 'me', captainUid: 'captain' },
    })} />);
    await flush();
    // 12-07 俱樂部統一（§13.7）：captainUid 有值時只認現任主席，creator 不算擁有者。
    expect(api.canSubmit).toBe(false);
    expect(api.coaches.allowed).toBe(false);
    await act(async () => {
      await api.coaches.add('coach');
    });
    expect(api.values.coaches).toEqual([]);
    expect(api.values.captain?.uid).toBe('captain');
    expect(verifyUserDirectorySelection).not.toHaveBeenCalled();
    expect(toast.show).toHaveBeenCalledWith({ message: '權限不足', tone: 'error' });
  });

  it.each(['create', 'edit'] as const)('%s 送出正確 action、參數與成功通知', async mode => {
    const options = props({
      mode,
      team: mode === 'edit' ? { id: 'old-team', captainUid: 'me' } : undefined,
    });
    render(<Harness {...options} />);
    await flush();
    act(() => {
      api.setValue('name', '送出名稱');
      api.setValue('sportTag', 'football');
    });
    const submittedValues = api.values;
    await act(async () => { await api.submit(); });
    const action = mode === 'create' ? submitCreateTeam : submitEditTeam;
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith(expect.objectContaining({
      values: submittedValues,
      images: {},
      viewer: expect.objectContaining({ uid: 'me', displayName: '創立者' }),
      ...(mode === 'edit' ? { team: options.team } : {}),
    }));
    expect(toast.show).toHaveBeenCalledWith({
      message: mode === 'create' ? '俱樂部建立成功！' : '俱樂部資料已更新',
      tone: 'success',
    });
    expect(options.onSaved).toHaveBeenCalledWith({
      teamId: mode === 'create' ? 'new-team' : 'old-team',
      mode,
      roleSyncOk: true,
    });
    expect(options.onClose).not.toHaveBeenCalled();
  });

  it.each([
    { ok: false, reason: 'write-failed', message: '指定失敗訊息' },
    { ok: false, reason: 'write-failed' },
    { ok: true, teamId: 'new-team', roleSyncOk: false },
  ] satisfies SubmitTeamResult[])('失敗／部分同步結果文案：%j', async result => {
    vi.mocked(submitCreateTeam).mockResolvedValue(result);
    const options = props();
    render(<Harness {...options} />);
    await flush();
    act(() => { api.setValue('name', '戊己隊'); });
    await act(async () => { await api.submit(); });
    if (!result.ok) expect(api.values.name).toBe('戊己隊'); // 失敗時表單內容留著
    expect(toast.show).toHaveBeenCalledWith({
      message: result.ok
        ? '俱樂部已儲存，但角色同步尚未完成，請稍後再儲存一次'
        : result.message || '儲存失敗：',
      tone: 'error',
    });
    expect(options.onSaved).toHaveBeenCalledTimes(result.ok ? 1 : 0);
  });

  it('同步連按與等待 onSaved 期間均防重送', async () => {
    const writing = deferred<SubmitTeamResult>();
    const refreshing = deferred<void>();
    vi.mocked(submitCreateTeam).mockReturnValue(writing.promise);
    const options = props({ onSaved: vi.fn(() => refreshing.promise) });
    render(<Harness {...options} />);
    await flush();
    let pending!: Promise<void>;
    act(() => {
      pending = api.submit();
      api.submit().catch(() => undefined);
    });
    expect(submitCreateTeam).toHaveBeenCalledTimes(1);
    expect(api.busy).toBe(true);
    await act(async () => {
      writing.resolve({ ok: true, teamId: 'new-team', roleSyncOk: true });
      await writing.promise;
    });
    await act(async () => { await api.submit(); });
    expect(submitCreateTeam).toHaveBeenCalledTimes(1);
    await act(async () => {
      refreshing.resolve();
      await pending;
    });
    expect(api.busy).toBe(false);
  });

  it('卸載後完成送出不通知、不回呼、不再重繪', async () => {
    const writing = deferred<SubmitTeamResult>();
    vi.mocked(submitCreateTeam).mockReturnValue(writing.promise);
    const options = props();
    const view = render(<Harness {...options} />);
    await flush();
    let pending!: Promise<void>;
    act(() => { pending = api.submit(); });
    view.unmount();
    const count = renders;
    await act(async () => {
      writing.resolve({ ok: true, teamId: 'new-team', roleSyncOk: true });
      await pending;
    });
    expect(renders).toBe(count);
    expect(options.onSaved).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('切換模式後舊選人／送出結果不得寫入新表單', async () => {
    const verifying = deferred<DirectoryVerification>();
    const writing = deferred<SubmitTeamResult>();
    vi.mocked(verifyUserDirectorySelection).mockReturnValue(verifying.promise);
    vi.mocked(submitCreateTeam).mockReturnValue(writing.promise);
    const original = props();
    const view = render(<Harness {...original} />);
    await flush();
    let selection!: Promise<void>;
    let submission!: Promise<void>;
    act(() => {
      selection = api.leaders.add('old');
      submission = api.submit();
    });
    view.rerender(<Harness {...props({
      mode: 'edit', team: { id: 'different', captainUid: 'me', name: '新表單' },
    })} />);
    await flush();
    await act(async () => {
      verifying.resolve({ ok: true, users: [user('old')], missingUids: [], reason: '' });
      writing.resolve({ ok: true, teamId: 'old-result', roleSyncOk: true });
      await Promise.all([selection, submission]);
    });
    expect(api.values.name).toBe('新表單');
    expect(api.values.leaders).toEqual([]);
    expect(api.busy).toBe(false);
    expect(original.onSaved).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('uid 延後到位才載入；編輯缺 team 與權限撤銷均禁止送出', async () => {
    const initial = props({
      viewer: { uid: null, displayName: null, hasPermission: () => false },
    });
    const view = render(<Harness {...initial} />);
    await flush();
    expect(loadUserDirectory).not.toHaveBeenCalled();
    expect(api.canSubmit).toBe(false);
    view.rerender(<Harness {...props()} />);
    await flush();
    expect(loadUserDirectory).toHaveBeenCalledTimes(1);
    expect(api.values.captain?.uid).toBe('me');

    view.rerender(<Harness {...props({ mode: 'edit', team: null })} />);
    await flush();
    expect(api.canSubmit).toBe(false);
    await act(async () => { await api.submit(); });
    expect(submitEditTeam).not.toHaveBeenCalled();

    view.rerender(<Harness {...props({
      viewer: { uid: 'me', displayName: '創立者', hasPermission: () => false },
    })} />);
    await flush();
    expect(api.canSubmit).toBe(false);
    await act(async () => { await api.submit(); });
    expect(submitCreateTeam).not.toHaveBeenCalled();
  });

  it('隊徽與封面各裁一次；取消其中一張不影響另一張，只送有選的圖', async () => {
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (
      this: FileReader,
    ) {
      Object.defineProperty(this, 'result', {
        configurable: true, value: 'data:image/png;base64,SOURCE',
      });
      this.dispatchEvent(new ProgressEvent('load'));
    });
    render(<Harness {...props({
      mode: 'edit',
      team: { id: 'old-team', captainUid: 'me', avatarUrl: 'http://example.test/legacy.jpg', image: 'https://example.test/old.jpg' },
    })} />);
    await flush();
    const file = new File(['image'], 'cover.png', { type: 'image/png' });
    // 隊徽是 http 舊值時，隊徽欄顯示列表實際會用的那張（舊封面）。
    expect(api.image.crestUrl).toBe('https://example.test/old.jpg');
    await act(async () => { await api.image.pickFile('avatar', file); });
    expect(cropper.props?.options.aspectRatio).toBe(1);
    act(() => cropper.props?.onConfirm('data:image/webp;base64,CREST'));
    expect(api.image.cropper).toBeNull();
    expect(api.image.crestUrl).toBe('data:image/webp;base64,CREST');
    expect(api.image.coverUrl).toBe('https://example.test/old.jpg');

    await act(async () => { await api.image.pickFile('cover', file); });
    expect(cropper.props?.options.aspectRatio).toBe(8 / 3);
    act(() => cropper.props?.onCancel());
    await act(async () => { await api.submit(); });
    expect(submitEditTeam).toHaveBeenCalledWith(expect.objectContaining({
      images: { crestDataUrl: 'data:image/webp;base64,CREST' },
    }));
  });

  it('編輯時圖片沒傳成功：提示資料已更新但圖片要再試', async () => {
    vi.mocked(submitEditTeam).mockResolvedValueOnce({ ok: true, teamId: 'old-team', roleSyncOk: true, imagePending: true });
    render(<Harness {...props({ mode: 'edit', team: { id: 'old-team', captainUid: 'me' } })} />);
    await flush();
    await act(async () => { await api.submit(); });
    await vi.waitFor(() => expect(toast.show).toHaveBeenLastCalledWith({
      message: '俱樂部資料已更新，但圖片沒有上傳成功，請再試一次', tone: 'error',
    }));
  });

  it('圖片型別與大小驗證文案沿用既有 hook', async () => {
    render(<Harness {...props()} />);
    await flush();
    await act(async () => {
      await api.image.pickFile('cover', new File(['text'], 'file.txt', { type: 'text/plain' }));
    });
    expect(toast.show).toHaveBeenLastCalledWith({
      message: '請上傳 JPG / PNG / WebP 圖片', tone: 'error',
    });
    const large = new File(['image'], 'cover.png', { type: 'image/png' });
    Object.defineProperty(large, 'size', { value: 5 * 1024 * 1024 + 1 });
    await act(async () => { await api.image.pickFile('avatar', large); });
    expect(toast.show).toHaveBeenLastCalledWith({
      message: '圖片太大，不能超過 5MB', tone: 'error',
    });
    expect(api.image.cropper).toBeNull();
  });

  it('action 拒絕會解鎖；onSaved 拒絕不改報儲存失敗', async () => {
    vi.mocked(submitCreateTeam).mockRejectedValueOnce(new Error('offline'));
    render(<Harness {...props({
      onSaved: vi.fn(async () => { throw new Error('refresh failed'); }),
    })} />);
    await flush();
    await act(async () => { await api.submit(); });
    expect(api.busy).toBe(false);
    expect(toast.show).toHaveBeenLastCalledWith({
      message: '儲存失敗：offline', tone: 'error',
    });
    vi.mocked(toast.show).mockClear();
    await act(async () => { await api.submit(); });
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith({
      message: '俱樂部建立成功！', tone: 'success',
    });
    expect(api.busy).toBe(false);
  });
});

describe('俱樂部幹部：找人範圍', () => {
  const chair = { uid: 'me', displayName: '主席', hasPermission: (code: string) => code === 'team.assign_coach' };
  const editProps = (viewer: TeamFormProps['viewer'], team: Record<string, unknown> = {}) =>
    props({ mode: 'edit', viewer, team: { id: 't1', captainUid: 'me', ...team } as never });
  const members = [
    { uid: 'member', name: '非好友成員' },
    { uid: 'old', name: '既有經理', role: 'admin', stealth: true },
    { uid: 'gone', name: '停權成員', isRestricted: true },
  ];
  const search = async (text: string): Promise<string[]> => {
    act(() => api.leaders.picker.setQuery(text));
    await flush();
    return api.leaders.picker.suggestions.map(item => item.uid);
  };

  beforeEach(() => {
    vi.mocked(getUserDirectory).mockReturnValue([user('friend', '好友')]);
    vi.mocked(getUserDirectoryScope).mockReturnValue('connections');
    vi.mocked(loadTeamMembers).mockResolvedValue(members);
  });

  it('主席選得到非好友成員，灰字維持原提示', async () => {
    render(<Harness {...editProps(chair)} />);
    await flush();
    expect(await search('成員')).toEqual(['member']);
    expect(await search('好友')).toEqual(['member']);
    await act(async () => { await api.leaders.add('member'); });
    expect(api.values.leaders.map(item => item.uid)).toEqual(['member']);
    expect(api.staffHint).toBe('搜尋用戶...');
  });

  it('管理全部者受限：編輯可選成員與好友，隱身管理員層級當一般', async () => {
    render(<Harness {...editProps(ADMIN_CREATOR)} />);
    await flush();
    await flush();
    expect(loadTeamMembers).toHaveBeenCalledTimes(1);
    expect(await search('好友')).toEqual(['friend', 'member']);
    expect(await search('停權')).toEqual([]);
    await search('既有');
    expect(api.leaders.picker.suggestions[0]).toMatchObject({ uid: 'old', role: 'user' });
    expect(api.staffHint).toBe('可搜尋俱樂部成員、已關注與好友');
  });

  it('管理全部者受限：建立用共用灰字，不讀成員', async () => {
    render(<Harness {...props({ viewer: ADMIN_CREATOR })} />);
    await flush();
    expect(api.staffHint).toBe('僅能搜尋已關注與好友的用戶...');
    expect(loadTeamMembers).not.toHaveBeenCalled();
  });

  it('可看全部時管理全部者不多讀成員', async () => {
    vi.mocked(getUserDirectoryScope).mockReturnValue('all');
    render(<Harness {...editProps(ADMIN_CREATOR)} />);
    await flush();
    await flush();
    expect(loadTeamMembers).not.toHaveBeenCalled();
    expect(api.staffHint).toBe('搜尋用戶...');
  });

  it('成員比名錄晚回來：既有幹部名字再帶入一次，不蓋掉改過的欄位', async () => {
    const late = deferred<typeof members>();
    vi.mocked(loadTeamMembers).mockReturnValue(late.promise);
    render(<Harness {...editProps(chair, { leaderUids: ['old'], leaderNames: [], coachUids: ['member'] })} />);
    await flush();
    expect(api.values.leaders).toEqual([{ uid: 'old', name: '' }]);
    act(() => api.coaches.remove('uid:member'));
    await act(async () => { late.resolve(members); });
    expect(api.values.leaders).toEqual([{ uid: 'old', name: '既有經理' }]);
    expect(api.values.coaches).toEqual([]);
    expect(api.values.unresolvedLeaderNames).toEqual([]);
  });

  it('載入失敗用共用文字提示，focus 搜尋欄重試', async () => {
    vi.mocked(loadUserDirectory).mockResolvedValue(false);
    render(<Harness {...props({ viewer: ADMIN_CREATOR })} />);
    await flush();
    expect(toast.show).toHaveBeenCalledWith({ message: '資料載入失敗，請重試', tone: 'error' });
    vi.mocked(loadUserDirectory).mockResolvedValue(true);
    await act(async () => { api.leaders.picker.onFocus?.(); });
    await flush();
    expect(loadUserDirectory).toHaveBeenLastCalledWith({ recheck: true });
    expect(await search('好友')).toEqual(['friend']);
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('超過上限只在可找非成員時顯示', async () => {
    vi.mocked(isUserDirectoryTruncated).mockReturnValue(true);
    render(<Harness {...props({ viewer: ADMIN_CREATOR })} />);
    await flush();
    expect(api.staffTruncatedNote).toBe('只列出前 500 位');
    cleanup();
    render(<Harness {...editProps(chair)} />);
    await flush();
    expect(api.staffTruncatedNote).toBe('');
  });
});
