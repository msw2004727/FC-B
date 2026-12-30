import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { useLayoutEffect } from 'preact/hooks';
import type { BannerDoc } from '../../data/banners';
import { _resetOpenExternalForTest, _setLocationAssignForTest } from '@/core/open-external';
import { HomeBannerCarousel } from './HomeBannerCarousel';

// T-042 橫幅圖「畫面」回到原本（a924c7b）的 slide inline background-image，不用 <img> 當畫面，載入失敗也維持原本畫面。
// - 圖片由 `new Image()` 載（先載到才設背景圖）；第一張一掛載就載，其餘只在目前這張有結果之後才載下一張；
// - 提早高優先權下載：第一張動態加 <link rel="preload" as="image" fetchpriority="high">，href 與背景圖用同一個網址字串；
// - 成功／失敗／逾時分開：成功與逾時設背景圖、失敗不設（壞網址的背景圖本來就什麼都不畫，只剩暗色遮罩），三者都取消壓暗；
// - 載入工作有生命週期（退修 8）：卸載、網址離開清單時作廢，之後才回來的 onload／onerror／decode／逾時都不得寫共用紀錄或本地狀態；
//   共用紀錄命中時要把本地狀態同步成 loaded。
// 模組內有「已載入成功」的快取（切頁回來略過淡入、不重載），所以每個案例用不同的圖片網址。

const noop = (): void => undefined;
const props = { onOpenNearbyMap: noop, onOpenSearchModal: noop, onOpenCreateEvent: noop, canCreate: false };

let seq = 0;
function urls(count: number): string[] {
  seq += 1;
  return Array.from({ length: count }, (_, i) => `https://img.example/${seq}/${i + 1}.webp`);
}

function banner(id: string, image: string, extra: Partial<BannerDoc> = {}): BannerDoc {
  return { id, _docId: id, status: 'active', title: id, image, ...extra };
}

function carousel(banners: BannerDoc[]): preact.JSX.Element {
  return <HomeBannerCarousel banners={banners} {...props} />;
}

function renderCarousel(banners: BannerDoc[]): { container: HTMLElement; unmount: () => void; rerender: (b: BannerDoc[]) => void } {
  const view = render(carousel(banners));
  return {
    container: view.container as HTMLElement,
    unmount: view.unmount,
    rerender: (next) => view.rerender(carousel(next)),
  };
}

function slides(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('#banner-track .banner-slide'));
}
const stateOf = (slide: HTMLElement | undefined): string | null => (slide as HTMLElement).getAttribute('data-banner-load-state');
/** jsdom 讀回的 style 是序列化後的樣子（多空白、center → center center），所以期望值也先經過同一個序列化再比。 */
function norm(css: string): string {
  const el = document.createElement('div');
  el.style.cssText = css;
  return el.getAttribute('style') ?? '';
}
/** 只看外觀：拿掉每張自己的位置（transform），其餘樣式逐字比對。 */
const lookOf = (el: HTMLElement | undefined): string => {
  const copy = (el as HTMLElement).cloneNode() as HTMLElement;
  copy.style.transform = '';
  return copy.getAttribute('style') ?? '';
};
const bgOf = (u: string): string => norm(`background-image:url("${u}");background-size:cover;background-position:center;`);
const preloadLinks = (): HTMLLinkElement[] =>
  Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"]'));

/** 替身：每個 `new Image()` 都記下網址與回呼；測試用 load()／fail() 手動結算（回呼即使在作廢之後仍保留，用來模擬「晚到的事件」）。 */
const requested: string[] = [];
const instances: FakeImage[] = [];
const decodeCalls: Array<{ url: string; resolve: () => void; reject: (e?: unknown) => void }> = [];
class FakeImage {
  decoding = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  url = '';
  set src(value: string) {
    this.url = value;
    requested.push(value);
    instances.push(this);
  }
}
function installDecode(): void {
  (FakeImage.prototype as unknown as { decode: () => Promise<void> }).decode = function decode(this: FakeImage): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      decodeCalls.push({ url: this.url, resolve, reject });
    });
  };
}
const imagesFor = (u: string): FakeImage[] => instances.filter((i) => i.url === u);
async function load(u: string, n = 0): Promise<void> {
  await act(async () => {
    (imagesFor(u)[n] as FakeImage).onload?.();
  });
}
async function fail(u: string, n = 0): Promise<void> {
  await act(async () => {
    (imagesFor(u)[n] as FakeImage).onerror?.();
  });
}
/** 完成訊號：讓目前已排入的 Promise 工作（含 decode 的 then 與 Preact 的重繪）跑完——只保證這一刻之前排入的，不含之後才排入的。 */
const flush = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  requested.length = 0;
  instances.length = 0;
  decodeCalls.length = 0;
  vi.stubGlobal('Image', FakeImage);
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (FakeImage.prototype as { decode?: unknown }).decode;
  for (const link of preloadLinks()) link.remove();
});

describe('HomeBannerCarousel 我要開團按下後轉圈（站長 12-01 方案甲）', () => {
  it('createBusy：加號換成轉圈、帶 aria-busy；平常沒有 aria-busy、是加號', () => {
    const [image] = urls(1) as [string];
    const list = [banner('b1', image)];
    const view = render(<HomeBannerCarousel {...props} canCreate banners={list} />);
    const button = view.container.querySelector('.banner-create-event-btn') as HTMLButtonElement;
    expect(button.getAttribute('aria-busy')).toBeNull();
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.querySelector('.busy-spinner')).toBeNull();

    view.rerender(<HomeBannerCarousel {...props} canCreate createBusy banners={list} />);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.querySelector('.busy-spinner')?.getAttribute('aria-hidden')).toBe('true');
    expect(button.querySelector('svg')).toBeNull();
    expect(button.textContent).toContain('我要開團');
  });
});

describe('HomeBannerCarousel 本站活動頁', () => {
  it('輪播連本站活動頁：點擊整頁過去，不開外連視窗', () => {
    const assign = vi.fn();
    _setLocationAssignForTest(assign);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const [image] = urls(1) as [string];
      const href = `${location.origin}/events/ce_1`;
      const { container } = renderCarousel([banner('local', image, { linkUrl: href })]);
      fireEvent.click(container.querySelector('#banner-track .banner-slide') as HTMLElement);
      expect(assign).toHaveBeenCalledWith(href);
      expect(open).not.toHaveBeenCalled();
    } finally {
      _resetOpenExternalForTest();
      open.mockRestore();
    }
  });
});

