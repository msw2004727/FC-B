// fix2：小組選單掛到 body、fixed 定位；下方空間不夠往上開、上下都不夠縮短捲動；點外面、Esc、捲動收起。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeGroupFilterMenu, TeamMemberGroupFilter, type GroupFilterOption } from './TeamMemberGroupFilter';

const options: GroupFilterOption[] = [
  { value: 'all', name: '全部小組', count: 2 },
  ...Array.from({ length: 12 }, (_, i) => ({ value: `sg${i}`, name: `小組 ${i + 1}`, count: 1 })),
];
// 13 項的自然高度：13 × 42 − 2 + 14 = 558，超過上限 320。
const limits = (bottom: number) => ({ top: 56, bottom, viewportW: 360, viewportH: 800, rowW: 318 });

describe('placeGroupFilterMenu', () => {
  it('下方空間夠就往下開，高度照上限 320', () => {
    const p = placeGroupFilterMenu({ top: 120, bottom: 154, left: 36 }, 558, limits(736));
    expect(p).toMatchObject({ up: false, top: 160, left: 36, maxHeight: 320, maxWidth: 288 });
  });

  it('站長 12-08 排序鈕在右邊：最小寬 220px 會超出視窗時往左挪，右邊留 15px', () => {
    const p = placeGroupFilterMenu({ top: 120, bottom: 154, left: 190 }, 130, limits(736));
    expect(p.left).toBe(360 - 15 - 220);
    expect(p.left + p.maxWidth).toBe(360 - 15);
  });

  it('下方 ≥222px 但放不下全部：仍往下開，縮到下方空間、在選單內捲動', () => {
    const p = placeGroupFilterMenu({ top: 449, bottom: 483, left: 36 }, 558, limits(736));
    // 下方 736-8-489=239（≥222）→ 往下、縮成 239
    expect(p).toMatchObject({ up: false, top: 489, maxHeight: 239 });
  });

  it('下方 <222px、上方較多就往上開，選單下緣貼觸發鈕上方 6px', () => {
    const p = placeGroupFilterMenu({ top: 449, bottom: 483, left: 36 }, 558, limits(700));
    expect(p.up).toBe(true);
    expect(p.maxHeight).toBe(320);
    expect(p.top + p.maxHeight).toBe(449 - 6);
  });

  it('上下都不夠：選空間大的一邊，縮到可用高度、在選單內捲動', () => {
    const p = placeGroupFilterMenu({ top: 230, bottom: 264, left: 36 }, 558, limits(576));
    // 下方 576-8-270=298、上方 230-6-64=160 → 往下、縮成 298
    expect(p).toMatchObject({ up: false, top: 270, maxHeight: 298 });
  });

  it('可用空間比 3 項還小時至少保留約 3 項高度', () => {
    const p = placeGroupFilterMenu({ top: 120, bottom: 154, left: 36 }, 558, limits(250));
    expect(p.maxHeight).toBe(138);
  });

  it('項目少時用自然高度，不撐到上限', () => {
    const p = placeGroupFilterMenu({ top: 120, bottom: 154, left: 36 }, 6 * 42 - 2 + 14, limits(736));
    expect(p).toMatchObject({ up: false, maxHeight: 264 });
  });
});

function setup(rect: { top: number; bottom: number; left: number }, navTop: number) {
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(360);
  const nav = document.createElement('nav');
  nav.id = 'bottom-tabs';
  document.body.appendChild(nav);
  const orig = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === nav) return { top: navTop, bottom: navTop + 64, left: 0, right: 360, width: 360, height: 64, x: 0, y: navTop, toJSON() {} } as DOMRect;
    if (this.classList.contains('td-gf-trigger')) return { ...rect, right: rect.left + 140, width: 140, height: 34, x: rect.left, y: rect.top, toJSON() {} } as DOMRect;
    return orig.call(this);
  });
  const onChange = vi.fn();
  const view = render(
    <div class="td-member-management-panel" style="--td-mm-surface:#fff">
      <div class="td-mc-filter">
        <TeamMemberGroupFilter label="依小組篩選" value="all" options={options} onChange={onChange} />
      </div>
      <button type="button" class="outside">外面</button>
    </div>,
  );
  const trigger = screen.getByRole('button', { name: /^依小組篩選/ });
  return { ...view, trigger, onChange, nav };
}

