// 記分接手離線截圖台（TAKEOVER-OFFLINE；只給本機截圖，不參與正式 build）。只畫正式 ScorePad＋假資料，不連 Firestore。
// ?screen=normal|waiting|grabbed、?theme=light|dark。接手動作永遠不結束，由截圖腳本點正式入口鈕與確認鈕進入送出中。
// waiting：離線中按接手。grabbed：按接手後本機先換手（入口鈕收起），再被別台搶走（入口鈕重出現）。
import { render } from 'preact';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import '../styles/tokens.css';
import '../styles/base.css';
import '@/features/competitions/competitions.css';
import '@/features/competitions/live/live.css';
import './cp-step4a-harness.css';
import { setLocale } from '@/i18n/i18n';
import { ScorePad } from '@/features/competitions/live/ScorePad';
import type { EntryDoc } from '@/features/competitions/data/types';
import { S4_SCENE_TAKEOVER } from '@/features/competitions/testing/step4-fixtures';

const SHOT_CREST = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAANElEQVR4nGNgoBDwFeehIdJU49ODSzV2PfhVo+shRjWKnhGpgeRgJSfiyEkauPTgU00MAADYspGlcL3zwAAAAABJRU5ErkJggg==';

function shotCrests(crests: readonly EntryDoc[]): EntryDoc[] {
  return crests.map((row) => (row.teamLogo ? { ...row, teamLogo: SHOT_CREST } : row));
}

const params = new URLSearchParams(location.search);
const screenName = params.get('screen') || 'normal';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', theme);

function Screen(): JSX.Element {
  const [offered, setOffered] = useState(true);
  const link = screenName === 'waiting' ? { ...S4_SCENE_TAKEOVER.link, online: false } : S4_SCENE_TAKEOVER.link;
  const onTakeover = (): Promise<never> => {
    if (screenName === 'grabbed') {
      setOffered(false);
      setTimeout(() => setOffered(true), 80);
    }
    return new Promise<never>(() => undefined);
  };
  return (
    <ScorePad
      {...S4_SCENE_TAKEOVER}
      link={link}
      takeoverOffered={offered}
      crests={shotCrests(S4_SCENE_TAKEOVER.crests)}
      onTakeover={onTakeover}
    />
  );
}

void start();

async function start(): Promise<void> {
  const win = window as unknown as { __TKO_READY?: boolean; __TKO_ERROR?: string };
  try {
    await setLocale('zh-TW');
    const root = document.getElementById('app');
    if (!root) throw new Error('沒有 #app');
    if (!['normal', 'waiting', 'grabbed'].includes(screenName)) throw new Error(`沒有這個 screen：${screenName}`);
    render(<Screen />, root);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    win.__TKO_READY = true;
  } catch (err) {
    win.__TKO_ERROR = err instanceof Error ? err.message : String(err);
  }
}
