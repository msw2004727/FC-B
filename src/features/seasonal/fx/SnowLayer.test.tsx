// 下雪效果可單獨存在：沒有主題也有落雪畫布與雪人；積雪進度會交給有開的主題（屋頂、緞帶跟著變白）。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

const got = vi.hoisted(() => ({ hosts: null as null | (() => HTMLElement[]) }));
vi.mock('../xmas/xmas-snow', () => ({ startSnow: (_c: unknown, hosts: () => HTMLElement[]) => { got.hosts = hosts; return () => undefined; } }));

import { NewYearDeco } from '../newyear/NewYearDeco';
import { XmasDeco } from '../xmas/XmasDeco';
import { SnowLayer } from './SnowLayer';

afterEach(cleanup);
const classes = (): string[] => got.hosts!().map((el) => el.className);

describe('SnowLayer', () => {
  it('沒有主題：一張落雪畫布加一隻雪人，不可點', () => {
    const { container } = render(<SnowLayer />);
    expect(container.querySelectorAll('canvas.xd-snow')).toHaveLength(1);
    expect(container.querySelector('.xd-smh .xd-sm')).not.toBeNull();
    expect(container.querySelector('a, button, [tabindex]')).toBeNull();
    expect(classes()).toEqual(['xd xd-smh']);
  });
  it('搭配跨年或聖誕：主題容器也收到積雪進度', () => {
    render(<><NewYearDeco /><SnowLayer /></>);
    expect(classes()).toEqual(expect.arrayContaining(['ny ny-city', 'xd xd-smh']));
    cleanup();
    render(<><XmasDeco /><SnowLayer /></>);
    expect(classes()).toEqual(expect.arrayContaining(['xd xd-bump', 'xd xd-corner', 'xd xd-smh']));
  });
});