describe('HomeBannerCarousel 載入策略', () => {
  it('第一張一掛載就載、其餘不載；目前這張載好後只載下一張，第三張不動；重新渲染不重複載', async () => {
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2), banner('c', u3)]);

    await advance(1000);
    expect(requested).toEqual([u1]);

    await load(u1);
    expect(requested).toEqual([u1, u2]);

    // 第二張自己的逾時（3500 ms）到了、狀態改變使效果重跑，同一個網址也不會再載第二次（仍在第一次自動輪播的 8 秒之前）
    await advance(5000);
    expect(stateOf(slides(container)[1])).toBe('timeout');
    expect(requested).toEqual([u1, u2]);
  });

  it('慢網路：第一張逾時（1800 ms）只是取消壓暗並設背景圖、不算載好——圖片可能還在下載，這時不載下一張（不跟它搶頻寬）；載好後才載', async () => {
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2), banner('c', u3)]);

    await advance(1799);
    expect(stateOf(slides(container)[0])).toBe('loading');
    await advance(5201); // 到 7000 ms：仍在第一次自動輪播（8 秒）之前，目前還是第一張
    const first = slides(container)[0] as HTMLElement;
    expect(stateOf(first)).toBe('timeout');
    expect(first.classList.contains('banner-slide--loading')).toBe(false);
    expect(lookOf(first)).toBe(bgOf(u1)); // 逾時後直接設背景圖（邊載邊顯示），和原本一致
    expect(requested).toEqual([u1]);

    await load(u1);
    expect(stateOf(first)).toBe('done');
    expect(requested).toEqual([u1, u2]);
  });

  it('自動輪播逐次推進（每次都等該次的 effect 跑完再看請求）：輪到哪一張才載哪一張；首圖逾時不會偷偷預取', async () => {
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2), banner('c', u3)]);
    const at = (): string[] => slides(container).map((x) => x.style.transform);

    await advance(7000);
    expect(stateOf(slides(container)[0])).toBe('timeout');
    expect(requested).toEqual([u1]); // 第一次輪播之前：首圖逾時不觸發下一張

    await advance(1000); // 8000 ms：輪播到第 2 張
    expect(at()).toEqual(['translateX(-100%)', 'translateX(-100%)', 'translateX(-100%)']);
    expect(requested).toEqual([u1, u2]);

    await advance(8000); // 16000 ms：輪播到第 3 張
    expect(at()).toEqual(['translateX(-200%)', 'translateX(-200%)', 'translateX(-200%)']);
    expect(requested).toEqual([u1, u2, u3]);

    await advance(8000); // 24000 ms：往同方向接回第 1 張（第 1 張被擺到第 4 個位置），沒有新的請求
    expect(at()[0]).toBe('translateX(0%)');
    expect(requested).toEqual([u1, u2, u3]);
  });

  it('逾時計時在「開始載那一張」時才啟動，不是掛載時就替每一張排計時：還沒開始載的張不會被標成逾時、也不會偷偷設背景圖', async () => {
    const [u1, u2] = urls(2) as [string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2)]);
    // 7 秒：第一張（1800 ms）早已逾時，但還沒到 8 秒的自動輪播，目前仍是第一張
    await advance(7000);
    // 第一張逾時了，第二張還沒開始載（第一張沒有結果）
    expect(stateOf(slides(container)[0])).toBe('timeout');
    expect(requested).toEqual([u1]);
    const second = slides(container)[1] as HTMLElement;
    expect(stateOf(second)).toBe('loading');
    expect(lookOf(second)).toBe('');
  });

  it('第一張載入失敗也算有結果：照常載下一張', async () => {
    const [u1, u2] = urls(2) as [string, string];
    renderCarousel([banner('a', u1), banner('b', u2)]);
    await fail(u1);
    expect(requested).toEqual([u1, u2]);
  });

  it('點圓點直接跳到某張：只載那一張（第一張已經在載）', async () => {
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2), banner('c', u3)]);
    await act(async () => {
      fireEvent.click(container.querySelectorAll('#banner-dots .banner-dot')[2] as HTMLElement);
    });
    expect(requested).toEqual([u1, u3]);
  });

  it('畫面不是 <img>：沒有任何 <img> 元素', () => {
    const [u1, u2] = urls(2) as [string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2)]);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('HomeBannerCarousel 載入結果與畫面（與原本相同）', () => {
  it('載入中壓暗（無背景圖）；載入成功後取消壓暗、設 inline background-image（逐字與原本相同）；切頁回來略過淡入且不重載', async () => {
    const [u1] = urls(1) as [string];
    const first = renderCarousel([banner('a', u1)]);
    let slide = slides(first.container)[0] as HTMLElement;
    expect(stateOf(slide)).toBe('loading');
    expect(slide.classList.contains('banner-slide--loading')).toBe(true);
    expect(lookOf(slide)).toBe('');

    await load(u1);
    slide = slides(first.container)[0] as HTMLElement;
    expect(stateOf(slide)).toBe('done');
    expect(slide.className).toBe('banner-slide');
    expect(lookOf(slide)).toBe(bgOf(u1));
    cleanup();

    // 紀錄語意：「這次開啟期間曾載入成功」→ 重新進來直接 done、不重載；之後網址是否失效不偵測（原本也沒有）
    const again = renderCarousel([banner('a', u1)]);
    slide = slides(again.container)[0] as HTMLElement;
    expect(stateOf(slide)).toBe('done');
    expect(lookOf(slide)).toBe(bgOf(u1));
    await flush();
    expect(requested).toEqual([u1]);
  });

  it('有連結：cursor:pointer 接在背景圖之後（和原本的字串順序相同）', async () => {
    const [u1] = urls(1) as [string];
    const { container } = renderCarousel([banner('a', u1, { linkUrl: 'https://example.com/go' })]);
    expect(lookOf(slides(container)[0])).toBe(norm('cursor:pointer;'));
    await load(u1);
    expect(lookOf(slides(container)[0])).toBe(norm(`background-image:url("${u1}");background-size:cover;background-position:center;cursor:pointer;`));
  });

  it('圖片載入失敗：維持原本畫面——取消壓暗、沒有新的佔位樣式（沒有漸層、底色、文字、子元素），只剩暗色遮罩透出頁面底色；之後重新進來會重新嘗試', async () => {
    const [u1] = urls(1) as [string];
    const first = renderCarousel([
      banner('a', u1, { gradient: 'linear-gradient(135deg, #0d9488, #1e3a8a)' }),
    ]);

    await fail(u1);
    const slide = slides(first.container)[0] as HTMLElement;
    expect(stateOf(slide)).toBe('failed');
    expect(slide.className).toBe('banner-slide'); // 沒有 --loading（不壓暗）、沒有 --failed 之類的新 class
    expect(lookOf(slide)).toBe(''); // 沒有新的漸層／--bg-elevated 底色；壞網址的背景圖本來就什麼都不畫
    expect(slide.children).toHaveLength(0);
    expect(slide.textContent).toBe('');
    expect(first.container.querySelector('img')).toBeNull();
    cleanup();

    // 失敗不進「已載入」快取：重新進來又是載入中（重新嘗試一次；每次進來只結算一次，不是重試迴圈）。
    const again = renderCarousel([banner('a', u1)]);
    expect(stateOf(slides(again.container)[0])).toBe('loading');
  });

  it('失敗只結算一次、不重試：失敗之後經過很久也沒有再載同一個網址', async () => {
    const [u1] = urls(1) as [string];
    renderCarousel([banner('a', u1)]);
    await fail(u1);
    await advance(60_000);
    expect(requested).toEqual([u1]);
  });

  it('decode 被 reject（且 load 事件沒先到）也算失敗；load 先到就是成功、之後 decode 的 reject 不再改變結果（和原本相同：誰先到誰算，不等 decode）', async () => {
    installDecode();
    const [u1, u2] = urls(2) as [string, string];
    const a = renderCarousel([banner('a', u1)]);
    decodeCalls.find((c) => c.url === u1)?.reject(new Error('EncodingError'));
    await flush();
    expect(stateOf(slides(a.container)[0])).toBe('failed');
    cleanup();

    const b = renderCarousel([banner('b', u2)]);
    await load(u2); // load 先到：成功
    decodeCalls.find((c) => c.url === u2)?.reject(new Error('EncodingError'));
    await flush();
    expect(stateOf(slides(b.container)[0])).toBe('done');
  });

  it('decode 成功也算載入成功（load 事件還沒到時）', async () => {
    installDecode();
    const [u1] = urls(1) as [string];
    const { container } = renderCarousel([banner('a', u1)]);
    decodeCalls.find((c) => c.url === u1)?.resolve();
    await flush();
    expect(stateOf(slides(container)[0])).toBe('done');
  });

  it('逾時後圖片才載完：由 timeout 轉成 done；逾時後才失敗：由 timeout 轉成 failed（不再設背景圖）', async () => {
    const [u1, u2] = urls(2) as [string, string];
    const ok = renderCarousel([banner('a', u1)]);
    await advance(2000);
    expect(stateOf(slides(ok.container)[0])).toBe('timeout');
    await load(u1);
    expect(stateOf(slides(ok.container)[0])).toBe('done');
    cleanup();

    const bad = renderCarousel([banner('b', u2)]);
    await advance(2000);
    expect(lookOf(slides(bad.container)[0])).toBe(bgOf(u2));
    await fail(u2);
    const slide = slides(bad.container)[0] as HTMLElement;
    expect(stateOf(slide)).toBe('failed');
    expect(lookOf(slide)).toBe('');
  });

  it('網址含引號或反斜線時：preload 的 href 與 data-bg-src 都是原字串（背景圖的 CSS 跳脫沿用原本的運算式，解析後同一個網址；jsdom 無法往返解析跳脫後的 CSS，所以這裡只驗證 href）', async () => {
    const odd = 'https://img.example/odd/a"b\\c.webp';
    const { container } = renderCarousel([banner('a', odd)]);
    await load(odd);
    expect(stateOf(slides(container)[0])).toBe('done');
    expect(slides(container)[0]?.getAttribute('data-bg-src')).toBe(odd);
    expect(requested).toEqual([odd]);
    expect(preloadLinks().map((l) => l.getAttribute('href'))).toEqual([odd]);
  });

  it('底色漸層不合格（url、分號等）就用預設底色，不寫進 style（沒有圖片的橫幅）', () => {
    const evil = 'linear-gradient(red, blue); background-image:url(https://evil.example/x.png)';
    const plain = renderCarousel([banner('p', '', { gradient: evil })]);
    const style = lookOf((slides(plain.container)[0] as HTMLElement));
    expect(style).toContain('var(--bg-elevated)');
    expect(style).not.toContain('evil.example');
  });

  it('「已載入成功」的紀錄有上限（100 筆）：超過時丟掉最舊的（下次進來重做淡入），最新的仍在', async () => {
    const all = urls(105);
    for (const u of all) {
      renderCarousel([banner('cap', u)]);
      await load(u);
      cleanup();
    }
    const stateFor = (u: string): string | null => {
      const { container } = renderCarousel([banner('cap', u)]);
      const state = stateOf(slides(container)[0]);
      cleanup();
      return state;
    };
    expect(stateFor(all[0] as string), '最舊的（第 1 筆）被丟掉').toBe('loading');
    expect(stateFor(all[4] as string), '第 5 筆也被丟掉（105 − 100）').toBe('loading');
    expect(stateFor(all[5] as string), '第 6 筆還在').toBe('done');
    expect(stateFor(all[104] as string), '最新的還在').toBe('done');
  });
});

