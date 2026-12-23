import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectAndroidApp, isAndroidApp, isIosApp } from './android-app';

afterEach(() => {
  sessionStorage.clear();
});

describe('Android App 內判斷', () => {
  it.each([
    ['android-app://com.toosterx.app', true],
    ['android-app://com.toosterx.app/', true],
    ['android-app://com.toosterx.app/https/toosterx.com/', true],
    ['android-app://com.toosterx.appx', false],
    ['android-app://com.other.app', false],
    ['https://toosterx.com/', false],
    ['', false],
  ])('referrer %j → %s', (referrer, expected) => {
    detectAndroidApp(referrer);
    expect(isAndroidApp()).toBe(expected);
  });

  it('記住後站內換頁（referrer 變空）仍是 App 內', () => {
    detectAndroidApp('android-app://com.toosterx.app');
    detectAndroidApp('');
    expect(isAndroidApp()).toBe(true);
  });
});

describe('iOS App 內判斷', () => {
  const SHELL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ToosterXiOS/1.0';
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [SHELL, true],
    [SHELL.replace(' ToosterXiOS/1.0', ''), false],
    [SHELL.replace('ToosterXiOS/1.0', 'Version/27.2 Safari/604.1'), false],
    [SHELL.replace('ToosterXiOS/1.0', 'Safari Line/15.0'), false],
    [SHELL.replace(' ToosterXiOS', ' NotToosterXiOS'), false],
    ['Mozilla/5.0 (Linux; Android 16) Chrome/143.0 Mobile Safari/537.36', false],
  ])('%s → %s', (ua, expected) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    expect(isIosApp()).toBe(expected);
  });
});
