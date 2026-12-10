import { act, render, waitFor } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import type { CheerPorts, MyCheers } from '../data/cheer-repo';
import { useCheers, type CheerView } from './use-cheers';

function makePorts(overrides: Partial<CheerPorts> = {}) {
  const base = {
    readCounts: vi.fn(async (_cid: string) => ({}) as Record<string, number>),
    readMine: vi.fn(async (_cid: string, _uid: string) => ({ exists: false, ids: [] }) as MyCheers),
    toggle: vi.fn(async (_cid: string, _uid: string, _enId: string, _op: 'add' | 'remove', _first: boolean) => {}),
  };
  return { ...base, ...overrides } as typeof base;
}

async function flushAll() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

interface HarnessProps {
  ports: CheerPorts | null;
  cid: string;
  uid: string | null;
  open: boolean;
  onSignIn: () => void;
  onFail: () => void;
  onView: (v: CheerView) => void;
}

function Harness(props: HarnessProps) {
  const v = useCheers({
    ports: props.ports,
    cid: props.cid,
    uid: props.uid,
    open: props.open,
    onSignIn: props.onSignIn,
    onFail: props.onFail,
  });
  props.onView(v);
  return <div data-testid="root" data-ready={v.ready ? 'y' : 'n'} data-busy={v.busy ? 'y' : 'n'} data-counts={JSON.stringify(v.counts)} data-mine={[...v.mine].join(',')} />;
}

