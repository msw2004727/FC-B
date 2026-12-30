// 使用分析截圖台的示意資料：由目錄產生，後端文件的格式，走正式的解析器。
import catalog from '@/core/usage-catalog.json';
import { FIXED_RANGES, type DateRange } from '@/features/ops-dashboard/board/board-types';
import { parseUsageHealth, parseUsageWindow, WINDOW_DOC } from '@/features/usage-dashboard/usage-data';
import type { CatalogEvents, Counts, UsageTotals, UsageWindow } from '@/features/usage-dashboard/usage-view';

export const events = catalog.events as CatalogEvents;
const rnd = (s: string): number => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15;
  return ((Math.imul(h, 2246822519) >>> 0) % 10000) / 10000;
};
const SHARE: Record<string, number> = { line: 0.58, web: 0.12, web_ios: 0.13, pwa: 0.11, android: 0.06 };
// 每天的基本量（示意）
const DAY: Counts = {
  visit: 420, dev_day: 260, dev_new: 14, dev_existing: 0, ret_1: 3, ret_7: 1,
  pv_home: 410, pv_activities: 330, pv_events_id: 520, pv_my_activities: 120, pv_profile: 95, pv_inbox: 88, pv_teams: 64, pv_teams_id: 92, pv_tournaments: 70, pv_competitions_cid: 110,
  fl_signup_1: 310, fl_signup_2: 92, fl_signup_3: 81, fl_signup_4: 74, fl_cancel_1: 14, fl_cancel_2: 9, fl_cancel_3: 9,
  fl_login_1: 38, fl_login_2: 27, fl_login_3: 9, fl_login_4: 6, fl_autologin_1: 60, fl_autologin_2: 57,
  fl_create_event_1: 12, fl_create_event_2: 11, fl_create_event_3: 10, fl_create_event_4: 6.4, fl_create_event_5: 6.2,
  fl_join_club_1: 92, fl_join_club_2: 5, fl_join_club_3: 3.4, fl_cp_entry_1: 110, fl_cp_entry_2: 8, fl_cp_entry_3: 5, fl_cp_entry_4: 3, fl_cp_entry_5: 2.8,
  fl_cp_create_1: 6, fl_cp_create_2: 2.2, fl_cp_create_3: 1, fl_cp_create_4: 0.6, fl_checkin_1: 24, fl_checkin_2: 23, fl_checkin_3: 21, fl_checkin_4: 20,
};
const HOT: Counts = { ac_register_for_event_ok: 74, ac_cancel_registration_ok: 9, wr_event_favorite_ok: 21, wr_inbox_read_ok: 66, wr_attendance_save_ok: 31, wr_comment_add_ok: 7, wr_comment_like_ok: 12, wr_cp_cheer_ok: 26, ac_cp_result_ok: 18, wr_profile_save_ok: 5, wr_event_create_ok: 6 };

function totals(days: number, salt: string, grow: number): UsageTotals {
  const all: Counts = {};
  const p: Record<string, Counts> = {};
  for (const [k, e] of Object.entries(events)) {
    if (!['page', 'flow', 'device'].includes(e.c) || /後台/.test(e.n)) continue;
    const base = DAY[k] ?? (k.startsWith('pv_') ? 1 + rnd(k) ** 3 * 40 : k.startsWith('fx_') ? 1 + rnd(k) * 3 : 0);
    for (const [plat, share] of Object.entries(SHARE)) {
      const v = Math.round(base * days * share * grow * (0.94 + rnd(k.replace(/_\d$/, '') + plat + salt) * 0.12));
      if (v <= 0) continue;
      (p[plat] ??= {})[k] = v < 5 ? -1 : v;
      all[k] = (all[k] ?? 0) + v;
    }
  }
  const t: Counts = {};
  for (const k of Object.keys(events)) {
    if (k.startsWith('st_')) {
      const v = all[`pv_${k.slice(3, -2)}`] ?? 0;
      const a = 0.2 + rnd(k.slice(3, -2)) * 0.4;
      const b = (1 - a) * (0.45 + rnd(`${k.slice(3, -2)}b`) * 0.3);
      const part = k.endsWith('_a') ? a : k.endsWith('_b') ? b : 1 - a - b;
      if (v) t[k] = Math.round(v * 0.93 * part);
    } else if (/^(ac|wr)_.*_ok$/.test(k)) {
      if ((rnd(`z${k}`) < 0.3 && !HOT[k]) || /後台/.test(events[k]!.n)) continue;
      const ok = Math.round((HOT[k] ?? rnd(k) ** 4 * 6) * days * grow * (0.9 + rnd(k + salt) * 0.2));
      if (!ok) continue;
      t[k] = ok;
      if (rnd(`e${k}`) > 0.72) t[`${k.slice(0, -3)}_err`] = Math.max(1, Math.round(ok * rnd(`r${k}`) ** 3 * 0.09));
    } else if (k.startsWith('rs_') && rnd(`q${k}`) > 0.55) {
      const v = Math.round((k.startsWith('rs_signup') ? 2.4 : 0.4) * rnd(k) * days * grow);
      if (v) t[k] = v;
    }
  }
  return { all, p, t };
}

