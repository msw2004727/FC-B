import type { JSX } from 'preact';
import { useModerationT } from '../moderation-i18n';
import '../moderation.css';

export function CollapsedRow(props: {
  kind: 'comment' | 'reply' | 'pm';
  n?: number;
  expanded: boolean;
  onToggle: () => void;
}): JSX.Element | null {
  const { kind, n, expanded, onToggle } = props;
  const t = useModerationT(true);
  if (!t) return null;
  const text =
    kind === 'comment'
      ? t('foldedComment')
      : kind === 'reply'
      ? t('foldedReply')
      : t('foldedMsgs', { n: n ?? 0 });
  const cls =
    'mod-folded' +
    (kind === 'reply' ? ' mod-folded--reply' : kind === 'pm' ? ' mod-folded--pm' : '') +
    (expanded ? ' is-open' : '');
  return (
    <div class={cls}>
      <span>{text}</span>
      <button type="button" aria-expanded={expanded ? 'true' : 'false'} onClick={onToggle}>
        {expanded ? t('hide') : t('show')}
      </button>
    </div>
  );
}
