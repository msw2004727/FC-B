import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  _resetAutoLoginSuppressForTest,
  buildCleanLoginRedirectUri,
  buildLoginRedirectUri,
  carryLoginRedirectParams,
  consumeAutoLoginSuppressed,
  hasLoginCancelParams,
  hasLoginRedirectParams,
  isAutoLoginSuppressedThisPage,
  isIosStandalone,
  isLikelyMiniAppUserAgent,
  markAutoLoginSuppressed,
  hasHandoffParam,
} from './login-redirect';

describe('Mini App UA（預先初始化用，判斷不出就不算）', () => {
  it('要同時有 Line/ 與獨立的 LIFF', () => {
    expect(isLikelyMiniAppUserAgent('Mozilla/5.0 Line/14.18.0 LIFF')).toBe(true);
    expect(isLikelyMiniAppUserAgent('Mozilla/5.0 line/14.18.0 LIFF')).toBe(true);
    expect(isLikelyMiniAppUserAgent('Mozilla/5.0 Line/14.18.0')).toBe(false);
    expect(isLikelyMiniAppUserAgent('Mozilla/5.0 Chrome/130 LIFF')).toBe(false);
    expect(isLikelyMiniAppUserAgent('Mozilla/5.0 Chrome/130')).toBe(false);
    expect(isLikelyMiniAppUserAgent('')).toBe(false);
  });
});

describe('自動登入略過旗標', () => {
  afterEach(() => {
    _resetAutoLoginSuppressForTest();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('寫入 sessionStorage 並設這一頁的記憶體旗標；讀一次就刪', () => {
    markAutoLoginSuppressed('logout');
    expect(sessionStorage.getItem('fcb:suppress-auto-login')).toBe('logout');
    expect(isAutoLoginSuppressedThisPage()).toBe(true);
    expect(consumeAutoLoginSuppressed()).toBe(true);
    expect(sessionStorage.getItem('fcb:suppress-auto-login')).toBeNull();
  });

  it('sessionStorage 寫不進去：退回記憶體旗標，這一頁仍有效（Grok 第三輪 P3）', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    markAutoLoginSuppressed('cancel');
    expect(isAutoLoginSuppressedThisPage()).toBe(true);
    expect(consumeAutoLoginSuppressed()).toBe(true);
  });

  it('沒有旗標：回 false', () => {
    expect(consumeAutoLoginSuppressed()).toBe(false);
  });
});

describe('buildCleanLoginRedirectUri 清掉 liff.state（Grok 交叉審查 P2）', () => {
  it('只有 liff.state 的網址清完後不再算回跳', () => {
    const clean = buildCleanLoginRedirectUri('https://x.test/?liff.state=%2Fevents%2Fabc&tab=2');
    expect(clean).toBe('https://x.test/?tab=2');
    expect(hasLoginRedirectParams(clean)).toBe(false);
  });
});

describe('carryLoginRedirectParams（分享連結改寫保留回跳參數，Grok 交叉審查 P2）', () => {
  it('來源帶 code／liffClientId 時帶到目的網址', () => {
    expect(carryLoginRedirectParams('/?event=abc&code=c&state=s&liffClientId=x', '/events/abc'))
      .toBe('/events/abc?code=c&state=s&liffClientId=x');
  });

  it('來源帶 liff.state 時一併帶過去', () => {
    expect(carryLoginRedirectParams('/?team=t1&liff.state=%2Fx', '/teams/t1'))
      .toBe('/teams/t1?liff.state=%2Fx');
  });

  it('沒有回跳參數：原樣回傳目的網址', () => {
    expect(carryLoginRedirectParams('/?event=abc&utm_source=line', '/events/abc')).toBe('/events/abc');
  });
});

describe('hasLoginCancelParams（在 LINE 授權頁取消）', () => {
  it.each([
    ['https://x.test/?error=access_denied&error_description=x&state=s&liffClientId=c', true],
    ['https://x.test/?error=access_denied', false],
    ['https://x.test/?code=a&liffClientId=c', false],
    ['not a url', false],
  ])('%s → %s', (href, expected) => {
    expect(hasLoginCancelParams(href)).toBe(expected);
  });
});

describe('hasLoginRedirectParams（LINE 授權回跳網址）', () => {
  it.each([
    ['https://x.test/?code=a&state=b&liffClientId=c', true],
    ['https://x.test/events/e1?code=a&liffClientId=c&tab=2', true],
    ['https://x.test/?liff.state=%2Fevents%2Fabc', true],
    ['https://x.test/', false],
    ['https://x.test/?code=a', false],
    ['https://x.test/?event=abc123', false],
    ['https://x.test/?error=access_denied&state=b', false],
    ['https://x.test/?code=a&liffClientId=c&fcbHandoff=ab', false],
    ['https://x.test/?fcbHandoff=ab', false],
    ['not a url', false],
  ])('%s → %s', (href, expected) => {
    expect(hasLoginRedirectParams(href)).toBe(expected);
  });
});

describe('buildLoginRedirectUri（只給登入用）', () => {
  const AD = 'utm_source=a&utm_medium=b&utm_campaign=c&utm_content=d&utm_term=e&fbclid=f&gclid=g';
  it.each([
    [`https://x.test/events/e1?tab=2&${AD}&sport=x&code=1&liffClientId=2#top`, 'https://x.test/events/e1?tab=2&sport=x#top'],
    [`https://x.test/events/e1?${AD}`, 'https://x.test/events/e1'],
    [`https://x.test/?${AD}`, 'https://x.test/'],
    ['https://x.test/?UTM_Source=a&utm_source=b&utm_source=c&b=1&a=2&b=3', 'https://x.test/?b=1&a=2&b=3'],
    ['https://x.test/?my_utm_x=1&clid=2&fcbAd=m01a', 'https://x.test/?my_utm_x=1&clid=2&fcbAd=m01a'],
    ['not a url', 'not a url'],
  ])('%s → %s', (href, expected) => {
    expect(buildLoginRedirectUri(href)).toBe(expected);
  });

  it('沒有廣告參數時和原本的清理結果相同；原本的清理與分享連結改寫照樣留著廣告參數', () => {
    const plain = 'https://x.test/events/e1?q=%E5%8F%B0+b&code=a&tab=2#x';
    expect(buildLoginRedirectUri(plain)).toBe(buildCleanLoginRedirectUri(plain));
    expect(buildCleanLoginRedirectUri(`https://x.test/?${AD}&code=1`)).toBe(`https://x.test/?${AD}`);
    expect(carryLoginRedirectParams(`/?event=abc&${AD}&code=c`, `/events/abc?${AD}`)).toBe(`/events/abc?${AD}&code=c`);
  });
});

describe('fcbHandoff 清理與 carry', () => {
  it('清理會拿掉 fcbHandoff，其他參數留下', () => {
    expect(buildCleanLoginRedirectUri('https://x.test/events/e1?code=a&fcbHandoff=ab&tab=2'))
      .toBe('https://x.test/events/e1?tab=2');
  });

  it('carry 會把 fcbHandoff 帶到目的網址', () => {
    expect(carryLoginRedirectParams('/?event=abc&fcbHandoff=ab&code=c', '/events/abc'))
      .toBe('/events/abc?code=c&fcbHandoff=ab');
  });
});

describe('isIosStandalone', () => {
  it('iPhone／iPad／iPod 或觸控 Macintosh，且 standalone', () => {
    expect(isIosStandalone('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', true, 5)).toBe(true);
    expect(isIosStandalone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true, 5)).toBe(true);
    expect(isIosStandalone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true, 0)).toBe(false);
    expect(isIosStandalone('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', false, 5)).toBe(false);
  });
});

