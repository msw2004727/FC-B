import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 站長 11-30 iPhone Safari：建立活動「活動時間」欄撐出琥珀必填區、開始／結束不等寬。
// 根因：activity.css ≤640 把 .ce-time-row 蓋成一欄 1fr，第二欄變隱含 auto 欄、跟著 date／time 框內在寬走。
// jsdom 不套 CSS，這裡靜態守住表單專用檔在 ≤640 明確給兩條 minmax(0,1fr)，並把輸入框鎖在欄內（12-01 起改平面外觀、不限寬）。
function mediaBlock(css: string, query: string): string {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const start = noComments.indexOf(`@media ${query}`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = noComments.indexOf('{', start); i < noComments.length; i++) {
    if (noComments[i] === '{') depth++;
    else if (noComments[i] === '}' && --depth === 0) return noComments.slice(start, i + 1);
  }
  return '';
}

function ruleBody(block: string, selector: string): string {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    if (m[1]!.split(',').map((s) => s.trim()).includes(selector)) return m[2]!;
  }
  return '';
}

describe('建立活動表單手機版活動時間欄', () => {
  const css = readFileSync(resolve('src/features/events/components/event-form/event-form-layout.css'), 'utf8');
  const mobile = mediaBlock(css, '(max-width: 640px)');
  const scope = '.legacy-ui #create-event-modal.ce-v2-enabled .ce-form-v2';

  it('≤640 時間列明確兩條等寬 minmax(0,1fr)，日期整列、開始｜結束各一欄', () => {
    const body = ruleBody(mobile, `${scope} .ce-time-row`);
    expect(body).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)\s*;/);
    expect(body).toMatch(/grid-template-areas:\s*"date date"\s*"start end"\s*;/);
  });

  // 站長 12-01 iPhone：上一版只在 ≤640 鎖 width／min-width，iOS 原生外觀的 date／time 欄仍多出左右內距、超出格子。
  // 改成不限寬度、平面外觀（appearance:none）；放在 @media 外，iPad 也吃得到。
  it('時間列與開放報名列的輸入框改平面外觀並鎖在欄內（不限螢幕寬）', () => {
    const top = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(mobile, '');
    for (const sel of [`${scope} .ce-time-row input`, `${scope} .ce-reg-open-row input`]) {
      const body = ruleBody(top, sel);
      expect(body, sel).toMatch(/-webkit-appearance:\s*none\s*;/);
      expect(body, sel).toMatch(/(?:^|[\s;])appearance:\s*none\s*;/);
      expect(body, sel).toMatch(/(?:^|[\s;])width:\s*100%/);
      expect(body, sel).toMatch(/max-width:\s*100%/);
      expect(body, sel).toMatch(/min-width:\s*0\s*;/);
      expect(body, sel).toMatch(/box-sizing:\s*border-box/);
    }
  });

  it('線上支付卡在外面的兩欄區佔整列（半寬會讓標籤、說明鈕與開關疊在一起）', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(ruleBody(plain, '.legacy-ui #create-event-modal.ce-v2-enabled .ce-pay-teaser')).toMatch(/grid-column:\s*1 \/ -1/);
  });

  // 測試同步更新（站長 12-30）：委託人移到收折外的卡片，搜尋結果一樣要能超出卡片下緣。
  it('外面的卡片不裁切內容（委託人搜尋結果要能超出卡片下緣）', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const sel of ['.ce-open-cards', '.ce-open-card']) {
      expect(ruleBody(plain, `.legacy-ui #create-event-modal.ce-v2-enabled ${sel}`), sel).not.toMatch(/overflow/);
    }
  });

  it('未選時提示字不吃點擊（點到的是原生欄位），空值且未聚焦才顯示', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const hint = ruleBody(plain, `${scope} .ce-time-hint`);
    expect(hint).toMatch(/pointer-events:\s*none/);
    expect(hint).toMatch(/display:\s*none/);
    expect(hint).toMatch(/white-space:\s*nowrap/);
    expect(ruleBody(plain, `${scope} .ce-time-box[data-empty="true"]:not(:focus-within) .ce-time-hint`)).toMatch(/display:\s*flex/);
  });
});
