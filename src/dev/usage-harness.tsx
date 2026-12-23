// 使用分析截圖台：正式畫面元件＋由目錄產生的示意資料。不登入、不連 Firestore。
// ?tab=home|pages|flows|features|fails、?period=7|28|90、?theme=light|dark
import { render } from 'preact';
import { useState } from 'preact/hooks';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/legacy/base.css';
import '../styles/legacy/layout.css';
import '../styles/legacy-body-state.css';
import '../styles/legacy-line-height.css';
import '@/ui/app-shell.css';
import { setLocale } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import { usageT } from '@/features/usage-dashboard/usage-strings';
import catalog from '@/core/usage-catalog.json';
import { UsageDashboardView, type Period, type UsageTab } from '@/features/usage-dashboard/UsageDashboardView';
import type { CatalogEvents, Counts, UsageTotals, UsageWindow } from '@/features/usage-dashboard/usage-view';

const events = catalog.events as CatalogEvents;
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

const asOf = Date.UTC(2026, 11, 22);
function build(days: Period): UsageWindow {
  const series = Array.from({ length: days }, (_, i) => {
    const d = new Date(asOf - (days - 1 - i) * 86400000);
    const f = ([0, 6].includes(d.getUTCDay()) ? 1.35 : 0.92) * (0.88 + rnd(d.toISOString()) * 0.24) * (0.8 + (0.25 * i) / days);
    return { d: d.toISOString().slice(0, 10), m: { visit: Math.round(420 * f), dev_day: Math.round(260 * f), signup_ok: Math.round(74 * f) } };
  });
  const staff: Counts = {};
  for (const k of Object.keys(events)) if (/^(ac|wr)_.*_ok$/.test(k) && /後台|審核|用戶|橫幅|公告/.test(events[k]!.n) && rnd(k) > 0.4) staff[k] = Math.round(rnd(k) * 40);
  return { days, asOf: '2026-12-22', curDays: days, prevDays: days === 90 ? 40 : days, cur: totals(days, 'c', 1), prev: totals(days, 'p', 0.91), series, ...(days === 28 ? { staff } : {}) };
}

const q = new URLSearchParams(location.search);
document.documentElement.setAttribute('data-theme', q.get('theme') === 'dark' ? 'dark' : 'light');
const windows = { 7: build(7), 28: build(28), 90: build(90) };

function Demo(): preact.JSX.Element {
  const [period, setPeriod] = useState<Period>((Number(q.get('period')) || 28) as Period);
  const scene = q.get('scene');
  return <UsageDashboardView window={scene === 'empty' ? null : windows[period]} failed={scene === 'failed'} onRetry={() => undefined} events={events} health={{ when: usageT('today', { time: '03:20' }), batches: 1284, stale: false }} period={period} onPeriod={setPeriod} initialTab={(q.get('tab') ?? 'home') as UsageTab} />;
}

await setLocale((q.get('lang') ?? 'zh-TW') as Locale);
render(
  <div class="ui-app-shell">
    <main class="app-main" style="padding-top:12px;padding-bottom:24px">
      <div class="legacy-ui">
        <section class="page active ops-dash">
          <div class="page-header">
            <button type="button" class="back-btn" aria-label="返回">
              <svg class="back-btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
            <h2>使用分析</h2>
            <span style="margin-left:auto;padding:.2rem .55rem;border-radius:6px;background:var(--warning);color:#111;font-size:.74rem;font-weight:800">示意資料</span>
          </div>
          <Demo />
        </section>
      </div>
    </main>
  </div>,
  document.getElementById('app')!,
);
(window as unknown as { __READY: boolean }).__READY = true;
