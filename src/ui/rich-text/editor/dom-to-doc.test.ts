// 編輯區 DOM ↔ RichDoc：往返不失真；不可信的 DOM（腳本、事件屬性、危險連結、外來樣式）一律不進文件。
import { describe, expect, it } from 'vitest';
import { checkRichDoc, type RichDoc } from '../model';
import { docToDom, domToDoc, normalizeMarks, SENTINEL, sentinelOf } from './dom-to-doc';

function root(html = ''): HTMLDivElement {
  const el = document.createElement('div');
  // 測試用：模擬瀏覽器或貼上塞進來的任意 DOM（正式程式碼不用 innerHTML）。
  el.innerHTML = html;
  return el;
}

const SAMPLE: RichDoc = {
  v: 1,
  blocks: [
    { k: 'h', s: [{ t: '報到與裝備 ⚽' }] },
    { k: 'li', s: [{ t: '開賽前 ' }, { t: '30 分鐘', b: 1, c: 'red' }, { t: ' 報到' }] },
    { k: 'li', s: [{ t: '鞋釘限 TF', bg: 'orange', i: 1 }, { t: '。' }] },
    { k: 'p', s: [{ t: '見 ' }, { t: '地圖', href: 'https://maps.google.com/' }, { t: ' 由 ' }, { club: 'tm_1', name: '藍鯨' }, { t: ' 主辦', sz: 's' }] },
    { k: 'p', s: [{ img: 'https://i.imgur.com/x.jpeg' }] },
  ],
};

describe('docToDom → domToDoc 往返', () => {
  it('文件原樣回來，且通過嚴格驗證', () => {
    const el = root();
    docToDom(el, SAMPLE, (u) => ({ word: '圖片', host: new URL(u).hostname }));
    expect(el.querySelector('script')).toBeNull();
    const back = domToDoc(el);
    expect(back).toEqual(SAMPLE);
    expect(checkRichDoc(back).ok).toBe(true);
  });
  it('空文件留一個空段落可打字；讀回是 null', () => {
    const el = root();
    docToDom(el, null, () => ({ word: '', host: '' }));
    expect(el.innerHTML).toBe('<p><br></p>');
    expect(domToDoc(el)).toBeNull();
  });
});

describe('domToDoc 只認白名單', () => {
  it('腳本、樣式、iframe、圖片標籤與事件屬性都不進文件', () => {
    const el = root('<p onclick="x()">安全<script>alert(1)</script><style>p{}</style><iframe src="https://a.com"></iframe><img src="https://a.com/x.png" onerror="x()">文字</p>');
    expect(domToDoc(el)).toEqual({ v: 1, blocks: [{ k: 'p', s: [{ t: '安全文字' }] }] });
  });
  it('危險連結只留文字；合格連結正規化', () => {
    const el = root('<p><a href="javascript:alert(1)">壞</a><a href="http://a.com">舊</a><a href="https://A.com/x">好</a></p>');
    expect(domToDoc(el)?.blocks[0]?.s).toEqual([{ t: '壞舊' }, { t: '好', href: 'https://a.com/x' }]);
  });
  it('外來的 style、class、color 不算格式；只有 data-rt-* 與 b／i／strong／em', () => {
    const el = root('<p><span style="color:red" class="rt-c-red">不算</span><strong>粗</strong><em>斜</em><span data-rt-c="blue">藍</span><span data-rt-c="#123">假色</span></p>');
    expect(domToDoc(el)?.blocks[0]?.s).toEqual([{ t: '不算' }, { t: '粗', b: 1 }, { t: '斜', i: 1 }, { t: '藍', c: 'blue' }, { t: '假色' }]);
  });
  it('<br> 與 div 拆段、h1～h6 變小標、ol 也當清單', () => {
    const el = root('<div>一<br>二</div><h1>標題</h1><ol><li>甲</li><li>乙</li></ol>');
    expect(domToDoc(el)?.blocks).toEqual([
      { k: 'p', s: [{ t: '一' }] },
      { k: 'p', s: [{ t: '二' }] },
      { k: 'h', s: [{ t: '標題' }] },
      { k: 'li', s: [{ t: '甲' }] },
      { k: 'li', s: [{ t: '乙' }] },
    ]);
  });
  it('俱樂部與圖片方塊照 data 屬性讀；圖片自成一段', () => {
    const el = root('<p>由 <span data-rt-club="tm_9" data-rt-name="海風">@海風</span> 主辦<span data-rt-img="https://i.imgur.com/a.png">i.imgur.com</span>後文</p>');
    expect(domToDoc(el)?.blocks).toEqual([
      { k: 'p', s: [{ t: '由 ' }, { club: 'tm_9', name: '海風' }, { t: ' 主辦' }] },
      { k: 'p', s: [{ img: 'https://i.imgur.com/a.png' }] },
      { k: 'p', s: [{ t: '後文' }] },
    ]);
  });
  it('相鄰同格式的字併成一段；組合 emoji 保留', () => {
    const fam = ['\u{1F468}', '\u{1F469}', '\u{1F467}'].join(String.fromCodePoint(0x200d));
    const el = root(`<p><b>a</b><b>b</b> ${fam}</p>`);
    expect(domToDoc(el)?.blocks[0]?.s).toEqual([{ t: 'ab', b: 1 }, { t: ` ${fam}` }]);
  });
});

