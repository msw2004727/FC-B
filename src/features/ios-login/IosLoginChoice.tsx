// 分流頁（站長同意的預覽第 2 格）：Apple 帳號還沒有會員時，問是不是已經有 LINE 會員。
// 和登入框同一個框、只換內容；✕、返回鍵就是離開。沒有取消鈕與審查登入。

import type { JSX } from 'preact';

import { chooseLineMember, chooseNewMember } from './controller';
import { useIosLoginT } from './ios-login-i18n';
import { AppleButton, LineButton } from './LoginButton';
import { Phrases } from './Phrases';

export function IosLoginChoice({ creating }: { creating: boolean }): JSX.Element {
  const text = useIosLoginT();
  return (
    <div class="ios-choice">
      <p class="ios-choice-text"><Phrases text={text('choiceText')} /></p>
      <LineButton busy={false} disabled={creating} onPress={chooseLineMember}>{text('choiceLine')}</LineButton>
      <AppleButton official={false} busy={creating} disabled={creating} onPress={chooseNewMember}>{text('choiceNew')}</AppleButton>
      <p class={`line-login-hint-note${creating ? ' is-waiting' : ''}`} role="status">
        {creating ? text('waiting') : <Phrases text={text('choiceNote')} />}
      </p>
    </div>
  );
}
