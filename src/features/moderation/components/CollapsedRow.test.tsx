import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/preact';
import { CollapsedRow } from './CollapsedRow';

vi.mock('../moderation-i18n', () => ({
  useModerationT: () => (k: string, p?: { n?: number }) =>
    p?.n !== undefined ? `${k}:${p.n}` : k,
}));

describe('CollapsedRow', () => {
  it('comment kind shows foldedComment and base class', () => {
    const { container } = render(
      <CollapsedRow kind="comment" expanded={false} onToggle={() => undefined} />,
    );
    const el = container.firstChild as HTMLElement;
    expect(el.className).toBe('mod-folded');
    expect(container.textContent).toContain('foldedComment');
  });

  it('reply kind uses mod-folded--reply and foldedReply', () => {
    const { container } = render(
      <CollapsedRow kind="reply" expanded={false} onToggle={() => undefined} />,
    );
    const el = container.firstChild as HTMLElement;
    expect(el.className).toBe('mod-folded mod-folded--reply');
    expect(container.textContent).toContain('foldedReply');
  });

  it('pm kind uses mod-folded--pm and passes n to foldedMsgs', () => {
    const { container } = render(
      <CollapsedRow kind="pm" n={3} expanded={false} onToggle={() => undefined} />,
    );
    const el = container.firstChild as HTMLElement;
    expect(el.className).toBe('mod-folded mod-folded--pm');
    expect(container.textContent).toContain('foldedMsgs:3');
  });

  it('expanded sets is-open class, aria-expanded true, and hide label', () => {
    const { container } = render(
      <CollapsedRow kind="comment" expanded onToggle={() => undefined} />,
    );
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('is-open');
    const btn = container.querySelector('button')!;
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.textContent).toBe('hide');
  });

  it('collapsed shows show label and aria-expanded false', () => {
    const { container } = render(
      <CollapsedRow kind="comment" expanded={false} onToggle={() => undefined} />,
    );
    const btn = container.querySelector('button')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.textContent).toBe('show');
  });

  it('clicking the button calls onToggle', () => {
    const onToggle = vi.fn();
    const { container } = render(
      <CollapsedRow kind="comment" expanded={false} onToggle={onToggle} />,
    );
    const btn = container.querySelector('button')!;
    btn.click();
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