const menu = () => document.body.querySelector<HTMLElement>('.td-gf-menu');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.getElementById('bottom-tabs')?.remove();
});

describe('TeamMemberGroupFilter 掛到 body', () => {
  it('選單掛在 body 的 .legacy-ui 層（不在觸發鈕裡）、帶面板顏色變數、焦點到目前選中', () => {
    const { container, trigger } = setup({ top: 120, bottom: 154, left: 36 }, 736);
    fireEvent.click(trigger);
    const m = menu()!;
    expect(container.contains(m)).toBe(false);
    expect(m.parentElement?.classList.contains('legacy-ui')).toBe(true);
    expect(m.parentElement?.style.getPropertyValue('--td-mm-surface')).toBe('#fff');
    expect(m.classList.contains('is-up')).toBe(false);
    expect(m.style.top).toBe('160px');
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true');
  });

  it('下方 ≥222px 但放不下全部：往下開、縮短內捲', () => {
    const { trigger } = setup({ top: 449, bottom: 483, left: 36 }, 736);
    fireEvent.click(trigger);
    expect(menu()!.classList.contains('is-up')).toBe(false);
    expect(menu()!.style.top).toBe('489px');
    expect(menu()!.style.maxHeight).toBe('239px');
  });

  it('觸發鈕靠近底部導覽（下方 <222px）：往上開', () => {
    const { trigger } = setup({ top: 449, bottom: 483, left: 36 }, 700);
    fireEvent.click(trigger);
    expect(menu()!.classList.contains('is-up')).toBe(true);
    expect(menu()!.style.maxHeight).toBe('320px');
    expect(menu()!.style.top).toBe(`${449 - 6 - 320}px`);
  });

  it('上下都不夠：縮短在選單內捲動', () => {
    const { trigger } = setup({ top: 230, bottom: 264, left: 36 }, 576);
    fireEvent.click(trigger);
    expect(menu()!.classList.contains('is-up')).toBe(false);
    expect(menu()!.style.maxHeight).toBe('298px');
  });

  it('點外面收起、這一下不觸發外面的按鈕；Esc 收起且焦點回觸發鈕', () => {
    const { trigger, container } = setup({ top: 120, bottom: 154, left: 36 }, 736);
    const outside = container.querySelector<HTMLButtonElement>('.outside')!;
    const outsideClick = vi.fn();
    outside.addEventListener('click', outsideClick);
    fireEvent.click(trigger);
    fireEvent.pointerDown(outside);
    fireEvent.click(outside);
    expect(menu()).toBeNull();
    expect(outsideClick).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('選了選項：回呼、收起、焦點回觸發鈕；點選單裡面不算點外面', () => {
    const { trigger, onChange } = setup({ top: 120, bottom: 154, left: 36 }, 736);
    fireEvent.click(trigger);
    const item = screen.getByRole('menuitemradio', { name: /小組 3/ });
    fireEvent.pointerDown(item);
    fireEvent.click(item);
    expect(onChange).toHaveBeenCalledWith('sg2');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('頁面捲動或視窗縮放就收起；選單自己捲動不收', () => {
    const { trigger } = setup({ top: 120, bottom: 154, left: 36 }, 736);
    fireEvent.click(trigger);
    fireEvent.scroll(menu()!);
    expect(menu()).not.toBeNull();
    fireEvent.scroll(window);
    expect(menu()).toBeNull();
    fireEvent.click(trigger);
    fireEvent(window, new Event('resize'));
    expect(menu()).toBeNull();
  });
});
