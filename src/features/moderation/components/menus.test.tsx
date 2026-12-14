import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, getAllByRole as _unused } from '@testing-library/preact';

const t = (k: string, p?: Record<string, string | number>): string =>
  p && typeof p.name === 'string' ? `${k}:${p.name}` : k;

vi.mock('../moderation-i18n', () => ({
  useModerationT: () => t,
  getModerationT: async () => t,
}));

const isBlockedMock = vi.fn<(uid: string) => boolean>(() => false);
vi.mock('../data/use-blocks', () => ({
  useBlocks: () => ({
    loaded: true,
    isBlocked: (uid: string) => isBlockedMock(uid),
    list: [],
    isBusy: () => false,
  }),
}));

vi.mock('../actions', () => ({
  openReportSheet: vi.fn(),
  confirmBlock: vi.fn(),
  confirmUnblock: vi.fn(),
}));

import { PersonMoreMenu, CommentMoreMenu, ReportOnlyMenu } from './menus';
import { openReportSheet } from '../actions';

const openReportSheetMock = openReportSheet as unknown as ReturnType<typeof vi.fn>;

function makePeer(uid = 'U123', name = 'Alice'): { uid: string; name: string; photo: string | null } {
  return { uid, name, photo: null };
}

describe('PersonMoreMenu', () => {
  beforeEach(() => {
    isBlockedMock.mockReturnValue(false);
    vi.clearAllMocks();
  });
  afterEach(() => cleanup());

  it('點開順序：report 在上、block 在下', () => {
    const { getByLabelText, getAllByRole } = render(
      <PersonMoreMenu peer={makePeer()} targetType="user" />,
    );
    fireEvent.click(getByLabelText('more'));
    const items = getAllByRole('menuitem');
    expect(items[0]!.textContent).toContain('report');
    expect(items[1]!.textContent).toContain('block');
  });

  it('已封鎖顯示 unblock', () => {
    isBlockedMock.mockReturnValue(true);
    const { getByLabelText, getAllByRole } = render(
      <PersonMoreMenu peer={makePeer()} targetType="user" />,
    );
    fireEvent.click(getByLabelText('more'));
    const items = getAllByRole('menuitem');
    expect(items[1]!.textContent).toContain('unblock');
  });

  it('點 report 呼叫 openReportSheet', () => {
    const { getByLabelText, getAllByRole } = render(
      <PersonMoreMenu peer={makePeer()} targetType="pmPeer" />,
    );
    fireEvent.click(getByLabelText('more'));
    const items = getAllByRole('menuitem');
    fireEvent.click(items[0]!);
    expect(openReportSheetMock).toHaveBeenCalledWith({ targetType: 'pmPeer', uid: 'U123' }, expect.any(AbortSignal));
  });

  it('選單卸載（換頁）時，傳給檢舉表單的 signal 會中止', () => {
    const { getByLabelText, getAllByRole, unmount } = render(
      <PersonMoreMenu peer={makePeer()} targetType="user" />,
    );
    fireEvent.click(getByLabelText('more'));
    fireEvent.click(getAllByRole('menuitem')[0]!);
    const signal = openReportSheetMock.mock.calls[0]![1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });
});

describe('CommentMoreMenu', () => {
  beforeEach(() => {
    isBlockedMock.mockReturnValue(false);
    vi.clearAllMocks();
  });
  afterEach(() => cleanup());

  it('own 只有 deleteComment', () => {
    const onDeleteOwn = vi.fn();
    const { getByLabelText, getAllByRole } = render(
      <CommentMoreMenu
        eventId="E1"
        commentId="C1"
        authorUid="U123"
        authorName="Alice"
        authorPhoto={null}
        own
        onDeleteOwn={onDeleteOwn}
      />,
    );
    fireEvent.click(getByLabelText('more'));
    const items = getAllByRole('menuitem');
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toContain('deleteComment');
    fireEvent.click(items[0]!);
    expect(onDeleteOwn).toHaveBeenCalled();
  });

  it('別人有 reportComment 與 blockName:名字', () => {
    const { getByLabelText, getAllByRole } = render(
      <CommentMoreMenu
        eventId="E1"
        commentId="C1"
        authorUid="U123"
        authorName="Alice"
        authorPhoto={null}
        own={false}
        onDeleteOwn={() => undefined}
      />,
    );
    fireEvent.click(getByLabelText('more'));
    const items = getAllByRole('menuitem');
    expect(items[0]!.textContent).toContain('reportComment');
    expect(items[1]!.textContent).toContain('blockName:Alice');
  });

  it('authorUid 空只有檢舉', () => {
    const { getByLabelText, getAllByRole } = render(
      <CommentMoreMenu
        eventId="E1"
        commentId="C1"
        authorUid=""
        authorName=""
        authorPhoto={null}
        own={false}
        onDeleteOwn={() => undefined}
      />,
    );
    fireEvent.click(getByLabelText('more'));
    const items = getAllByRole('menuitem');
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toContain('reportComment');
  });
});

describe('ReportOnlyMenu', () => {
  afterEach(() => cleanup());

  it('event 顯示 reportEvent', () => {
    const { getByLabelText, getAllByRole } = render(
      <ReportOnlyMenu target={{ targetType: 'event', eventId: 'E1' }} />,
    );
    fireEvent.click(getByLabelText('more'));
    expect(getAllByRole('menuitem')[0]!.textContent).toContain('reportEvent');
  });

  it('team 顯示 reportClub', () => {
    const { getByLabelText, getAllByRole } = render(
      <ReportOnlyMenu target={{ targetType: 'team', teamId: 'T1' }} />,
    );
    fireEvent.click(getByLabelText('more'));
    expect(getAllByRole('menuitem')[0]!.textContent).toContain('reportClub');
  });
});

describe('MoreMenu Escape 關閉', () => {
  afterEach(() => cleanup());

  it('Escape 關閉選單', () => {
    const { getByLabelText, getAllByRole, queryAllByRole } = render(
      <PersonMoreMenu peer={makePeer()} targetType="user" />,
    );
    fireEvent.click(getByLabelText('more'));
    expect(getAllByRole('menuitem').length).toBeGreaterThan(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryAllByRole('menuitem')).toHaveLength(0);
  });
});

// 避免未使用匯入警告（placeholder）
void _unused;
