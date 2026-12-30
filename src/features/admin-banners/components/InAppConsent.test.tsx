import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { InAppConsent } from './InAppConsent';

afterEach(cleanup);

describe('在 App 內開啟的聲明', () => {
  it('打勾前不能同意；定稿文字完整；同意只送出一次', async () => {
    const onAgree = vi.fn();
    render(<InAppConsent host="a.site.example" onAgree={onAgree} onClose={() => {}} />);
    const submit = [...document.querySelectorAll('button')].find((el) => el.textContent === '同意並開啟')!;
    expect(submit.disabled).toBe(true);
    for (const text of ['a.site.example', '手機可能中毒', '可能被求償', '可能違法受罰', '個資外洩，可能要賠償會員', '違反時可關閉網頁並取消你的權限。']) {
      expect(document.body.textContent).toContain(text);
    }
    fireEvent.click(document.querySelector('input[type="checkbox"]')!);
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);
    expect(onAgree).toHaveBeenCalledTimes(1);
  });
});
