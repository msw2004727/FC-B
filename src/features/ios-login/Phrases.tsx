// 字典裡用換行標出可以斷的地方：放得下就排一行，放不下整段換到下一行，不從字中間斷。

import { Fragment, type ComponentChildren, type JSX } from 'preact';

/** children 跟著最後一段走（例如錯誤代號），不會自己掉到下一行。 */
export function Phrases({ text, children }: { text: string; children?: ComponentChildren }): JSX.Element {
  const parts = text.split('\n');
  if (parts.length === 1 && !children) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={part}>
          <span class="ios-phrase">{part.trimEnd()}{i === parts.length - 1 && children}</span>
          {i < parts.length - 1 && part.endsWith(' ') && ' '}
        </Fragment>
      ))}
    </>
  );
}
