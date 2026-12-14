/**
 * 分隊區文字（站長 12-14：隊名要八色全齊、六語全齊）。
 * 只被活動詳情頁的分隊卡與名單球衣選單引用，跟著詳情頁分塊下載，不進首頁入口（不放 eager 的 events/legacy 字典）。
 * 隊名依色票 hex 查表，不顯示文件裡存的中文 `name`；不在色票內的顏色退回「A 隊／Team A」。
 */
import { getCurrentLocale } from '@/i18n/i18n';
import { TEAM_SPLIT_COLORS } from '../components/event-form/TeamJerseyIcon';
import type { SplitTeam } from './team-split';

type Lang = 'zh-TW' | 'en' | 'ja' | 'ko' | 'th' | 'vi';

interface TeamSplitText {
  title: string;
  unassigned: string;
  unassign: string;
  busy: string;
  team: (key: string) => string;
  /** 依 TEAM_SPLIT_COLORS 順序：紅、藍、綠、黃、白、黑、橙、紫。 */
  colors: readonly [string, string, string, string, string, string, string, string];
}

const TEXT: Record<Lang, TeamSplitText> = {
  'zh-TW': {
    title: '分隊', unassigned: '未分隊', unassign: '取消分配', busy: '處理中', team: key => `${key} 隊`,
    colors: ['紅隊', '藍隊', '綠隊', '黃隊', '白隊', '黑隊', '橙隊', '紫隊'],
  },
  en: {
    title: 'Teams', unassigned: 'Unassigned', unassign: 'Unassign', busy: 'Working…', team: key => `Team ${key}`,
    colors: ['Red Team', 'Blue Team', 'Green Team', 'Yellow Team', 'White Team', 'Black Team', 'Orange Team', 'Purple Team'],
  },
  ja: {
    title: 'チーム分け', unassigned: '未割当', unassign: '割当を解除', busy: '処理中', team: key => `チーム${key}`,
    colors: ['赤チーム', '青チーム', '緑チーム', '黄チーム', '白チーム', '黒チーム', 'オレンジチーム', '紫チーム'],
  },
  ko: {
    title: '팀 나누기', unassigned: '미배정', unassign: '배정 취소', busy: '처리 중', team: key => `${key}팀`,
    colors: ['빨강 팀', '파랑 팀', '초록 팀', '노랑 팀', '흰색 팀', '검정 팀', '주황 팀', '보라 팀'],
  },
  th: {
    title: 'แบ่งทีม', unassigned: 'ยังไม่จัดทีม', unassign: 'ยกเลิกการจัดทีม', busy: 'กำลังทำ', team: key => `ทีม ${key}`,
    colors: ['ทีมแดง', 'ทีมน้ำเงิน', 'ทีมเขียว', 'ทีมเหลือง', 'ทีมขาว', 'ทีมดำ', 'ทีมส้ม', 'ทีมม่วง'],
  },
  vi: {
    title: 'Chia đội', unassigned: 'Chưa chia đội', unassign: 'Bỏ chia đội', busy: 'Đang xử lý', team: key => `Đội ${key}`,
    colors: ['Đội Đỏ', 'Đội Xanh dương', 'Đội Xanh lá', 'Đội Vàng', 'Đội Trắng', 'Đội Đen', 'Đội Cam', 'Đội Tím'],
  },
};

function text(): TeamSplitText {
  const locale = getCurrentLocale();
  return locale in TEXT ? TEXT[locale as Lang] : TEXT['zh-TW'];
}

function paletteIndex(team: SplitTeam): number {
  const hex = String(team.color || '').trim().toUpperCase();
  return TEAM_SPLIT_COLORS.findIndex(item => item.hex === hex);
}

export function teamSplitText(key: 'title' | 'unassigned' | 'unassign' | 'busy'): string {
  return text()[key];
}

/** 目前語系的隊名（八色查表；色票外退回代號）。 */
export function teamLabel(team: SplitTeam): string {
  const current = text();
  const index = paletteIndex(team);
  return index >= 0 ? current.colors[index] ?? current.team(team.key) : current.team(team.key);
}

/** 隊色外框線：白、黑等色在卡片底色上會消失，用色票的描邊色畫框。 */
export function teamLineColor(team: SplitTeam): string {
  const index = paletteIndex(team);
  return index >= 0 ? TEAM_SPLIT_COLORS[index]!.stroke : team.color;
}

/** 測試用：六語 × 八色都要有字。 */
export const TEAM_SPLIT_TEXT_FOR_TEST = TEXT;
