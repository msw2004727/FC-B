import { afterEach, describe, expect, it, vi } from 'vitest';
import { TEAM_SPLIT_COLORS } from '../components/event-form/TeamJerseyIcon';
import { TEAM_SPLIT_TEXT_FOR_TEST, teamLabel, teamLineColor, teamSplitText } from './team-split-labels';

const locale = vi.hoisted(() => ({ value: 'zh-TW' }));
vi.mock('@/i18n/i18n', () => ({ getCurrentLocale: () => locale.value }));

afterEach(() => { locale.value = 'zh-TW'; });

describe('分隊文字（站長 12-14：八色全齊、六語全齊）', () => {
  it('六語都有標題、未分隊、取消分配、處理中，與色票等長的隊名', () => {
    const langs = Object.keys(TEAM_SPLIT_TEXT_FOR_TEST);
    expect(langs.sort()).toEqual(['en', 'ja', 'ko', 'th', 'vi', 'zh-TW']);
    for (const text of Object.values(TEAM_SPLIT_TEXT_FOR_TEST)) {
      expect(text.colors).toHaveLength(TEAM_SPLIT_COLORS.length);
      for (const value of [text.title, text.unassigned, text.unassign, text.busy, ...text.colors]) {
        expect(value.trim()).not.toBe('');
      }
    }
  });

  it('隊名依 hex 查表（大小寫不拘），不用文件裡的 name；色票外退回代號', () => {
    TEAM_SPLIT_COLORS.forEach((color, index) => {
      expect(teamLabel({ key: 'A', color: color.hex.toLowerCase(), name: '亂填' }))
        .toBe(TEAM_SPLIT_TEXT_FOR_TEST['zh-TW'].colors[index]);
    });
    expect(teamLabel({ key: 'C', color: '#123456', name: '自訂' })).toBe('C 隊');
    expect(teamLabel({ key: 'A', color: ' #ef4444 ' })).toBe('紅隊');
    locale.value = 'vi';
    expect(teamLabel({ key: 'A', color: '#1F2937' })).toBe('Đội Đen');
    expect(teamLabel({ key: 'C', color: '#123456' })).toBe('Đội C');
    expect(teamSplitText('unassign')).toBe('Bỏ chia đội');
  });

  it('未支援語系（簡中）退回繁中', () => {
    locale.value = 'zh-CN';
    expect(teamSplitText('title')).toBe('分隊');
  });

  it('白、黑隊用色票描邊色當外框線；色票外用原色', () => {
    expect(teamLineColor({ key: 'A', color: '#FFFFFF' })).toBe('#D1D5DB');
    expect(teamLineColor({ key: 'B', color: '#1F2937' })).toBe('#9CA3AF');
    expect(teamLineColor({ key: 'C', color: '#123456' })).toBe('#123456');
  });
});
