// 分隊色票隊名（預覽用；施工時改進 events 延遲字典 locales-lazy，不進首頁入口）。
// 依 TEAM_SPLIT_COLORS 的 hex 對照，八色全齊、六語全齊；不在色票內的顏色退回隊伍代號。
import type { SplitTeam } from '@/features/events/data/team-split';

type Lang = 'zh-TW' | 'en' | 'ja' | 'ko' | 'th' | 'vi';

export const TEAM_COLOR_LABELS: Record<string, Record<Lang, string>> = {
  '#EF4444': { 'zh-TW': '紅隊', en: 'Red Team', ja: '赤チーム', ko: '빨강 팀', th: 'ทีมแดง', vi: 'Đội Đỏ' },
  '#3B82F6': { 'zh-TW': '藍隊', en: 'Blue Team', ja: '青チーム', ko: '파랑 팀', th: 'ทีมน้ำเงิน', vi: 'Đội Xanh dương' },
  '#10B981': { 'zh-TW': '綠隊', en: 'Green Team', ja: '緑チーム', ko: '초록 팀', th: 'ทีมเขียว', vi: 'Đội Xanh lá' },
  '#FBBF24': { 'zh-TW': '黃隊', en: 'Yellow Team', ja: '黄チーム', ko: '노랑 팀', th: 'ทีมเหลือง', vi: 'Đội Vàng' },
  '#FFFFFF': { 'zh-TW': '白隊', en: 'White Team', ja: '白チーム', ko: '흰색 팀', th: 'ทีมขาว', vi: 'Đội Trắng' },
  '#1F2937': { 'zh-TW': '黑隊', en: 'Black Team', ja: '黒チーム', ko: '검정 팀', th: 'ทีมดำ', vi: 'Đội Đen' },
  '#F97316': { 'zh-TW': '橙隊', en: 'Orange Team', ja: 'オレンジチーム', ko: '주황 팀', th: 'ทีมส้ม', vi: 'Đội Cam' },
  '#8B5CF6': { 'zh-TW': '紫隊', en: 'Purple Team', ja: '紫チーム', ko: '보라 팀', th: 'ทีมม่วง', vi: 'Đội Tím' },
};

const TEAM_WORD: Record<Lang, (key: string) => string> = {
  'zh-TW': key => `${key} 隊`, en: key => `Team ${key}`, ja: key => `チーム${key}`,
  ko: key => `${key}팀`, th: key => `ทีม ${key}`, vi: key => `Đội ${key}`,
};

export function teamColorLabel(team: SplitTeam, locale: string): string {
  const lang = (locale in TEAM_WORD ? locale : 'zh-TW') as Lang;
  const byHex = TEAM_COLOR_LABELS[(team.color || '').toUpperCase()];
  return byHex ? byHex[lang] : TEAM_WORD[lang](team.key);
}

// 選單「取消分配」也要六語（正式元件目前寫死中文）。
const CANCEL: Record<Lang, string> = {
  'zh-TW': '取消分配', en: 'Unassign', ja: '割当を解除', ko: '배정 취소', th: 'ยกเลิกการจัดทีม', vi: 'Bỏ chia đội',
};
export function teamCancelLabel(locale: string): string {
  return CANCEL[(locale in CANCEL ? locale : 'zh-TW') as Lang];
}
