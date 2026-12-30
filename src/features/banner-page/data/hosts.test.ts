import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canOpenInApp, loadInAppHosts, parseInAppHosts, readInAppHosts } from './hosts';

const SITE = 'a.site.example';
const list = new Set([SITE]);

afterEach(() => vi.unstubAllGlobals());

describe('橫幅核准清單', () => {
  it('只有 https、逐字相同的主機名可以在 App 內開', () => {
    expect(canOpenInApp(`https://${SITE}/start/?a=1#b`, list)).toBe(true);
    for (const bad of [
      `http://${SITE}/`, 'https://site.example/', `https://x.${SITE}/`, `https://${SITE}.evil.example/`, `https://${SITE}./`,
      `https://${SITE}:8443/`, `https://u:p@${SITE}/`, `https://${SITE}@evil.example/`, `javascript:alert(1)`, `//${SITE}/`, '', 'x',
    ]) expect(canOpenInApp(bad, list), bad).toBe(false);
  });

  it('自己的網域就算在清單裡也不行', () => {
    const own = new Set(['toosterx.com', 'next.toosterx.com', 'fc-b.pages.dev', location.hostname]);
    for (const host of own) expect(canOpenInApp(`https://${host}/`, own), host).toBe(false);
  });

  it('清單有任何一筆格式不對就整份不用', () => {
    expect([...parseInAppHosts([SITE])]).toEqual([SITE]);
    for (const bad of [
      undefined, null, 'a.site.example', {}, [SITE, 1], [SITE, '*.site.example'], [SITE, `https://${SITE}`], [SITE, `${SITE}/x`],
      [SITE, 'A.site.example'], [SITE, 'localhost'], [SITE, 'toosterx.com'], [SITE, 'x.pages.dev'], [SITE, '1.2.3.4'],
    ]) expect(parseInAppHosts(bad).size, JSON.stringify(bad)).toBe(0);
  });

  it('讀不到、不是 200、不是 JSON 都當成空清單，不丟錯', async () => {
    const answers = [
      () => Promise.reject(new Error('offline')),
      () => Promise.resolve(new Response('{}', { status: 500 })),
      () => Promise.resolve(new Response('<html>')),
      () => Promise.resolve(new Response('null')),
    ];
    for (const answer of answers) {
      vi.stubGlobal('fetch', vi.fn(answer));
      expect((await loadInAppHosts()).size).toBe(0);
    }
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    expect(await readInAppHosts()).toBeNull();
    const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ inAppHosts: [SITE] }))));
    vi.stubGlobal('fetch', fetch);
    expect([...(await loadInAppHosts())]).toEqual([SITE]);
    expect(fetch).toHaveBeenCalledWith('/runtime-config.json', expect.objectContaining({ cache: 'no-store' }));
  });

  it('正式設定檔的清單可用，而且只有站長同意的網站', () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), 'public/runtime-config.json'), 'utf8')) as { inAppHosts: string[] };
    expect([...parseInAppHosts(config.inAppHosts)]).toEqual(['toosterx-dates.mazdarxb.chatgpt.site']);
  });
});
