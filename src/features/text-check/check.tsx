// 公開文字送出前檢查的下載部分：呼叫伺服器、錯誤文字與樣式。只由 gate.ts 在開關開著時載入。
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { callFn } from '@/data/callables';
import type { CheckPublicTextKind } from '@/data/contract/callables';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';

import { FALLBACK_DICT, loadDict, loadedDict } from './dict';
import type { TextHoldCode } from './gate';
import './text-check.css';

function prepareDict(): void {
  loadDict(getCurrentLocale()).catch(() => undefined); // 顯示時會再試
}

export function warmPublicText(): void {
  prepareDict();
  callFn('checkPublicText', { warm: true }).catch(() => undefined);
}

/** 只有「檢查太頻繁」當成擋下；其他錯誤照丟，由 gate.ts 放行並回報。 */
export async function checkPublicText(kind: CheckPublicTextKind, texts: string[]): Promise<'pass' | TextHoldCode> {
  prepareDict();
  try {
    const res = await callFn('checkPublicText', { kind, texts });
    if (res?.ok === true) return 'pass';
    if (res?.ok === false) return res.code === 'CONTENT_REVISE' ? 'revise' : 'blocked';
  } catch (error) {
    if (String((error as { code?: unknown } | null)?.code).endsWith('resource-exhausted')) return 'rate';
    throw error;
  }
  throw new Error('unexpected response');
}

/** 字典還沒到先留一行空白；真的載不到才用繁中。 */
export function TextCheckNote({ id, code }: { id: string; code: TextHoldCode }): JSX.Element {
  useT();
  const locale = getCurrentLocale();
  const [, redraw] = useState(0);
  const [failed, setFailed] = useState<Locale | null>(null);

  useEffect(() => {
    let alive = true;
    loadDict(locale).then(
      () => { if (alive) redraw((n) => n + 1); },
      () => { if (alive) setFailed(locale); },
    );
    return () => { alive = false; };
  }, [locale]);

  const dict = loadedDict(locale) ?? (failed === locale ? FALLBACK_DICT : null);
  return <p class="text-check-note" id={id} role="alert">{dict ? dict[code] : '\u00a0'}</p>;
}