/** 示意：從 2026-02-26 開始有資料，三月有一週沒有彙總。 */
const FIRST = '2026-02-26';
const DAY_MS = 86_400_000;
const at = (d: string): number => Date.parse(`${d}T00:00:00Z`);
export function build({ start, end }: DateRange, withStaff = false): UsageWindow {
  const days = (at(end) - at(start)) / DAY_MS + 1;
  const series = Array.from({ length: days }, (_, i) => {
    const day = new Date(at(start) + i * DAY_MS);
    const d = day.toISOString().slice(0, 10);
    const age = (at(d) - at(FIRST)) / DAY_MS;
    const f = ([0, 6].includes(day.getUTCDay()) ? 1.35 : 0.92) * (0.88 + rnd(d) * 0.24) * (0.45 + (0.55 * age) / 301);
    return { d, m: d >= '2026-03-09' && d <= '2026-03-15' ? null : { visit: Math.round(420 * f), dev_day: Math.round(260 * f) } };
  });
  const curDays = series.filter((x) => x.m).length;
  const prevDays = at(start) - days * DAY_MS >= at(FIRST) ? days : 0;
  const staff: Counts = {};
  for (const k of Object.keys(events)) if (/^(ac|wr)_.*_ok$/.test(k) && /後台|審核|用戶|橫幅|公告/.test(events[k]!.n) && rnd(k) > 0.4) staff[k] = Math.round(rnd(k) * 40);
  const cur = totals(curDays, 'c', 1);
  const total = (k: 'visit' | 'dev_day'): number => series.reduce((n, x) => n + (x.m?.[k] ?? 0), 0);
  Object.assign(cur.all, { visit: total('visit'), dev_day: total('dev_day') });
  for (const [plat, share] of Object.entries(SHARE)) Object.assign(cur.p[plat]!, { visit: Math.round(total('visit') * share), dev_day: Math.round(total('dev_day') * share) });
  Object.assign(cur.t, { ac_web_push_on_ok: Math.round(days * 1.4), ac_web_push_off_ok: Math.round(days * 0.3), tb_event: 7, tb_team: -1, tb_comment: 18, tb_reply: 6, tb_nickname: 11, tb_message: 24 });
  const totalsOnly = days < 7;
  return parseUsageWindow({
    // 示意資料的第一天比正式的早；有上一期時不帶起日，畫面才照 prevDays 判斷。
    days, asOf: end, ...(prevDays ? {} : { start }), end, totalsOnly, curDays, prevDays, series,
    cur: totalsOnly ? { ...cur, p: {} } : cur, prev: prevDays ? totals(prevDays, 'p', 0.91) : { p: {}, all: {}, t: {} },
    push: { web: { sent: days * 42, accepted: Math.round(days * 40.1) }, iosApp: { sent: days * 10, accepted: Math.round(days * 9.8) } },
    ...(withStaff ? { staff } : {}),
  });
}
export const FIRST_DAY = FIRST;
export const usageHealth = parseUsageHealth({
  lastDate: '2026-12-24', lastRunAt: { toMillis: () => Date.parse('2026-12-24T19:20:00Z') }, yesterday: { batches: 1284 },
  windows: FIXED_RANGES.map((key) => WINDOW_DOC[key]), devices: { web: { android: 156, desktop: 71, ios_pwa: 64, other: 9 }, iosApp: 88 },
});