describe('hasHandoffParam（顧問 §3.355 b）', () => {
  const O = 'https://next.toosterx.com';
  const ID = 'abababababababababababababababababababababababababababababababab';
  it('最外層或 liff.state 內有 fcbHandoff 都算', () => {
    expect(hasHandoffParam(`${O}/?fcbHandoff=${ID}&code=c&liffClientId=1`)).toBe(true);
    expect(hasHandoffParam(`${O}/?liff.state=${encodeURIComponent(`?fcbHandoff=${ID}`)}&code=c&liffClientId=1`)).toBe(true);
  });

  it('主畫面 App 接手網址：liffRedirectUri 的值裡有 fcbHandoff 字樣也不算（否則接手登入會被自己擋掉）', () => {
    const wrapped = `${O}/?liff.state=${encodeURIComponent(`?fcbHandoff=${ID}`)}`;
    const href = `${O}/?code=c&liffClientId=1&liffRedirectUri=${encodeURIComponent(wrapped)}`;
    expect(hasHandoffParam(href)).toBe(false);
    expect(hasLoginRedirectParams(href)).toBe(true);
  });

  it('轉交回跳不算本機接手', () => {
    expect(hasLoginRedirectParams(`${O}/?liff.state=${encodeURIComponent(`?fcbHandoff=${ID}`)}&code=c&liffClientId=1`)).toBe(false);
  });
});
