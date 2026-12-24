// 字典裡用換行標出可以斷的地方：放得下就排一行，放不下整段換到下一行，不從字中間斷。

import { Fragment, type JSX } from 'preact';

export function Phrases({ text }: { text: string }): JSX.Element {
  const parts = text.split('\n');
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={part}>
          <span class="ios-phrase">{part.trimEnd()}</span>
          {i < parts.length - 1 && part.endsWith(' ') && ' '}
        </Fragment>
      ))}
    </>
  );
}
