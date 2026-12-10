import { act, render, waitFor } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import type { CheerPorts, MyCheers } from '../data/cheer-repo';
import { useCheers, type CheerView } from './use-cheers';

function makePorts(overrides: Partial<CheerPorts> = {}) {
  const base = {
    readCounts: vi.fn(async (_cid: string) => ({}) as Record<string, number>),
    readMine: vi.fn(async (_cid: string, _uid: string) => ({ exists: false, ids: [] }) as MyCheers),
    cast: vi.fn(async (_cid: string, _uid: string, _enId: string, _first: boolean) => {}),
  };
  return { ...base, ...overrides } as typeof base;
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
  return <div data-testid="root" data-ready={v.ready ? 'y' : 'n'} data-counts={JSON.stringify(v.counts)} data-mine={[...v.mine].join(',')} />;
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

  it('沒登入 press → onSignIn、cast 不呼叫、readMine 不呼叫', async () => {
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
    expect(ports.cast).not.toHaveBeenCalled();
    expect(view!.mine.has('a')).toBe(false);
    expect(view!.counts.a).toBeUndefined();
  });

  it('第一次 press 用 first=true、counts+1、mine 有；第二次另一隊用 first=false', async () => {
    const ports = makePorts();
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await waitFor(() => expect(view!.ready).toBe(true));

    await act(async () => { view!.press('a'); });
    expect(ports.cast).toHaveBeenNthCalledWith(1, 'c', 'u1', 'a', true);
    expect(view!.counts.a).toBe(1);
    expect(view!.mine.has('a')).toBe(true);

    await act(async () => { view!.press('b'); });
    expect(ports.cast).toHaveBeenNthCalledWith(2, 'c', 'u1', 'b', false);
    expect(view!.counts.b).toBe(1);
    expect(view!.mine.has('b')).toBe(true);
  });

  it('已支持再 press 同一隊 → 不呼叫 cast', async () => {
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
    expect(ports.cast).not.toHaveBeenCalled();
    expect(view!.counts.a).toBe(3);
  });

  it('cast reject → 還原計數與 mine、onFail、readCounts 再讀一次', async () => {
    const cast = vi.fn(async () => { throw new Error('boom'); });
    const ports = makePorts({ cast });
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
    await act(async () => {});
    expect(ports.readCounts).toHaveBeenCalledTimes(2);
    expect(ports.readMine).toHaveBeenCalledTimes(2);
    expect(view!.counts.a).toBeUndefined();
    expect(view!.mine.has('a')).toBe(false);
  });

  it('送出中連按兩次同一隊 → cast 只呼叫一次', async () => {
    let resolveCast: () => void = () => {};
    const cast = vi.fn((_c: string, _u: string, _e: string, _f: boolean) => new Promise<void>((res) => { resolveCast = () => res(); }));
    const ports = makePorts({ cast });
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await act(async () => { view!.press('a'); });
    await act(async () => { view!.press('a'); });
    expect(cast).toHaveBeenCalledTimes(1);
    await act(async () => { resolveCast(); });
    expect(cast).toHaveBeenCalledTimes(1);
  });
  it('送出中按別隊也先擋住（first 旗標未定，避免兩筆都當第一次）', async () => {
    let resolveCast: () => void = () => {};
    const cast = vi.fn((_c: string, _u: string, _e: string, _f: boolean) => new Promise<void>((res) => { resolveCast = () => res(); }));
    const ports = makePorts({ cast });
    let view: CheerView | null = null;
    const onView = (v: CheerView) => { view = v; };
    await act(async () => {
      render(<Harness ports={ports} cid="c" uid="u1" open={true} onSignIn={vi.fn()} onFail={vi.fn()} onView={onView} />);
    });
    await act(async () => { view!.press('a'); });
    await act(async () => { view!.press('b'); });
    expect(cast).toHaveBeenCalledTimes(1);
    expect(view!.mine.has('b')).toBe(false);
    await act(async () => { resolveCast(); });
    await act(async () => { view!.press('b'); });
    expect(cast).toHaveBeenNthCalledWith(2, 'c', 'u1', 'b', false);
  });
});
