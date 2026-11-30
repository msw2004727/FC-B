import { describe, expect, it } from 'vitest';
import { DEFAULT_EVENT_COVER_URL } from './event-cover-upload';
import { isDefaultEventCoverUrl, listThumbSrc } from './default-cover-thumb';

describe('isDefaultEventCoverUrl：預設封面網址各種寫法', () => {
  it.each([
    // FC-B 寫入常數（event-cover-upload.ts、俱樂部共用）
    DEFAULT_EVENT_COVER_URL,
    // 舊站 A `new URL('LOGO/Nocoverimage set.png', document.baseURI)` + `?v=版號`
    'https://toosterx.com/LOGO/Nocoverimage%20set.png?v=0.20261020',
    'http://toosterx.com/LOGO/Nocoverimage%20set.png',
    'https://www.toosterx.com/LOGO/Nocoverimage%20set.png',
    // A 部署在子路徑（GitHub Pages /FC/）或其他網域、本機
    'https://msw2004727.github.io/FC/LOGO/Nocoverimage%20set.png?v=0.20260505',
    'https://fc-b-prod.pages.dev/LOGO/Nocoverimage%20set.png',
    'http://localhost:5173/LOGO/Nocoverimage%20set.png',
    '//toosterx.com/LOGO/Nocoverimage%20set.png',
    // 相對路徑（A home-next-activity FALLBACK、A encodeURI 退路、FC-B HomeNextActivity FALLBACK_IMAGE）
    'LOGO/Nocoverimage%20set.png',
    'LOGO/Nocoverimage%20set.png?v=0.index',
    '/LOGO/Nocoverimage%20set.png',
    // 空白的其他寫法
    'LOGO/Nocoverimage set.png',
    'https://toosterx.com/LOGO/Nocoverimage set.png',
    'https://toosterx.com/LOGO/Nocoverimage+set.png',
    // 前後空白、#
    '  https://toosterx.com/LOGO/Nocoverimage%20set.png  ',
    'https://toosterx.com/LOGO/Nocoverimage%20set.png#x',
  ])('涵蓋：%s', (url) => {
    expect(isDefaultEventCoverUrl(url)).toBe(true);
  });

  it.each([
    '',
    '   ',
    'https://firebasestorage.googleapis.com/v0/b/x/o/events%2Fcover.jpg?alt=media',
    'https://toosterx.com/LOGO/02-boot.webp',
    'https://toosterx.com/XLOGO/Nocoverimage%20set.png',
    'https://toosterx.com/LOGO/Nocoverimage%20set.png.jpg',
    'https://toosterx.com/logo/nocoverimage%20set.png',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)//LOGO/Nocoverimage%20set.png',
    'https://toosterx.com/LOGO/Nocoverimage%E0%A4%A.png',
  ])('不涵蓋：%s', (url) => {
    expect(isDefaultEventCoverUrl(url)).toBe(false);
  });

  it('非字串一律 false', () => {
    expect(isDefaultEventCoverUrl(undefined)).toBe(false);
    expect(isDefaultEventCoverUrl(null)).toBe(false);
    expect(isDefaultEventCoverUrl(123)).toBe(false);
  });
});

describe('listThumbSrc', () => {
  it('預設封面換成打包小圖，其他原樣', () => {
    const thumb = listThumbSrc(DEFAULT_EVENT_COVER_URL);
    expect(thumb).not.toBe(DEFAULT_EVENT_COVER_URL);
    expect(thumb).toContain('default-cover-thumb');
    const other = 'https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg';
    expect(listThumbSrc(other)).toBe(other);
  });
});
