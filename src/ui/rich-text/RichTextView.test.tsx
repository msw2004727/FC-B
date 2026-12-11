// 富文字顯示器與 PDF 附件列：照文件畫、不畫不合格節點、連結與外部圖片的安全行為。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RichFileList, formatFileSize } from './RichFileList';
import { groupBlocks, RichTextView } from './RichTextView';

const LABELS = { showImage: '點一下顯示圖片', imageAlt: '規則圖片' };
const FILE_LABELS = { title: '附件', open: '開啟', remove: (n: string) => `刪除 ${n}`, add: '上傳 PDF（2/5）' };

afterEach(cleanup);

describe('RichTextView', () => {
  it('小標、清單、段落與文字格式照文件畫出', () => {
    const { container } = render(
      <RichTextView
        labels={LABELS}
        doc={{ v: 1, blocks: [
          { k: 'h', s: [{ t: '報到' }] },
          { k: 'li', s: [{ t: '甲' }] },
          { k: 'li', s: [{ t: '乙', b: 1, c: 'red', bg: 'orange', sz: 'l', i: 1 }] },
          { k: 'p', s: [{ t: '丙' }] },
        ] }}
      />,
    );
    expect(container.querySelector('h3')?.textContent).toBe('報到');
    expect(container.querySelectorAll('ul')).toHaveLength(1);
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('li:nth-child(2) span')?.className).toBe('rt-b rt-i rt-l rt-c-red rt-bg rt-bg-orange');
    expect(container.querySelector('p')?.textContent).toBe('丙');
    expect(container.querySelector('[style]')).toBeNull();
  });

  it('文字裡的 HTML 只當文字顯示；不合格節點略過', () => {
    const { container } = render(
      <RichTextView labels={LABELS} doc={{ v: 1, blocks: [{ k: 'p', s: [{ t: '<img src=x onerror=alert(1)>' }, { t: 'x', href: 'javascript:alert(1)' }] }] }} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('不是文件就不畫', () => {
    const { container } = render(<RichTextView labels={LABELS} doc="<b>x</b>" />);
    expect(container.innerHTML).toBe('');
  });

  it('連結開新分頁、不帶來源，後面顯示網域', () => {
    render(<RichTextView labels={LABELS} doc={{ v: 1, blocks: [{ k: 'p', s: [{ t: '地圖', href: 'https://maps.google.com/x' }] }] }} />);
    const a = screen.getByRole('link');
    expect(a.getAttribute('href')).toBe('https://maps.google.com/x');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc');
    expect(a.textContent).toBe('地圖maps.google.com');
  });

  it('外部圖片點了才載入，載入不帶來源；失敗改成連結', () => {
    const { container } = render(<RichTextView labels={LABELS} doc={{ v: 1, blocks: [{ k: 'p', s: [{ img: 'https://i.imgur.com/a.png' }] }] }} />);
    expect(container.querySelector('img')).toBeNull();
    const btn = screen.getByRole('button', { name: /點一下顯示圖片/ });
    expect(btn.textContent).toContain('i.imgur.com');
    fireEvent.click(btn);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://i.imgur.com/a.png');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img?.getAttribute('alt')).toBe('規則圖片');
    fireEvent.error(img as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://i.imgur.com/a.png');
  });

  it('@俱樂部：有 onOpenClub 是按鈕、回傳 id；沒有就只是文字', () => {
    const doc = { v: 1, blocks: [{ k: 'p', s: [{ club: 'tm_1', name: '藍鯨' }] }] };
    const open = vi.fn();
    const { unmount } = render(<RichTextView labels={LABELS} doc={doc} onOpenClub={open} />);
    fireEvent.click(screen.getByRole('button', { name: '@藍鯨' }));
    expect(open).toHaveBeenCalledWith('tm_1');
    unmount();
    render(<RichTextView labels={LABELS} doc={doc} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('@藍鯨').tagName).toBe('SPAN');
  });

  it('groupBlocks：連續 li 合併，被其他區塊隔開就分開', () => {
    const g = groupBlocks([{ k: 'li', s: [] }, { k: 'li', s: [] }, { k: 'p', s: [] }, { k: 'li', s: [] }]);
    expect(g.map((x) => ('list' in x ? `list${x.list.length}` : x.block.k))).toEqual(['list2', 'p', 'list1']);
  });
});

describe('RichFileList', () => {
  const files = [{ id: 'f1', name: '競賽規程.pdf', size: 1887436, at: 1 }, { id: 'f2', name: '場地圖.pdf', size: 655360, at: 2 }];

  it('顯示模式：每份有大小與「開啟」；沒有檔案就不畫', () => {
    const open = vi.fn();
    const { container, unmount } = render(<RichFileList files={files} mode="view" labels={FILE_LABELS} onOpen={open} />);
    expect(container.textContent).toContain('1.8 MB');
    expect(container.textContent).toContain('640 KB');
    fireEvent.click(screen.getAllByRole('button', { name: '開啟' })[1] as HTMLElement);
    expect(open).toHaveBeenCalledWith(files[1]);
    expect(screen.queryByRole('button', { name: /上傳/ })).toBeNull();
    unmount();
    expect(render(<RichFileList files={[]} mode="view" labels={FILE_LABELS} />).container.innerHTML).toBe('');
  });

  it('編輯模式：刪除鈕、上傳中進度、上傳鈕可停用', () => {
    const remove = vi.fn();
    const add = vi.fn();
    render(<RichFileList files={files} mode="edit" labels={FILE_LABELS} uploading={{ name: '雨天備案.pdf', percent: 62.4 }} onRemove={remove} onAdd={add} />);
    fireEvent.click(screen.getByRole('button', { name: '刪除 場地圖.pdf' }));
    expect(remove).toHaveBeenCalledWith(files[1]);
    const bar = screen.getByRole('progressbar', { name: '雨天備案.pdf' });
    expect(bar.getAttribute('aria-valuenow')).toBe('62');
    fireEvent.click(screen.getByRole('button', { name: '上傳 PDF（2/5）' }));
    expect(add).toHaveBeenCalled();
    cleanup();
    render(<RichFileList files={files} mode="edit" labels={FILE_LABELS} addDisabled onAdd={add} />);
    expect((screen.getByRole('button', { name: '上傳 PDF（2/5）' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('formatFileSize', () => {
    expect(formatFileSize(10)).toBe('1 KB');
    expect(formatFileSize(1024 * 1024 * 9.96)).toBe('10.0 MB');
    expect(formatFileSize(-1)).toBe('');
  });
});

describe('小修', () => {
  it('RichFileList 的 aria-describedby 用索引，檔名 id 不含空白', () => {
    render(<RichFileList files={[{ id: 'a b', name: '檔名.pdf', size: 1, at: 1 }]} mode="view" labels={FILE_LABELS} />);
    const btn = screen.getByRole('button', { name: '開啟' });
    const desc = btn.getAttribute('aria-describedby') ?? '';
    expect(desc).not.toBe('');
    expect(desc).not.toContain(' ');
    const target = document.getElementById(desc);
    expect(target?.textContent).toBe('檔名.pdf');
  });
});
