// 首頁「帳號已刪除完成」卡片（延後 chunk；由 home 的 DeletionNoticeLoader 在未登入且本機有紀錄時載入）。
import '@/features/home/components/shortcut-home-card.css';
import './deletion-notice.css';
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ensureFeatureLocale, useT } from '@/i18n/i18n';
import { checkDeletionNotice, clearRecord, monthDay } from '../lookup';

const K = 'account-deletion.';

export default function DeletionNotice(): JSX.Element | null {
  const t = useT();
  const [completedAt, setCompletedAt] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const at = await checkDeletionNotice(Date.now());
      if (at === null || !(await ensureFeatureLocale('account-deletion').catch(() => false))) return;
      if (alive) setCompletedAt(at);
    })();
    return () => {
      alive = false;
    };
  }, []);
  if (completedAt === null) return null;
  return (
    <div class="home-shortcut-card home-deleted-card" role="status">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8" />
        <path d="M8 12.3l2.8 2.8L16 9.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span class="home-deleted-tx">
        <strong>{t(`${K}result.completedTitle`)}</strong>
        <span>{t(`${K}result.completedAt`, { date: monthDay(completedAt) })}</span>
      </span>
      <button
        type="button"
        class="home-shortcut-go"
        onClick={() => {
          clearRecord();
          setCompletedAt(null);
        }}
      >
        {t(`${K}notice.ok`)}
      </button>
    </div>
  );
}
