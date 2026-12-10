// 圓形隊徽。正式圖只收本專案 Storage（預設 bucket 與上傳 bucket）下載網址；截圖可再收內嵌 PNG。
// 2026-11-27 顧問 §3.921：補上傳 bucket，原本只收預設 bucket，真實上傳的隊徽都被當成外部網址丟掉。
// 其他網址或載入失敗時退回隊名首字＋底色。
// 底色由 teamId 決定（crestIndex），同 id 永遠同色。不在這裡讀網路：呼叫端把 listEntriesForCrest 的結果傳進來。

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { FIREBASE_CONFIG } from '@/data/firebase-config';
import { crestIndex, crestInitial } from '../data/present';
import type { EntryDoc } from '../data/types';
import { subgroupMark } from './entry-name';

/** 上傳 bucket，與 src/data/storage.ts UPLOAD_STORAGE_BUCKET（去掉 gs://）相同；後端 CP_LOGO_BUCKETS 也收這個。測試會比對兩邊一致。 */
export const CREST_UPLOAD_BUCKET = 'fc-football-6c8dc-asia-east1';

function projectBuckets(): string[] {
  const defaultBucket = FIREBASE_CONFIG.storageBucket.trim().replace(/^gs:\/\//, '').replace(/\/+$/, '');
  return [...new Set([defaultBucket, CREST_UPLOAD_BUCKET])].filter((bucket) => bucket.length > 0);
}

/** 截圖假資料的小張 PNG。正式隊徽仍只走 Storage；SVG 與其他 data URI 不收。 */
const INLINE_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

export function isInlinePngCrest(value: string): boolean {
  const text = value.trim();
  return text.length <= 4096 && INLINE_PNG.test(text);
}

/**
 * 本專案 Storage 下載網址：主機 firebasestorage.googleapis.com，路徑 /v0/b/<bucket>/o/。
 * bucket 允許預設 bucket 與上傳 bucket。其他網址不收。
 */
export function isProjectStorageDownloadUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password || url.port) return false;
  if (url.hostname !== 'firebasestorage.googleapis.com') return false;
  const buckets = projectBuckets();
  if (buckets.length === 0) return false;
  return buckets.some((bucket) => {
    const prefixes = [`/v0/b/${bucket}/o/`, `/v0/b/${encodeURIComponent(bucket)}/o/`];
    return prefixes.some((prefix) => url.pathname.startsWith(prefix) && url.pathname.length > prefix.length);
  });
}

export const CREST_SIZES = [64, 48, 44, 32, 28, 24, 22, 20] as const;
export type CrestSize = (typeof CREST_SIZES)[number];

/**
 * 文字章的字級（新外觀第 1b 批）：比賽列 24→12、組別卡隊伍列 28→13、名單頁頭 48→19、第 3 批的 44→17。
 * 表外的尺寸照舊用 size × 0.48 四捨五入。
 */
const CREST_FONT: Partial<Record<CrestSize, number>> = { 48: 19, 44: 17, 28: 13, 24: 12 };

export function crestFontSize(size: CrestSize): number {
  return CREST_FONT[size] ?? Math.round(size * 0.48);
}

export function TeamCrest({
  teamId,
  name,
  teamLogo,
  size,
  subgroup,
}: {
  teamId: string;
  name: string;
  teamLogo: string | null;
  size: CrestSize;
  /** 小組隊的小組名：右上角加實心圓、寫小組名第一個字（站長 12-10）。俱樂部報名與舊報隊不給。 */
  subgroup?: string | null;
}): JSX.Element {
  const mark = subgroupMark(subgroup);
  const crest = <CrestFace teamId={teamId} name={name} teamLogo={teamLogo} size={size} />;
  if (!mark) return crest;
  // 圓的直徑約隊徽 0.58 倍（最小 14px），字級約直徑 0.72 倍；尺寸走行內樣式，CSS 只放位置與配色。
  const d = Math.max(14, Math.round(size * 0.58));
  return (
    <span class="cp3-cw">
      {crest}
      <b class="cp3-sg" aria-hidden="true" style={`width:${d}px;height:${d}px;line-height:${d}px;font-size:${Math.round(d * 0.72)}px`}>{mark}</b>
    </span>
  );
}

function CrestFace({
  teamId,
  name,
  teamLogo,
  size,
}: {
  teamId: string;
  name: string;
  teamLogo: string | null;
  size: CrestSize;
}): JSX.Element {
  const logo = teamLogo && isInlinePngCrest(teamLogo)
    ? teamLogo.trim()
    : teamLogo && isProjectStorageDownloadUrl(teamLogo)
      ? teamLogo
      : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [logo]);
  const style = `width:${size}px;height:${size}px`;
  if (logo && !failed) {
    return (
      <img
        class="cp3-crest"
        src={logo}
        alt=""
        loading="lazy"
        style={style}
        onError={() => setFailed(true)}
      />
    );
  }
  const index = crestIndex(teamId);
  return (
    <span
      class={`cp3-crest cp3-crest--txt cp3-crest--c${index}`}
      aria-hidden="true"
      style={`${style};font-size:${crestFontSize(size)}px`}
    >
      {crestInitial(name)}
    </span>
  );
}

/** 摘要的 h.id／a.id 是報名文件 id。對不到時用該 id 上色、用摘要隊名、沒有圖。 */
export function crestFromEntry(entryId: string, name: string, crests: readonly EntryDoc[]): {
  teamId: string;
  name: string;
  teamLogo: string | null;
  subgroupName?: string;
} {
  const found = crests.find((row) => row.id === entryId);
  return {
    teamId: found?.teamId || entryId,
    // 首字跟旁邊顯示的隊名一致；報隊資料只補隊徽圖片（截圖驗收：兩個來源名稱不一致時首字對不上）
    name: name || found?.name || '',
    teamLogo: found?.teamLogo ?? null,
    subgroupName: found?.subgroupName,
  };
}
