import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getDoc: vi.fn() }));
vi.mock('@/data/firebase', () => ({ getFirebase: async () => ({ db: {} }) }));
vi.mock('firebase/firestore', () => ({ doc: (_db: unknown, ...p: string[]) => ({ path: p.join('/') }), getDoc: mocks.getDoc }));

import { FollowNoticeList, isFollowNotice, readFollowers } from './FollowNoticeList';

const A = 'U' + 'a'.repeat(32);
const B = 'U' + 'b'.repeat(32);

afterEach(() => cleanup());

describe('關注通知', () => {
  it('isFollowNotice 只認 flw_ 開頭', () => {
    expect(isFollowNotice({ _docId: 'flw_20261208' })).toBe(true);
    expect(isFollowNotice({ id: 'FLW_x' })).toBe(true);
    expect(isFollowNotice({ id: 'msg_flw_1' })).toBe(false);
    expect(isFollowNotice(null)).toBe(false);
  });

  it('readFollowers：只收合法 UID、去重、最多 20 人', () => {
    expect(readFollowers(null)).toEqual([]);
    expect(readFollowers({ followers: 'x' })).toEqual([]);
    expect(readFollowers({ followers: [{ uid: A, n: ' 小美 ' }, { uid: A, n: '重複' }, { uid: 'bad', n: 'x' }, null, { uid: B }] }))
      .toEqual([{ uid: A, n: '小美' }, { uid: B, n: '' }]);
    const many = Array.from({ length: 25 }, (_, i) => ({ uid: 'U' + i.toString(16).padStart(32, '0'), n: `n${i}` }));
    expect(readFollowers({ followers: many })).toHaveLength(20);
  });

  it('列出關注者，點一列開對方個人頁；頭像只收 https', async () => {
    mocks.getDoc.mockImplementation(async (ref: { path: string }) => ({
      exists: () => true,
      data: () => ({ pictureUrl: ref.path.endsWith(A) ? 'https://img.example/a.png' : 'javascript:alert(1)' }),
    }));
    const open = vi.fn();
    render(<FollowNoticeList meta={{ followers: [{ uid: A, n: '小美' }, { uid: B, n: '阿明' }] }} onOpenProfile={open} />);
    fireEvent.click(screen.getByText('阿明'));
    expect(open).toHaveBeenCalledWith(B);
    await waitFor(() => expect(mocks.getDoc).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.querySelectorAll('img').length).toBe(1));
    expect(document.querySelector('img')?.getAttribute('src')).toBe('https://img.example/a.png');
  });
});
