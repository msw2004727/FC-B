// 首頁右下光球開關（站台顯示設定 contactFab）：依監看結果掛載／卸載；設定模組下載失敗照原本顯示；
// 浮球元件延後下載（不得靜態 import ContactOwnerEntry）。
import { act, cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const w = vi.hoisted(() => ({ cb: null as null | ((on: boolean) => void), stopped: 0, field: '' }));
vi.mock('@/data/site-display', () => ({
  watchSiteDisplayFlag: vi.fn((field: string, cb: (on: boolean) => void) => {
    w.field = field;
    w.cb = cb;
    return () => {
      w.stopped += 1;
    };
  }),
}));
vi.mock('./ContactOwnerEntry', () => ({ ContactOwnerEntry: () => <button type="button">聯繫站長</button> }));

import { ContactOwnerGate } from './ContactOwnerGate';

beforeEach(() => {
  w.cb = null;
  w.stopped = 0;
  w.field = '';
});
afterEach(cleanup);

describe('ContactOwnerGate', () => {
  it('監看回呼前不畫；回呼開才出現、回呼關就收起', async () => {
    render(<ContactOwnerGate signedIn={false} />);
    await waitFor(() => expect(w.cb).not.toBeNull());
    expect(w.field).toBe('contactFab');
    expect(screen.queryByText('聯繫站長')).toBeNull();
    act(() => w.cb!(true));
    expect(await screen.findByText('聯繫站長')).toBeTruthy();
    act(() => w.cb!(false));
    await waitFor(() => expect(screen.queryByText('聯繫站長')).toBeNull());
  });
  it('回呼關：一直不畫', async () => {
    render(<ContactOwnerGate signedIn={false} />);
    await waitFor(() => expect(w.cb).not.toBeNull());
    act(() => w.cb!(false));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('聯繫站長')).toBeNull();
  });
  it('卸載時取消監看', async () => {
    const r = render(<ContactOwnerGate signedIn={false} />);
    await waitFor(() => expect(w.cb).not.toBeNull());
    r.unmount();
    expect(w.stopped).toBe(1);
  });
  it('不靜態 import 浮球元件（只留型別），浮球不進首頁主程式', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/features/home/components/ContactOwnerGate.tsx'), 'utf8');
    expect(src).not.toMatch(/^import\s+(?!type\b)[^;]*from\s+['"]\.\/ContactOwnerEntry['"]/m);
    expect(src).toContain("import('./ContactOwnerEntry')");
  });
});
