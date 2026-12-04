// 俱樂部小組第三段：補回第一段拿掉的兩句（刪除確認的後半句、改名面板提示），七語原文見 s1-report 退修輪第 7 條。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ coach: false }));
vi.mock('@/features/competitions/coach-entry-flag', () => ({ get COACH_SUBGROUP_ENTRY_ENABLED() { return flag.coach; } }));
import { makeSubgroupT } from './subgroups-i18n';
import { TeamSubgroupDeleteConfirm, TeamSubgroupRenameSheet } from './components/legacy/TeamSubgroupSheets';

const ORIGINAL: Record<string, { deleteConfirm: string; renameNote: string }> = {
  'zh-TW': {
    deleteConfirm: '刪除「{name}」？已用這個小組報名的賽事隊伍會保留，但之後只有經理或領隊能登錄名單。',
    renameNote: '已報名的賽事隊名不會跟著改。',
  },
  'zh-CN': {
    deleteConfirm: '删除「{name}」？已用这个小组报名的赛事队伍会保留，但之后只有经理或领队能登记名单。',
    renameNote: '已报名的赛事队名不会跟着改。',
  },
  en: {
    deleteConfirm: 'Delete "{name}"? Competition entries made with this group stay, but only the manager or leaders can add players to them afterwards.',
    renameNote: 'Team names already entered in competitions will not change.',
  },
  ja: {
    deleteConfirm: '「{name}」を削除しますか？このグループでエントリーした大会チームは残りますが、以後メンバー登録はマネージャーかリーダーのみ行えます。',
    renameNote: 'エントリー済みの大会のチーム名は変わりません。',
  },
  vi: {
    deleteConfirm: 'Xóa "{name}"? Các đội đã đăng ký giải bằng nhóm này vẫn được giữ, nhưng sau đó chỉ quản lý hoặc trưởng nhóm mới có thể đăng ký danh sách.',
    renameNote: 'Tên đội đã đăng ký giải đấu sẽ không thay đổi.',
  },
  th: {
    deleteConfirm: 'ลบ "{name}"? ทีมที่สมัครแข่งขันด้วยกลุ่มนี้จะยังอยู่ แต่หลังจากนี้เฉพาะผู้จัดการหรือหัวหน้าทีมเท่านั้นที่ลงทะเบียนรายชื่อได้',
    renameNote: 'ชื่อทีมที่สมัครแข่งขันแล้วจะไม่เปลี่ยนตาม',
  },
  ko: {
    deleteConfirm: '"{name}"을(를) 삭제할까요? 이 소그룹으로 신청한 대회 팀은 유지되지만, 이후 명단 등록은 매니저나 리더만 할 수 있습니다.',
    renameNote: '이미 신청한 대회의 팀 이름은 바뀌지 않습니다.',
  },
};

function dictOf(locale: string): Record<string, string> {
  const raw = JSON.parse(readFileSync(resolve(__dirname, `locales-lazy/${locale}.json`), 'utf8')) as { subgroups: Record<string, string> };
  return Object.fromEntries(Object.entries(raw.subgroups).map(([key, value]) => [`subgroups.${key}`, value]));
}

afterEach(() => { cleanup(); flag.coach = false; });

describe('小組文案補回（七語）', () => {
  it.each(Object.keys(ORIGINAL))('%s：刪除確認與改名提示是第一段原文', (locale) => {
    const dict = dictOf(locale);
    // 顧問 §3.1196：問句當標題（deleteConfirm）、後果說明放內文（deleteNote）；兩句接起來就是第一段原文。
    const squash = (text: string | undefined) => String(text ?? '').replace(/\s+/g, '');
    expect(squash(`${dict['subgroups.deleteConfirm']}${dict['subgroups.deleteNote']}`)).toBe(squash(ORIGINAL[locale]?.deleteConfirm));
    expect(dict['subgroups.deleteNote']?.trim().length).toBeGreaterThan(0);
    expect(dict['subgroups.renameNote']).toBe(ORIGINAL[locale]?.renameNote);
  });

  it('改名面板顯示提示句', () => {
    const st = makeSubgroupT(dictOf('zh-TW'));
    const view = render(
      <TeamSubgroupRenameSheet st={st} group={{ id: 'sg01', gen: 1, name: 'A 隊', memberUids: [] }} busy={false} onSave={() => undefined} onCancel={() => undefined} />,
    );
    expect(document.body.textContent).toContain('已報名的賽事隊名不會跟著改。');
    view.unmount();
  });

  it('刪除確認：問句是標題、說明是內文、確認鈕在紅色確認框裡', () => {
    const st = makeSubgroupT(dictOf('zh-TW'));
    const settled: boolean[] = [];
    const view = render(<TeamSubgroupDeleteConfirm st={st} name="B 隊" onSettle={(ok) => settled.push(ok)} />);
    const box = document.getElementById('sg-delete-confirm');
    expect(box?.querySelector('#sg-delete-title')?.textContent).toBe('刪除「B 隊」？');
    expect(box?.querySelector('.late-cancel-confirm-sub')?.textContent).toBe('已用這個小組報名的賽事隊伍會保留，但之後只有經理或領隊能登錄名單。');
    expect(document.activeElement?.textContent).toBe('取消');
    (box?.querySelector('.app-confirm-ok') as HTMLButtonElement).click();
    expect(settled).toEqual([true]);
    view.unmount();
  });

  it('教練總開關開啟：刪除說明換成含「報名的教練」的句子（七語都有）', () => {
    flag.coach = true;
    const st = makeSubgroupT(dictOf('zh-TW'));
    const view = render(<TeamSubgroupDeleteConfirm st={st} name="B 隊" onSettle={() => undefined} />);
    expect(document.querySelector('#sg-delete-note')?.textContent).toBe('已用這個小組報名的賽事隊伍會保留，但之後只有經理、領隊或報名的教練能登錄名單。');
    view.unmount();
    for (const locale of Object.keys(ORIGINAL)) {
      const d = dictOf(locale);
      expect(d['subgroups.deleteNoteCoach']?.trim().length, locale).toBeGreaterThan(0);
      expect(d['subgroups.deleteNoteCoach'], locale).not.toBe(d['subgroups.deleteNote']);
    }
  });
});
