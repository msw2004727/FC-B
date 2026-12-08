// 賽事首頁「主辦方／協辦方／指導單位／贊助商」預覽 harness（站長 12-08；只給本機截圖，不參與正式 build）。
// 正式 CompetitionDetailPage＋記憶體假資料，不連 Firestore／Functions。
// ?n=0|1|3|15（筆數組）（站長 12-08 選 B 版）&theme=light|dark[&frame=1][&open=1 展開贊助商]；?screen=form 畫表單欄。
import { render } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { LocationProvider } from 'preact-iso';
import '../styles/legacy-vars.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/styles/category-tokens.css';
import '@/features/tournaments/tournaments.css';
import '@/features/tournaments/list-v2.css';
import './cp-step3-real-harness.css';
import '@/features/competitions/step4b/step4b.css';
import { setLocale } from '@/i18n/i18n';
import { AppConfirmHost } from '@/ui/AppConfirm';
import { ToastHost } from '@/ui/ToastHost';
import { CpEnvProvider, type CpInjectedEnv } from '@/features/competitions/env';
import { ctOrKey, loadCompetitionsDict, useCompetitionsT } from '@/features/competitions/i18n';
import type { CompetitionDoc, CompetitionOrgs } from '@/features/competitions/data/types';
import { screenEnv } from '@/features/competitions/testing/screen-fixtures';
import CompetitionDetailPage from '@/features/competitions/pages/CompetitionDetailPage';
import { CpCard, CpFrame } from '@/features/competitions/ui/shell';
import { OrgsField } from '@/features/competitions/ui/orgs-field';

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'detail';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const framed = params.get('frame') === '1';
const n = params.get('n') || '3';
document.documentElement.setAttribute('data-theme', theme);

const GENERAL = ['晨光運動用品', '北風體育', '海風飲料', '山貓文具', '銀河印刷', '雷霆健身房', '青鳥牙醫診所', '赤焰燒肉', '財團法人台灣青少年足球發展基金會', '大同電器行', '小林眼鏡', '阿明早餐店', '新莊扶輪社', '永和豆漿', '三重家具'];
const ORGS: Record<string, CompetitionOrgs | undefined> = {
  '0': undefined,
  '1': { co: ['新北市足球委員會'], guide: ['新北市政府體育局'], sponsors: [{ name: '晨光運動用品' }] },
  '3': {
    co: ['新北市足球委員會', '三重綜合運動中心'],
    guide: ['新北市政府體育局'],
    sponsors: [{ name: '台灣大飲料', tier: 'title' }, { name: '晨光運動用品', tier: 'major' }, { name: '北風體育' }],
  },
  '15': {
    co: ['新北市足球委員會', '三重綜合運動中心', '中華民國足球協會新北分會'],
    guide: ['新北市政府體育局', '教育部體育署'],
    sponsors: [
      { name: '台灣大飲料', tier: 'title' },
      { name: '全聯運動', tier: 'major' }, { name: '迪卡儂新莊店', tier: 'major' }, { name: '統一超商', tier: 'major' },
      ...GENERAL.map((name) => ({ name })),
    ],
  },
};

function detailEnv(): CpInjectedEnv {
  const env = screenEnv(params.get('phase') === 'live' ? 'real-live' : 'real-recruit');
  const comp = env.bundle!.competition!;
  const orgs = ORGS[n];
  const patched: CompetitionDoc = { ...comp, cover: null, contactNote: params.get('contact') === '0' ? null : 'LINE ID：@demo-cup（平日 19:00 後回覆）', ...(orgs ? { orgs } : {}) };
  // ?host=personal：個人主辦、沒聯絡文字、非招募中 → 主辦列不畫，只剩協辦／贊助那幾段
  if (params.get('host') === 'personal') Object.assign(patched, { hostType: 'personal', hostTeamId: null, hostDisplay: '王小明', contactNote: null });
  if (!orgs) delete (patched as Partial<CompetitionDoc>).orgs;
  return { ...env, bundle: { ...env.bundle!, competition: patched } };
}

function FormScreen(): ComponentChildren {
  const ct = ctOrKey(useCompetitionsT());
  const [value, setValue] = useState<CompetitionOrgs>(ORGS[n] ?? { co: [], guide: [], sponsors: [] });
  return (
    <CpFrame title={ct('editTitle')}>
      <CpCard>
        <h2 class="cp3-sec-h">{ct('orgsTitle')}</h2>
        <OrgsField ct={ct} value={value} onChange={setValue} />
      </CpCard>
    </CpFrame>
  );
}

function Screen(): ComponentChildren {
  if (screenName === 'form') return <CpEnvProvider value={detailEnv()}><FormScreen /></CpEnvProvider>;
  return <CpEnvProvider value={detailEnv()}><CompetitionDetailPage /></CpEnvProvider>;
}

void start();

async function start(): Promise<void> {
  await setLocale('zh-TW');
  await loadCompetitionsDict('zh-TW');
  if (framed) await import('@/ui/app-shell.css');
  const root = document.getElementById('app');
  if (!root) return;
  render(
    <LocationProvider>
      {framed ? <div class="app-shell ui-app-shell"><main class="app-main"><Screen /></main></div> : <Screen />}
      <ToastHost />
      <AppConfirmHost />
    </LocationProvider>,
    root,
  );
  const win = window as unknown as { __CPS_READY?: boolean; __CPS_ERROR?: string };
  try {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (params.get('open') === '1') (document.querySelector('.d2-spons__more') as HTMLElement | null)?.click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    win.__CPS_READY = true;
  } catch (err) {
    win.__CPS_ERROR = err instanceof Error ? err.message : String(err);
  }
}