describe('HomeBannerCarousel 載入工作的生命週期（退修 8）', () => {
  it('卸載後才回來的 onload：不寫共用紀錄、不改畫面；新的畫面自己重新載（共用紀錄沒被污染），載好才是 done', async () => {
    const [u1] = urls(1) as [string];
    const first = renderCarousel([banner('a', u1)]);
    expect(requested).toEqual([u1]);
    first.unmount();

    await act(async () => {
      (imagesFor(u1)[0] as FakeImage).onload?.(); // 舊工作晚到的 onload
    });
    const second = renderCarousel([banner('a', u1)]);
    expect(stateOf(slides(second.container)[0])).toBe('loading'); // 共用紀錄沒有被舊工作寫入
    expect(requested).toEqual([u1, u1]); // 新畫面自己開了新的載入工作

    await load(u1, 1);
    expect(stateOf(slides(second.container)[0])).toBe('done');
  });

  it('卸載後才回來的 decode：resolve 不寫共用紀錄、reject 不誤判失敗', async () => {
    installDecode();
    for (const oldResult of ['resolve', 'reject'] as const) {
      cleanup();
      decodeCalls.length = 0;
      const [u] = urls(1) as [string];
      const first = renderCarousel([banner('a', u)]);
      first.unmount();
      const call = decodeCalls.find((c) => c.url === u);
      if (oldResult === 'resolve') call?.resolve();
      else call?.reject(new Error('EncodingError'));
      await flush();

      const second = renderCarousel([banner('a', u)]);
      expect(stateOf(slides(second.container)[0]), `舊工作 ${oldResult}`).toBe('loading');
      expect(imagesFor(u)).toHaveLength(2);
    }
  });

  it('卸載時清掉逾時計時：沒有留下任何計時器', async () => {
    const [u1, u2] = urls(2) as [string, string];
    const view = renderCarousel([banner('a', u1), banner('b', u2)]);
    await flush();
    expect(vi.getTimerCount()).toBeGreaterThan(0); // 第一張的逾時、自動輪播
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('時序 ①～④：舊工作在「新畫面初始化之後、新畫面的載入 effect 之前」成功——不會污染共用紀錄，新畫面照樣自己載、不會卡在沒有背景圖', async () => {
    const [u] = urls(1) as [string];
    const old = renderCarousel([banner('a', u)]); // ① 舊畫面載入 u、尚未結算
    old.unmount();

    // ② 新畫面顯示 u，初始化時共用紀錄是空的（本地 loading）
    // ③ 新畫面的 layout 階段（早於所有 passive effect）舊工作成功
    function Staged(): preact.JSX.Element {
      useLayoutEffect(() => {
        (imagesFor(u)[0] as FakeImage).onload?.();
      }, []);
      return carousel([banner('a', u)]);
    }
    const view = render(<Staged />);
    await flush();
    const container = view.container as HTMLElement;

    // ④ 新畫面的 loadImage(u)：共用紀錄沒有被舊工作寫入，所以新畫面開了自己的載入工作並等它的結果
    expect(requested).toEqual([u, u]);
    expect(stateOf(slides(container)[0])).toBe('loading');
    await advance(2000);
    expect(stateOf(slides(container)[0])).toBe('timeout'); // 自己的逾時計時有建立
    await load(u, 1);
    expect(stateOf(slides(container)[0])).toBe('done');
    expect(lookOf(slides(container)[0])).toBe(bgOf(u));
  });

  it('共用紀錄命中時同步本地狀態：別的畫面讓這張成功之後，清單才加進這張的畫面也拿得到 loaded（不會一直沒有背景圖）', async () => {
    const [a, b] = urls(2) as [string, string];
    const x = renderCarousel([banner('a', a)]); // 畫面 X 載入 a
    const y = renderCarousel([banner('b', b)]); // 畫面 Y 載入 b（初始化時共用紀錄沒有 a）
    await load(b);
    await load(a); // X 的 a 成功 → 寫進共用紀錄
    expect(stateOf(slides(x.container)[0])).toBe('done');

    y.rerender([banner('b', b), banner('a', a)]); // Y 的清單加進 a：目前這張（b）有結果 → 載下一張（a）→ 共用紀錄命中
    await flush();
    const slideA = slides(y.container)[1] as HTMLElement;
    expect(stateOf(slideA)).toBe('done');
    expect(lookOf(slideA)).toBe(bgOf(a));
    expect(requested.filter((u) => u === a)).toHaveLength(1); // 命中就不重載
  });

  it('清單替換 A→B→A（期間沒有任何新的載入事件）：舊的 A 工作作廢——onload、decode 的 resolve／reject 都不能寫共用紀錄或改畫面；網址換回來是新的工作', async () => {
    installDecode();
    for (const oldResult of ['load', 'resolve', 'reject'] as const) {
      cleanup();
      decodeCalls.length = 0;
      const [uA, uB] = urls(2) as [string, string];
      const view = renderCarousel([banner('a', uA)]);
      const oldImg = imagesFor(uA)[0] as FakeImage;
      const oldDecode = decodeCalls.find((c) => c.url === uA);

      view.rerender([banner('b', uB)]);
      await flush();
      view.rerender([banner('a', uA)]);
      await flush();
      expect(imagesFor(uA)).toHaveLength(2); // 換回來是新的工作，沒有沿用舊的
      expect(stateOf(slides(view.container)[0]), '換回來時不沿用舊狀態').toBe('loading');

      // 舊的 A 工作這時才回來
      if (oldResult === 'load') await act(async () => { oldImg.onload?.(); });
      else if (oldResult === 'resolve') oldDecode?.resolve();
      else oldDecode?.reject(new Error('EncodingError'));
      await flush();
      expect(stateOf(slides(view.container)[0]), `舊工作 ${oldResult}`).toBe('loading');

      // 共用紀錄沒被污染：另一個畫面顯示 A 仍是載入中
      const other = renderCarousel([banner('a', uA)]);
      expect(stateOf(slides(other.container)[0]), `舊工作 ${oldResult}，另一個畫面`).toBe('loading');
      other.unmount();

      // 新的 A 工作才算數
      await load(uA, 1);
      expect(stateOf(slides(view.container)[0])).toBe('done');
    }
  });

  it('網址離開清單後它的晚到結果不得寫入：[A] → [B]，A 的 onload 晚到，之後重新進來 A 仍是載入中', async () => {
    const [uA, uB] = urls(2) as [string, string];
    const view = renderCarousel([banner('a', uA)]);
    view.rerender([banner('b', uB)]);
    await flush();
    await act(async () => {
      (imagesFor(uA)[0] as FakeImage).onload?.();
    });
    cleanup();
    const again = renderCarousel([banner('a', uA)]);
    expect(stateOf(slides(again.container)[0])).toBe('loading');
  });

  it('清單換成同一組網址的新陣列：不取消、不重載（去重）；原本的工作照樣算數', async () => {
    const [u1, u2] = urls(2) as [string, string];
    const view = renderCarousel([banner('a', u1), banner('b', u2)]);
    view.rerender([banner('a', u1), banner('b', u2)]);
    await flush();
    expect(requested).toEqual([u1]);
    await load(u1);
    expect(stateOf(slides(view.container)[0])).toBe('done');
    expect(requested).toEqual([u1, u2]);
  });

  it('替換後再換回來不沿用舊的逾時狀態：A 逾時（已設背景圖）→ [B] → [A]，A 回到載入中（沒有背景圖）、重新開始計時', async () => {
    const [uA, uB] = urls(2) as [string, string];
    const view = renderCarousel([banner('a', uA)]);
    await advance(2000);
    expect(stateOf(slides(view.container)[0])).toBe('timeout');

    view.rerender([banner('b', uB)]);
    await flush();
    view.rerender([banner('a', uA)]);
    await flush();
    const slide = slides(view.container)[0] as HTMLElement;
    expect(stateOf(slide)).toBe('loading');
    expect(lookOf(slide)).toBe('');
    await advance(2000); // 新工作自己的逾時
    expect(stateOf(slides(view.container)[0])).toBe('timeout');
  });
});

describe('HomeBannerCarousel 提早下載：動態 preload link', () => {
  it('第一張在 <head> 加 <link rel="preload" as="image" fetchpriority="high">，href 與背景圖／data-bg-src 的網址字串一致；其餘張沒有', async () => {
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const { container } = renderCarousel([banner('a', u1), banner('b', u2), banner('c', u3)]);

    const links = preloadLinks();
    expect(links).toHaveLength(1);
    const link = links[0] as HTMLLinkElement;
    expect(link.getAttribute('rel')).toBe('preload');
    expect(link.getAttribute('as')).toBe('image');
    expect(link.getAttribute('fetchpriority')).toBe('high');
    expect(link.getAttribute('href')).toBe(u1);
    expect(link.getAttribute('href')).toBe(slides(container)[0]?.getAttribute('data-bg-src'));

    // 背景圖用的就是同一個字串
    await load(u1);
    expect(slides(container)[0]?.getAttribute('style')).toContain(`url("${link.getAttribute('href')}")`);
  });

  it('卸載時移除 link，不累積；重新掛載同一組橫幅只會有一個', () => {
    const [u1] = urls(1) as [string];
    const first = renderCarousel([banner('a', u1)]);
    expect(preloadLinks()).toHaveLength(1);
    first.unmount();
    expect(preloadLinks()).toHaveLength(0);

    renderCarousel([banner('a', u1)]);
    expect(preloadLinks()).toHaveLength(1);
  });

  it('列表替換（第一張網址改變）時：舊的 link 被移除、換成新的第一張，不累積；第一張網址沒變的重新渲染不重新加', () => {
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const view = renderCarousel([banner('a', u1), banner('b', u2)]);
    expect(preloadLinks().map((l) => l.getAttribute('href'))).toEqual([u1]);

    view.rerender([banner('c', u3), banner('b', u2)]);
    expect(preloadLinks().map((l) => l.getAttribute('href'))).toEqual([u3]);

    const before = preloadLinks()[0];
    view.rerender([banner('c', u3), banner('x', u2)]);
    expect(preloadLinks()).toHaveLength(1);
    expect(preloadLinks()[0]).toBe(before);
  });

  it('不需要 preload 的情況：第一張沒有圖片網址、非 http(s) 網址、或這張這次開啟期間已經載入成功過', async () => {
    const [u1, u2] = urls(2) as [string, string];
    renderCarousel([banner('a', ''), banner('b', u2)]);
    expect(preloadLinks()).toHaveLength(0);
    cleanup();

    renderCarousel([banner('a', 'javascript:alert(1)'), banner('b', u2)]);
    renderCarousel([banner('a', 'data:image/png;base64,AAAA')]);
    expect(preloadLinks()).toHaveLength(0);
    expect(requested).not.toContain('javascript:alert(1)');
    cleanup();

    renderCarousel([banner('a', u1)]);
    expect(preloadLinks()).toHaveLength(1);
    await load(u1);
    cleanup();
    expect(preloadLinks()).toHaveLength(0);
    renderCarousel([banner('a', u1)]); // 已載入成功過：記憶體紀錄命中，不再 preload
    expect(preloadLinks()).toHaveLength(0);
  });

  it('帶 query 的網址：href 一字不差（含 ? 與 &）', () => {
    const [base] = urls(1) as [string];
    const u = `${base}?alt=media&token=ab%2Fcd&v=2`;
    renderCarousel([banner('a', u)]);
    expect(preloadLinks().map((l) => l.getAttribute('href'))).toEqual([u]);
  });

  it('只移除自己加的 link：外部本來就有的 preload（同網址或別的網址）不受影響', () => {
    const [u1] = urls(1) as [string];
    const external = document.createElement('link');
    external.setAttribute('rel', 'preload');
    external.setAttribute('as', 'image');
    external.setAttribute('href', u1); // 與橫幅同一個網址的外部 link
    document.head.appendChild(external);
    const other = document.createElement('link');
    other.setAttribute('rel', 'preload');
    other.setAttribute('as', 'image');
    other.setAttribute('href', 'https://img.example/other.webp');
    document.head.appendChild(other);

    const view = renderCarousel([banner('a', u1)]);
    expect(preloadLinks()).toHaveLength(3);
    view.unmount();
    expect(preloadLinks()).toEqual([external, other]);
  });
});

describe('HomeBannerCarousel 連結契約（儲存與使用同一個：只開 http/https）', () => {
  // 測試同步更新：外連共用分頁
  it('http/https 連結：點橫幅走共用外連；站內路徑或不合格連結沒有 handler、點了什麼都不會發生', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const [u1, u2, u3] = urls(3) as [string, string, string];
    const { container } = renderCarousel([
      banner('a', u1, { linkUrl: 'https://example.com/go' }),
      banner('b', u2, { linkUrl: '/events/abc' }),
      banner('c', u3, { linkUrl: 'javascript:alert(1)' }),
    ]);
    const [a, b, c] = slides(container) as [HTMLElement, HTMLElement, HTMLElement];

    expect(a.getAttribute('style')).toMatch(/cursor:\s*pointer/);
    fireEvent.click(a);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('https://example.com/go', 'toosterx_external');

    for (const slide of [b, c]) {
      expect(slide.getAttribute('style') ?? '').not.toMatch(/cursor:\s*pointer/);
      fireEvent.click(slide);
    }
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('HomeBannerCarousel：標題留空就不顯示（站長 12-30）', () => {
  it.each([
    ['兩個都空', '', '', null, null],
    ['只有空白', '  ', ' ', null, null],
    ['只填標題', '標題甲', '', '標題甲', null],
    ['只填說明', '', '說明甲', null, '說明甲'],
  ])('%s', (_name, title, subtitle, h2, p) => {
    const [img] = urls(1);
    const { container } = renderCarousel([banner('a', img as string, { title, subtitle })]);
    expect(container.querySelector('.banner-copy h2')?.textContent ?? null).toBe(h2);
    expect(container.querySelector('.banner-copy p')?.textContent ?? null).toBe(p);
    expect(container.querySelector('.banner-find-btn')).not.toBeNull();
  });
});

describe('HomeBannerCarousel：按鈕不等橫幅資料', () => {
  const texts = (c: HTMLElement): string[] => Array.from(c.querySelectorAll('.banner-fixed-content button span')).map((e) => e.textContent ?? '');

  it('沒有橫幅時「找活動」「尋找附近活動」照樣畫、按得到，不畫標題', () => {
    const onOpenSearchModal = vi.fn();
    const onOpenNearbyMap = vi.fn();
    const { container } = render(<HomeBannerCarousel banners={[]} {...props} onOpenSearchModal={onOpenSearchModal} onOpenNearbyMap={onOpenNearbyMap} />);
    expect(container.querySelector('.skeleton-slide')).not.toBeNull();
    expect(texts(container as HTMLElement)).toEqual(expect.arrayContaining(['找活動', '尋找附近活動']));
    expect(container.querySelector('.banner-copy h2')).toBeNull();
    expect(container.querySelector('.banner-copy p')).toBeNull();
    fireEvent.click(container.querySelector('.banner-find-btn') as HTMLElement);
    fireEvent.click(container.querySelector('.banner-nearby-activity-btn') as HTMLElement);
    expect(onOpenSearchModal).toHaveBeenCalledTimes(1);
    expect(onOpenNearbyMap).toHaveBeenCalledTimes(1);
  });

  it('橫幅到了又撤掉：同一顆按鈕一直在，標題跟著橫幅', () => {
    const [img] = urls(1);
    const view = renderCarousel([]);
    const btn = view.container.querySelector('.banner-find-btn');
    expect(btn).not.toBeNull();
    view.rerender([banner('標題甲', img as string)]);
    expect(view.container.querySelector('.banner-find-btn')).toBe(btn);
    expect(view.container.querySelector('.banner-copy h2')?.textContent).toBe('標題甲');
    view.rerender([]);
    expect(view.container.querySelector('.banner-find-btn')).toBe(btn);
    expect(view.container.querySelector('.banner-copy h2')).toBeNull();
  });
});

describe('HomeBannerCarousel 循環滑動（站長 12-30）', () => {
  const track = (c: HTMLElement): HTMLElement => c.querySelector('#banner-track') as HTMLElement;
  const pct = (el: HTMLElement): number => Number(/translateX\((-?[\d.e-]+)%\)/.exec(el.style.transform)?.[1] ?? 0);
  /** 第 idx 張離外框左緣幾張寬。 */
  const left = (el: HTMLElement, idx: number): number => idx + pct(el) / 100;
  /** 從左到右，畫面上看得到的是哪幾張；靜止時只有一張。jsdom 沒有版面，寬度用元件的預設 300。 */
  const visible = (c: HTMLElement): number[] => {
    expect(track(c).style.transform).toBe(''); // 軌道不動，只有各張在動
    const at = slides(c).map((el, idx) => ({ idx, x: left(el, idx) })).filter(({ x }) => Math.abs(x) < 1 - 1e-9).sort((a, b) => a.x - b.x);
    // 看得到的要剛好鋪滿：靜止一張在 0；拖曳中兩張相鄰，不露空白
    if (at.length === 1) expect(at[0]?.x).toBeCloseTo(0);
    else expect((at[1]?.x ?? 0) - (at[0]?.x ?? 0)).toBeCloseTo(1);
    return at.map(({ idx }) => idx);
  };
  const activeDot = (c: HTMLElement): number =>
    Array.from(c.querySelectorAll('.banner-dot')).findIndex((d) => d.classList.contains('active'));
  /** 回傳 false＝被 preventDefault（擋下捲頁）。 */
  const touch = async (c: HTMLElement, type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x = 0, y = 0): Promise<boolean> => {
    let passed = true;
    const touches = type === 'touchEnd' || type === 'touchCancel' ? [] : [{ clientX: x, clientY: y }];
    await act(async () => { passed = fireEvent[type](track(c), { touches }); });
    return passed;
  };
  const mouse = (el: Element | Window, type: 'mouseDown' | 'mouseMove' | 'mouseUp', x = 0, buttons = 1, button = 0): Promise<void> =>
    act(async () => { fireEvent[type](el, { clientX: x, clientY: 0, button, buttons }); });
  const end = (c: HTMLElement): Promise<void> => act(async () => { fireEvent.transitionEnd(track(c)); });
  /** 慢慢拖 by px 再放開（不靠快滑門檻）。 */
  const swipe = async (c: HTMLElement, kind: 'touch' | 'mouse', by: number): Promise<void> => {
    if (kind === 'touch') await touch(c, 'touchStart', 150); else await mouse(slides(c)[0] as HTMLElement, 'mouseDown', 150);
    await advance(1000);
    if (kind === 'touch') await touch(c, 'touchMove', 150 + by); else await mouse(window, 'mouseMove', 150 + by);
    if (kind === 'touch') await touch(c, 'touchEnd'); else await mouse(window, 'mouseUp', 150 + by, 0);
  };
  const show = (count: number, extra: Partial<BannerDoc> = {}) => {
    const list = urls(count).map((u, i) => banner(`b${i}`, u, extra));
    return { ...renderCarousel(list), list };
  };

  describe.each(['touch', 'mouse'] as const)('%s', (kind) => {
    it.each([[2, 1], [2, -1], [3, 1], [3, -1]])('%i 張、方向 %i：連滑超過一圈，拖到一半兩張都在、停下都是正確那張，永遠同方向', async (n, dir) => {
      const { container: c } = show(n);
      for (let k = 1; k <= n * 2 + 1; k += 1) {
        const from = (((k - 1) * dir) % n + n) % n;
        const to = ((k * dir) % n + n) % n;
        if (kind === 'touch') await touch(c, 'touchStart', 150); else await mouse(slides(c)[from] as HTMLElement, 'mouseDown', 150);
        await advance(1000);
        const x = 150 - dir * 120;
        if (kind === 'touch') await touch(c, 'touchMove', x); else await mouse(window, 'mouseMove', x);
        expect(visible(c)).toEqual(dir > 0 ? [from, to] : [to, from]);
        expect(track(c).style.transition).toBe('none');
        const before = left(slides(c)[to] as HTMLElement, to);
        if (kind === 'touch') await touch(c, 'touchEnd'); else await mouse(window, 'mouseUp', x, 0);
        expect(visible(c)).toEqual([to]);
        expect(activeDot(c)).toBe(to);
        expect(track(c).style.transition).toBe('');
        expect(Math.sign(before - left(slides(c)[to] as HTMLElement, to))).toBe(dir); // 從手放開的位置繼續往同方向，不倒退
        if (k % 2) await end(c); // 有沒有收到動畫結束都要對
        expect(visible(c)).toEqual([to]);
      }
    });

    it('同一次拖曳中左右反向（2 張時同一張要換邊）；沒過門檻放開就回原位', async () => {
      const { container: c } = show(2);
      if (kind === 'touch') await touch(c, 'touchStart', 150); else await mouse(slides(c)[0] as HTMLElement, 'mouseDown', 150);
      await advance(1000);
      for (const [x, want] of [[90, [0, 1]], [210, [1, 0]], [100, [0, 1]]] as const) {
        if (kind === 'touch') await touch(c, 'touchMove', x); else await mouse(window, 'mouseMove', x);
        expect(visible(c)).toEqual(want);
      }
      if (kind === 'touch') await touch(c, 'touchEnd'); else await mouse(window, 'mouseUp', 100, 0);
      expect(visible(c)).toEqual([0]);
      expect(slides(c).map((el, i) => i + pct(el) / 100)).toEqual([0, 1]); // 露出來的那張留在原處到動畫完
    });

    it('拖曳後緊接著的 click 不開連結；點一下照舊', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      try {
        const { container: c } = show(3, { linkUrl: 'https://example.com/go' });
        for (const by of [-120, -20]) {
          await swipe(c, kind, by);
          fireEvent.click(slides(c)[1] as HTMLElement);
          expect(open).not.toHaveBeenCalled();
        }
        await advance(1000);
        await swipe(c, kind, 5);
        fireEvent.click(slides(c)[1] as HTMLElement);
        expect(open).toHaveBeenCalledTimes(1);
      } finally {
        open.mockRestore();
      }
    });

    it('1 張：不能滑、不自動換', async () => {
      const { container: c } = show(1);
      await swipe(c, kind, -120);
      expect(pct(slides(c)[0] as HTMLElement)).toBe(0);
      await advance(30_000);
      expect(pct(slides(c)[0] as HTMLElement)).toBe(0);
      expect(visible(c)).toEqual([0]);
    });

    it('拖曳中不自動換；放開後 4 秒恢復、再 8 秒才換下一張', async () => {
      const { container: c } = show(3);
      await swipe(c, kind, -120); // 上一次拖曳留下的恢復計時，也不得在下一次拖曳中跑
      if (kind === 'touch') await touch(c, 'touchStart', 150); else await mouse(slides(c)[1] as HTMLElement, 'mouseDown', 150);
      if (kind === 'touch') await touch(c, 'touchMove', 100); else await mouse(window, 'mouseMove', 100);
      await advance(60_000);
      expect(visible(c)).toEqual([1, 2]);
      if (kind === 'touch') await touch(c, 'touchEnd'); else await mouse(window, 'mouseUp', 100, 0);
      await advance(11_999);
      expect(visible(c)).toEqual([1]);
      await advance(1);
      expect(visible(c)).toEqual([2]);
    });
  });

  it('頭尾沒有阻力：第一張往右拖多少就跟多少', async () => {
    const { container: c } = show(3);
    await touch(c, 'touchStart', 0);
    await touch(c, 'touchMove', 150);
    expect(pct(slides(c)[0] as HTMLElement)).toBe(50);
  });

  it('自動輪播：最後一張接第一張也往同方向，連轉三圈', async () => {
    for (const n of [2, 3]) {
      const { container: c, unmount } = show(n);
      for (let k = 1; k <= n * 3; k += 1) {
        await advance(8000);
        expect(visible(c)).toEqual([k % n]);
        // 離場的那張還在旁邊
        const out = (k - 1) % n;
        expect(left(slides(c)[out] as HTMLElement, out)).toBe(-1);
        if (k % 3 === 0) await end(c);
      }
      unmount();
    }
  });

  it('看不到畫面時不換張，回來不連跳', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    try {
      const { container: c } = show(3);
      await advance(80_000);
      expect(visible(c)).toEqual([0]);
      hidden.mockReturnValue(false);
      await advance(8000);
      expect(visible(c)).toEqual([1]);
    } finally {
      hidden.mockRestore();
    }
  });

  it('點圓點跳張：循環過後仍到正確那張', async () => {
    const { container: c } = show(3);
    for (let k = 0; k < 4; k += 1) await advance(8000);
    for (const i of [0, 2, 1, 1, 0]) {
      await act(async () => { fireEvent.click(c.querySelectorAll('.banner-dot')[i] as HTMLElement); });
      expect(visible(c)).toEqual([i]);
      expect(activeDot(c)).toBe(i);
    }
  });

  it('每一張都會送出動畫結束：只結算一次，接著按下拖曳或換張都不受多出來的影響', async () => {
    const { container: c } = show(3);
    const ends = (): Promise<void> => act(async () => { for (const el of slides(c)) fireEvent.transitionEnd(el, { bubbles: true }); });
    await advance(8000);
    await ends();
    expect(visible(c)).toEqual([1]);
    expect(track(c).style.transition).toBe('none');
    // 拖到一半才來的不可把圖拉回去
    await touch(c, 'touchStart', 150);
    await touch(c, 'touchMove', 30);
    await ends();
    expect(visible(c)).toEqual([1, 2]);
    await touch(c, 'touchEnd');
    await ends();
    expect(visible(c)).toEqual([2]);
  });

  it('動畫中再按下：停在目的那張，可以接著滑', async () => {
    const { container: c } = show(3);
    await advance(8000); // 動畫中，還沒結束
    await touch(c, 'touchStart', 150);
    expect(visible(c)).toEqual([1]);
    await touch(c, 'touchMove', 30);
    await touch(c, 'touchEnd');
    expect(visible(c)).toEqual([2]);
  });

  it('兩張時從最右一次甩到最左（中間沒有其他移動事件）：不可變空白', async () => {
    const { container: c } = show(2);
    await mouse(slides(c)[0] as HTMLElement, 'mouseDown', 300);
    await mouse(window, 'mouseMove', 900);
    expect(visible(c)).toEqual([1]);
    await mouse(window, 'mouseMove', -300);
    expect(visible(c)).toEqual([1]);
    await mouse(window, 'mouseUp', -300, 0);
    expect(visible(c)).toEqual([1]);
  });

  it('動畫中點圓點又跨過接縫：關掉的動畫要開回來，之後換張照樣有動畫', async () => {
    const { container: c } = show(3);
    await act(async () => { fireEvent.click(c.querySelectorAll('.banner-dot')[2] as HTMLElement); });
    for (let k = 0; k < 4; k += 1) { // 一直沒收到動畫結束
      await advance(8000);
      expect(visible(c)).toEqual([k % 3]);
      expect(track(c).style.transition).toBe('');
    }
  });

  it.each([2, 3])('%i 張：換位的那張先無動畫歸位再滑入，不橫越畫面', async (n) => {
    const { container: c } = show(n);
    const seen: string[] = [];
    const t = track(c);
    Object.defineProperty(t, 'offsetWidth', { configurable: true, get: () => { seen.push(`${t.style.transition}|${slides(c).map((el, i) => left(el, i)).join()}`); return 300; } });
    for (let k = 1; k < n; k += 1) { await advance(8000); await end(c); }
    seen.length = 0;
    await advance(8000); // 最後一張 → 第一張
    // 量寬度（強制套用）那一刻：動畫已關、第一張已在右邊等著，最後一張還在原位
    expect(seen).toEqual([`none|${n === 2 ? '1,0' : '1,-1,0'}`]);
    expect(t.style.transition).toBe('');
    expect(visible(c)).toEqual([0]);
  });

  it('touchcancel：拖過門檻也回原本那張，不開連結，之後照常恢復輪播', async () => {
    const { container: c } = show(3);
    await touch(c, 'touchStart', 150);
    await touch(c, 'touchMove', 10);
    await touch(c, 'touchCancel');
    expect(visible(c)).toEqual([0]);
    await advance(12_000);
    expect(visible(c)).toEqual([1]);
  });

  it('直著滑是捲頁：不擋、不換張；橫著滑才擋；第二指不影響', async () => {
    const { container: c } = show(3);
    await touch(c, 'touchStart', 150, 0);
    expect(await touch(c, 'touchMove', 140, 60)).toBe(true); // 沒有 preventDefault
    expect(await touch(c, 'touchMove', 20, 70)).toBe(true);
    await touch(c, 'touchEnd');
    expect(visible(c)).toEqual([0]);
    await touch(c, 'touchStart', 150, 0);
    expect(await touch(c, 'touchMove', 100, 20)).toBe(false);
    await act(async () => { fireEvent.touchStart(track(c), { touches: [{ clientX: 100, clientY: 0 }, { clientX: 5, clientY: 0 }] }); });
    expect(visible(c)).toEqual([0, 1]);
  });

  it('滑鼠：右鍵不拖；放開在視窗外（沒收到 mouseup）回來就結束；切到別的視窗也結束；拖超過一張寬停在一張', async () => {
    const { container: c } = show(3);
    await mouse(slides(c)[0] as HTMLElement, 'mouseDown', 150, 2, 2);
    await mouse(window, 'mouseMove', 0, 2);
    expect(visible(c)).toEqual([0]);
    await mouse(slides(c)[0] as HTMLElement, 'mouseDown', 150);
    await mouse(window, 'mouseMove', -900);
    expect(pct(slides(c)[0] as HTMLElement)).toBe(-100);
    await mouse(window, 'mouseMove', -900, 0);
    expect(visible(c)).toEqual([1]);
    await mouse(slides(c)[1] as HTMLElement, 'mouseDown', 150);
    await mouse(window, 'mouseMove', 100);
    await act(async () => { fireEvent.blur(window); });
    expect(Number.isInteger(pct(slides(c)[0] as HTMLElement) / 100)).toBe(true);
    expect(fireEvent.mouseDown(slides(c)[0] as HTMLElement, { button: 0 })).toBe(false); // 不選字、不觸發原生拖曳
  });

  it('往回滑時上一張沒載過也會載（拖出來就開始載）', async () => {
    const { container: c, list } = show(3);
    await touch(c, 'touchStart', 0);
    await touch(c, 'touchMove', 50);
    expect(requested).toEqual([list[0]?.image, list[2]?.image]);
  });

  it('清單變動：變短回第一張、同張數換新保持目前這張；拖到一半換清單就作廢，不停在一半，輪播照常', async () => {
    const { container: c, rerender, list } = show(3);
    for (let k = 0; k < 5; k += 1) await advance(8000); // 位置 5＝第 3 張
    await act(async () => rerender([...list]));
    expect(visible(c)).toEqual([2]);
    await act(async () => rerender(list.slice(0, 2)));
    expect(visible(c)).toEqual([0]);
    await touch(c, 'touchStart', 150);
    await touch(c, 'touchMove', 50);
    await act(async () => rerender(list.slice(0, 1)));
    await touch(c, 'touchMove', 20);
    await touch(c, 'touchEnd');
    expect(visible(c)).toEqual([0]);
    await act(async () => rerender(list));
    await advance(8000);
    expect(visible(c)).toEqual([1]);
    await act(async () => rerender([]));
    expect(pct(slides(c)[0] as HTMLElement)).toBe(0);
    expect(c.querySelector('.banner-skeleton')).not.toBeNull();
  });

  it.each(['touch', 'mouse'] as const)('%s 拖到一半換成同內容的新清單：放開後的 click 不開連結，過一會兒再點照舊', async (kind) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const { container: c, rerender, list } = show(3, { linkUrl: 'https://example.com/go' });
      if (kind === 'touch') await touch(c, 'touchStart', 150); else await mouse(slides(c)[0] as HTMLElement, 'mouseDown', 150);
      if (kind === 'touch') await touch(c, 'touchMove', 120); else await mouse(window, 'mouseMove', 120);
      await act(async () => rerender([...list]));
      await advance(1000);
      if (kind === 'touch') await touch(c, 'touchMove', 20); else await mouse(window, 'mouseMove', 20);
      expect(visible(c)).toEqual([0]);
      if (kind === 'touch') await touch(c, 'touchEnd'); else await mouse(window, 'mouseUp', 120, 0);
      fireEvent.click(slides(c)[0] as HTMLElement);
      expect(open).not.toHaveBeenCalled();
      await advance(1000);
      fireEvent.click(slides(c)[0] as HTMLElement);
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      open.mockRestore();
    }
  });

  it.each([150, 100])('手指按著（移到 %i）時卸載，之後才放開：不再起計時', async (x) => {
    const { container: c, unmount, list } = show(3);
    await load(list[0]?.image as string);
    await load(list[1]?.image as string);
    const el = track(c);
    await touch(c, 'touchStart', 150);
    await touch(c, 'touchMove', x);
    unmount();
    fireEvent.touchEnd(el, { touches: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('卸載：計時與 window 監聽全部清掉（拖到一半卸載也一樣）', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      const { container: c, unmount, list } = show(3);
      await load(list[0]?.image as string);
      await load(list[1]?.image as string);
      await swipe(c, 'mouse', -120);
      await mouse(slides(c)[1] as HTMLElement, 'mouseDown', 150);
      await mouse(window, 'mouseMove', 100);
      await advance(5000);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
      const mine = (calls: unknown[][]): unknown[][] => calls.filter(([type]) => ['mousemove', 'mouseup', 'blur'].includes(type as string)).map(([type, fn]) => [type, fn]);
      expect(mine(add.mock.calls)).toHaveLength(3);
      expect(mine(remove.mock.calls)).toEqual(mine(add.mock.calls));
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});
