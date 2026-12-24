// 狀態頁的查詢碼列＋複製。
import type { JSX } from 'preact';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { toast } from '@/ui/Toast';
import { formatCode } from '../lookup';

const K = 'account-deletion.code.';

export function StatusCode({ code }: { code: string }): JSX.Element {
  const t = useT();
  const shown = formatCode(code);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(shown);
      toast.show({ message: t(`${K}copied`), tone: 'success' });
    } catch {
      toast.show({ message: t(`${K}copyFailed`), tone: 'error' });
    }
  }
  return (
    <div class="ad-code">
      <div class="ad-code-row">
        <span class="ad-code-k">{t(`${K}label`)}</span>
        <span class="ad-code-v ad-mono">{shown}</span>
        <Button variant="secondary" size="sm" onClick={() => { void copy(); }}>{t(`${K}copy`)}</Button>
      </div>
      <p class="ad-code-hint">{t(`${K}hint`)}</p>
    </div>
  );
}
