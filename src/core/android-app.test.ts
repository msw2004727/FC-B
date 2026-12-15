import { afterEach, describe, expect, it } from 'vitest';
import { detectAndroidApp, isAndroidApp } from './android-app';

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