describe('normalizeMarks：execCommand 的產物換成標記', () => {
  it('<font color=哨兵> 變字色，<font size> 變字級，背景色 style 變底色', () => {
    const el = root(`<p><font color="${SENTINEL.red}">紅</font><font size="5">大</font><span style="background-color: rgb(254, 1, 2);">橘底</span><font color="#ff0000">非哨兵</font></p>`);
    normalizeMarks(el);
    expect(el.querySelector('font')).toBeNull();
    expect(el.querySelector('[style]')).toBeNull();
    expect(domToDoc(el)?.blocks[0]?.s).toEqual([{ t: '紅', c: 'red' }, { t: '大', sz: 'l' }, { t: '橘底', bg: 'orange' }, { t: '非哨兵' }]);
  });
  it('sentinelOf 認得 hex 與 rgb 兩種寫法', () => {
    expect(sentinelOf('#FE0104')).toBe('blue');
    expect(sentinelOf('rgb(254, 1, 6)')).toBe('none');
    expect(sentinelOf('#000000')).toBeNull();
  });
});

describe('審查修正：常見排版要能通過嚴格驗證', () => {
  it('兩段不同格式中間只隔一個空白：空白併進相鄰文字，整份合格', () => {
    const doc = domToDoc(root('<p><b>粗</b> <i>斜</i></p>'));
    expect(doc).toEqual({ v: 1, blocks: [{ k: 'p', s: [{ t: '粗 ', b: 1 }, { t: '斜', i: 1 }] }] });
    expect(checkRichDoc(doc).ok).toBe(true);
  });

  it('段首是只有空白的格式文字：併進下一段文字後再去掉段首空白', () => {
    const doc = domToDoc(root('<p><b> </b><i>斜</i></p>'));
    expect(doc).toEqual({ v: 1, blocks: [{ k: 'p', s: [{ t: '斜', i: 1 }] }] });
  });

  it('單段超過 2,000 字：照碼位切成多段同格式文字（emoji 不被切斷），整份合格', () => {
    const text = `${'字'.repeat(1999)}😀${'尾'.repeat(500)}`;
    const doc = domToDoc(root(`<p><b>${text}</b></p>`));
    const spans = doc?.blocks[0]?.s ?? [];
    expect(spans).toHaveLength(2);
    expect(spans.every((s) => 't' in s && s.b === 1)).toBe(true);
    expect(spans.map((s) => ('t' in s ? s.t : '')).join('')).toBe(text);
    expect(checkRichDoc(doc).ok).toBe(true);
  });

  it('svg、math 裡的東西整個略過', () => {
    const doc = domToDoc(root('<p>甲<svg><text>SVGTEXT</text><a href="https://a.com">L</a></svg><math><mi>x</mi></math>乙</p>'));
    expect(doc).toEqual({ v: 1, blocks: [{ k: 'p', s: [{ t: '甲乙' }] }] });
  });

  it('清單項目裡斷行：後面的字仍是清單項目', () => {
    expect(domToDoc(root('<ul><li>a<br>b</li></ul>'))).toEqual({ v: 1, blocks: [{ k: 'li', s: [{ t: 'a' }] }, { k: 'li', s: [{ t: 'b' }] }] });
  });

  it('新底色寫在原本就有底色標記的元素上：「無」清得掉，換色不留舊 class', () => {
    const el = root(`<p><span data-rt-bg="red" class="rt-bg rt-bg-red" style="background-color: ${SENTINEL.none}">x</span>y</p>`);
    normalizeMarks(el);
    expect(el.querySelector('[data-rt-bg]')).toBeNull();
    expect(domToDoc(el)).toEqual({ v: 1, blocks: [{ k: 'p', s: [{ t: 'xy' }] }] });
    const el2 = root(`<p><span data-rt-bg="red" class="rt-bg rt-bg-red" style="background-color: ${SENTINEL.blue}">x</span></p>`);
    normalizeMarks(el2);
    const span = el2.querySelector('span');
    expect(span?.getAttribute('data-rt-bg')).toBe('blue');
    expect(span?.className).toBe('rt-bg rt-bg-blue');
  });
});

describe('小修', () => {
  it('長文字切段不切斷組合 emoji，接回原文且合格', () => {
    const text = `${'字'.repeat(1999)}👨‍👩‍👧尾`;
    const doc = domToDoc(root(`<p><b>${text}</b></p>`));
    const spans = doc?.blocks[0]?.s ?? [];
    const parts = spans.map((s) => ('t' in s ? s.t : ''));
    expect(parts.join('')).toBe(text);
    expect(parts.every((s) => !s.startsWith('\u200d') && !s.endsWith('\u200d'))).toBe(true);
    expect(checkRichDoc(doc).ok).toBe(true);
  });

  it('空白要留給下一段文字時，前一段有連結就不併進前一段', () => {
    const doc = domToDoc(root('<p><a href="https://a.com">連</a> <b>粗</b></p>'));
    expect(doc?.blocks[0]?.s).toEqual([{ t: '連', href: 'https://a.com/' }, { t: ' 粗', b: 1 }]);
  });
});

describe('瀏覽器改寫的顏色（切換清單、跳出清單時）', () => {
  it('<font color> 與 style 顏色對得上色盤實際色就換回標記，對不上就拿掉', () => {
    const style = document.createElement('style');
    style.textContent = '.rt-c-red { color: #dc2626; } .rt-bg-orange { background-color: #ffedd5; }';
    document.head.appendChild(style);
    try {
      const el = root('<ul><li><font color="#dc2626"><span style="caret-color: rgb(220, 38, 38);">清單項</span></font></li></ul><p><font color="#123456">怪色</font><span style="background-color: rgb(255, 237, 213)">底</span></p>');
      document.body.appendChild(el);
      normalizeMarks(el);
      expect(el.querySelector('font')).toBeNull();
      expect(el.querySelector('[style]')).toBeNull();
      expect(domToDoc(el)?.blocks).toEqual([
        { k: 'li', s: [{ t: '清單項', c: 'red' }] },
        { k: 'p', s: [{ t: '怪色' }, { t: '底', bg: 'orange' }] },
      ]);
      el.remove();
    } finally {
      style.remove();
    }
  });
});