describe('useCheers', () => {
  it('open=false 不讀；open 變 true 才讀，各一次；收起再展開不重讀', async () => {
    const ports = makePorts();
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    const { rerender } = render(<Harness ports={ports} cid="c" uid="u1" open={false} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    expect(ports.readCounts).not.toHaveBeenCalled();
    expect(ports.readMine).not.toHaveBeenCalled();
    expect(view!.ready).toBe(false);

    await act(async () => {
      rerender(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    expect(ports.readCounts).toHaveBeenCalledTimes(1);
    expect(ports.readMine).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(view!.ready).toBe(true));

    await act(async () => {
      rerender(<Harness ports={ports} cid="c" uid="u1" open={false} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await act(async () => {
      rerender(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    expect(ports.readCounts).toHaveBeenCalledTimes(1);
    expect(ports.readMine).toHaveBeenCalledTimes(1);
  });

  it('ports=null：永不讀、ready 恆 false', async () => {
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={null} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    expect(view!.ready).toBe(false);
  });

  it('沒登入 press → onSignIn、toggle 不呼叫、readMine 不呼叫', async () => {
    const ports = makePorts();
    const onSignIn = vi.fn();
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid={null} open={true} onSignIn={onSignIn} onFail={vi.fn()} onView={onView} />);
    });
    expect(ports.readMine).not.toHaveBeenCalled();
    await waitFor(() => expect(view!.ready).toBe(true));
    await act(async () => { view!.press('a'); });
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(ports.toggle).not.toHaveBeenCalled();
    expect(view!.mine.has('a')).toBe(false);
    expect(view!.counts.a).toBeUndefined();
  });

  it('第一次 press 用 first=true、counts+1、mine 有；冷卻後第二次另一隊用 first=false', async () => {
    vi.useFakeTimers();
    try {
      const ports = makePorts();
      let view: CheerView | null = null;
      const onView = (v: CheerView) => { view = v; };
      await act(async () => {
        render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
      });
      await flushAll();
      expect(view!.ready).toBe(true);

      await act(async () => { view!.press('a'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenNthCalledWith(1, 'c', 'u1', 'a', 'add', true);
      expect(view!.counts.a).toBe(1);
      expect(view!.mine.has('a')).toBe(true);
      expect(view!.busy).toBe(true);

      await act(async () => { vi.advanceTimersByTime(2200); });
      await flushAll();
      expect(view!.busy).toBe(false);

      await act(async () => { view!.press('b'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenNthCalledWith(2, 'c', 'u1', 'b', 'add', false);
      expect(view!.counts.b).toBe(1);
      expect(view!.mine.has('b')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('已支持再按 → toggle(cid, uid, enId, remove, false)、counts 立即減 1、mine 移除', async () => {
    const ports = makePorts({
      readCounts: vi.fn(async () => ({ a: 3 }) as Record<string, number>),
      readMine: vi.fn(async () => ({ exists: true, ids: ['a'] }) as MyCheers),
    });
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await waitFor(() => expect(view!.mine.has('a')).toBe(true));
    expect(view!.counts.a).toBe(3);

    await act(async () => { view!.press('a'); });
    expect(ports.toggle).toHaveBeenCalledWith('c', 'u1', 'a', 'remove', false);
    expect(view!.counts.a).toBe(2);
    expect(view!.mine.has('a')).toBe(false);
  });

  it('收回後（冷卻過了）再按 → 用 add', async () => {
    vi.useFakeTimers();
    try {
      const ports = makePorts({
        readCounts: vi.fn(async () => ({ a: 3 }) as Record<string, number>),
        readMine: vi.fn(async () => ({ exists: true, ids: ['a'] }) as MyCheers),
      });
      let view: CheerView | null = null;
      const onView = (v: CheerView) => { view = v; };
      await act(async () => {
        render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
      });
      await flushAll();
      expect(view!.ready).toBe(true);

      await act(async () => { view!.press('a'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenNthCalledWith(1, 'c', 'u1', 'a', 'remove', false);
      expect(view!.counts.a).toBe(2);
      expect(view!.mine.has('a')).toBe(false);

      await act(async () => { vi.advanceTimersByTime(2200); });
      await flushAll();
      expect(view!.busy).toBe(false);

      await act(async () => { view!.press('a'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenNthCalledWith(2, 'c', 'u1', 'a', 'add', false);
      expect(view!.counts.a).toBe(3);
      expect(view!.mine.has('a')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('toggle reject → 還原計數與 mine、onFail、readCounts 再讀一次', async () => {
    const toggleFn = vi.fn(async () => { throw new Error('boom'); });
    const ports = makePorts({ toggle: toggleFn });
    const onFail = vi.fn();
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={onFail} onView={onView} />);
    });
    expect(ports.readCounts).toHaveBeenCalledTimes(1);
    expect(ports.readMine).toHaveBeenCalledTimes(1);

    await act(async () => { view!.press('a'); });
    expect(onFail).toHaveBeenCalledTimes(1);
    await flushAll();
    expect(ports.readCounts).toHaveBeenCalledTimes(2);
    expect(ports.readMine).toHaveBeenCalledTimes(2);
    expect(view!.counts.a).toBeUndefined();
    expect(view!.mine.has('a')).toBe(false);
    expect(view!.busy).toBe(false);
  });

  it('remove 失敗 → 計數加回、mine 加回、onFail', async () => {
    const toggleFn = vi.fn(async () => { throw new Error('boom'); });
    const onFail = vi.fn();
    const ports = makePorts({
      readCounts: vi.fn(async () => ({ a: 3 }) as Record<string, number>),
      readMine: vi.fn(async () => ({ exists: true, ids: ['a'] }) as MyCheers),
      toggle: toggleFn,
    });
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={onFail} onView={onView} />);
    });
    await waitFor(() => expect(view!.mine.has('a')).toBe(true));
    expect(view!.counts.a).toBe(3);

    await act(async () => { view!.press('a'); });
    expect(toggleFn).toHaveBeenCalledWith('c', 'u1', 'a', 'remove', false);
    expect(onFail).toHaveBeenCalledTimes(1);
    await flushAll();
    expect(view!.counts.a).toBe(3);
    expect(view!.mine.has('a')).toBe(true);
  });

  it('送出中連按兩次同一隊 → toggle 只呼叫一次', async () => {
    let resolveToggle: () => void = () => {};
    const toggleFn = vi.fn((_c: string, _u: string, _e: string, _op: 'add' | 'remove', _f: boolean) => new Promise<void>((res) => { resolveToggle = () => res(); }));
    const ports = makePorts({ toggle: toggleFn });
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await waitFor(() => expect(view!.ready).toBe(true));
    await act(async () => { view!.press('a'); });
    expect(view!.busy).toBe(true);
    await act(async () => { view!.press('a'); });
    expect(toggleFn).toHaveBeenCalledTimes(1);
    await act(async () => { resolveToggle(); });
    await flushAll();
    expect(toggleFn).toHaveBeenCalledTimes(1);
  });

  it('送出中按別隊也先擋住（first 旗標未定）', async () => {
    let resolveToggle: () => void = () => {};
    const toggleFn = vi.fn((_c: string, _u: string, _e: string, _op: 'add' | 'remove', _f: boolean) => new Promise<void>((res) => { resolveToggle = () => res(); }));
    const ports = makePorts({ toggle: toggleFn });
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await waitFor(() => expect(view!.ready).toBe(true));
    await act(async () => { view!.press('a'); });
    await act(async () => { view!.press('b'); });
    expect(toggleFn).toHaveBeenCalledTimes(1);
    expect(view!.mine.has('b')).toBe(false);
    await act(async () => { resolveToggle(); });
    await flushAll();
  });

  it('成功後 2200ms 內 busy=true 且連按不重送；過了 busy=false、可以再按', async () => {
    vi.useFakeTimers();
    try {
      const ports = makePorts();
      let view: CheerView | null = null;
      const onView = (v: CheerView) => { view = v; };
      await act(async () => {
        render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
      });
      await flushAll();
      expect(view!.ready).toBe(true);

      await act(async () => { view!.press('a'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenCalledTimes(1);
      expect(view!.busy).toBe(true);

      await act(async () => { view!.press('b'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenCalledTimes(1);
      expect(view!.busy).toBe(true);

      await act(async () => { vi.advanceTimersByTime(2199); });
      expect(view!.busy).toBe(true);

      await act(async () => { vi.advanceTimersByTime(1); });
      expect(view!.busy).toBe(false);

      await act(async () => { view!.press('b'); });
      await flushAll();
      expect(ports.toggle).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('逾時：10 秒後還原＋onFail＋重讀；晚到 resolve 再重讀不再提示', async () => {
    vi.useFakeTimers();
    try {
      let resolveToggle: () => void = () => {};
      const toggleFn = vi.fn((_c: string, _u: string, _e: string, _op: 'add' | 'remove', _f: boolean) =>
        new Promise<void>((res) => { resolveToggle = () => res(); }));
      const onFail = vi.fn();
      const readCounts = vi.fn(async () => ({} as Record<string, number>));
      const readMine = vi.fn(async () => ({ exists: false, ids: [] }) as MyCheers);
      const ports = makePorts({ readCounts, readMine, toggle: toggleFn });
      let view: CheerView | null = null;
      const onView = (v: CheerView) => { view = v; };
      await act(async () => {
        render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={onFail} onView={onView} />);
      });
      await flushAll();
      expect(view!.ready).toBe(true);
      expect(readCounts).toHaveBeenCalledTimes(1);
      expect(readMine).toHaveBeenCalledTimes(1);

      await act(async () => { view!.press('a'); });
      await flushAll();
      expect(toggleFn).toHaveBeenCalledTimes(1);
      expect(view!.busy).toBe(true);
      expect(view!.counts.a).toBe(1);
      expect(view!.mine.has('a')).toBe(true);

      await act(async () => { vi.advanceTimersByTime(10000); });
      await flushAll();
      expect(onFail).toHaveBeenCalledTimes(1);
      expect(view!.counts.a).toBeUndefined();
      expect(view!.mine.has('a')).toBe(false);
      expect(view!.busy).toBe(false);
      expect(readCounts).toHaveBeenCalledTimes(2);
      expect(readMine).toHaveBeenCalledTimes(2);

      await act(async () => { resolveToggle(); });
      await flushAll();
      expect(onFail).toHaveBeenCalledTimes(1);
      expect(readCounts).toHaveBeenCalledTimes(3);
      expect(readMine).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
