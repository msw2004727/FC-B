// 賽事卡片表單送出中（站長 11-30「俱樂部與賽事全補」）：只讓按下的那顆（儲存／刪除）轉圈，另一顆只停用。
import { cleanup, render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TournamentCard } from '../data/card-model';
import { TournamentCardForm } from './TournamentCardForm';

vi.mock('@/i18n/i18n', () => ({
  getCurrentLocale: () => 'zh-TW',
  useT: () => (key: string) => key,
  lt: (_key: string, fallback?: string) => fallback ?? _key,
  useLegacyT: () => (_key: string, fallback?: string) => fallback ?? _key,
}));

afterEach(cleanup);

const card: TournamentCard = {
  id: 't1',
  name: '示範盃',
  type: 'friendly',
  startDate: '2026-12-01',
  endDate: '2026-12-02',
  url: '',
  image: '',
  imagePath: '',
};

function draw(busy: boolean, busyAction?: 'save' | 'delete' | null) {
  render(
    <TournamentCardForm
      card={card}
      busy={busy}
      busyAction={busyAction}
      onSubmit={vi.fn()}
      onDelete={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return {
    save: document.getElementById('tc-save') as HTMLButtonElement,
    del: document.getElementById('tc-delete') as HTMLButtonElement,
  };
}

describe('TournamentCardForm 送出中', () => {
  it('儲存中：儲存鈕換字＋轉圈、aria-busy；刪除只停用', () => {
    const { save, del } = draw(true, 'save');
    expect(save.textContent).toContain('tournaments.form.saving');
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect(save.querySelector('.busy-spinner')).not.toBeNull();
    expect(del.disabled).toBe(true);
    expect(del.querySelector('.busy-spinner')).toBeNull();
  });

  it('刪除中：刪除鈕轉圈、aria-busy；儲存鈕不換字也不轉', () => {
    const { save, del } = draw(true, 'delete');
    expect(del.getAttribute('aria-busy')).toBe('true');
    expect(del.querySelector('.busy-spinner')).not.toBeNull();
    expect(save.disabled).toBe(true);
    expect(save.textContent).toContain('tournaments.form.save');
    expect(save.textContent).not.toContain('tournaments.form.saving');
    expect(save.querySelector('.busy-spinner')).toBeNull();
  });

  it('沒傳 busyAction 時 busy 照舊視為儲存中', () => {
    const { save } = draw(true);
    expect(save.textContent).toContain('tournaments.form.saving');
    expect(save.querySelector('.busy-spinner')).not.toBeNull();
  });
});
