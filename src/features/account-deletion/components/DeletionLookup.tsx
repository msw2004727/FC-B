// 未登入的刪除帳號頁：「已經送出申請？」用查詢碼看結果。
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';
import { forgetCode, lookupStatus, monthDay, normalizeCode, type LookupResult } from '../lookup';

/** 公開說明頁 account-deletion.html 現有的電子郵件。 */
const CONTACT_EMAIL = 'msw741121@toosterx.com';
const K = 'account-deletion.';

function ResultBox({ result }: { result: LookupResult }): JSX.Element {
  const t = useT();
  let title: string;
  let body = '';
  switch (result.kind) {
    case 'completed':
      title = t(`${K}result.completedTitle`);
      body = `${t(`${K}result.completedAt`, { date: monthDay(result.at) })}\n${t(`${K}result.ongoing`)}`;
      break;
    case 'pending':
      title = t(`${K}result.pendingTitle`);
      body = t(`${K}result.dueBy`, { date: monthDay(result.at) });
      break;
    case 'overdue':
      title = t(`${K}result.pendingTitle`);
      body = `${t(`${K}result.overdue`)}\n${CONTACT_EMAIL}`;
      break;
    case 'notFound':
      title = t(`${K}result.notFoundTitle`);
      body = t(`${K}result.notFoundBody`);
      break;
    case 'rateLimited':
      title = t(`${K}result.rateLimited`);
      break;
    default:
      title = t(`${K}err.network`);
  }
  return (
    <div class={`ad-result ad-result--${result.kind}`} role="status">
      <strong>{title}</strong>
      {body ? <span>{body}</span> : null}
    </div>
  );
}

export function DeletionLookup(): JSX.Element {
  const t = useT();
  const [value, setValue] = useState('');
  const [result, setResult] = useState<LookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const rootRef = useRef<HTMLElement>(null);
  const goRef = useRef<HTMLDivElement>(null);

  // 結果出現在輸入框上方會把按鈕往下推；小螢幕被底部導覽擋到時，捲到剛好完整露出（scroll-margin 在 CSS）。
  useEffect(() => {
    if (result) goRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [result]);

  async function submit(): Promise<void> {
    if (busyRef.current) return;
    if (!value.trim()) {
      rootRef.current?.querySelector('input')?.focus();
      return;
    }
    const code = normalizeCode(value);
    // 格式不對（含案號）不呼叫後端，回覆和查不到相同。
    if (!code) {
      setResult({ kind: 'notFound' });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setResult(null);
    const next = await lookupStatus(code, Date.now());
    if (next.kind === 'notFound') forgetCode(code, Date.now());
    busyRef.current = false;
    setResult(next);
    setBusy(false);
  }

  return (
    <section
      ref={rootRef}
      class="ad-block ad-lookup"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <h3 class="ad-lookup-title">{t(`${K}lookup.title`)}</h3>
      {result ? <ResultBox result={result} /> : null}
      <Input label={t(`${K}code.label`)} value={value} onValueChange={setValue} autoComplete="off" />
      <div ref={goRef} class="ad-lookup-go">
        <Button variant="secondary" class="ad-full" loading={busy} onClick={() => { void submit(); }}>{t(`${K}lookup.submit`)}</Button>
      </div>
    </section>
  );
}
