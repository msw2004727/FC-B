import type { JSX } from 'preact';
import { sportText } from '@/features/events/data/sport-name';
import { useSportPrefsT } from './i18n';
import './sport-prefs.css';

export interface FavSportTagsProps {
  tags: readonly string[];
  editing?: boolean;
  onRemove?: (key: string) => void;
  onAdd?: () => void;
  legacyText?: string;
}

export function FavSportTags({
  tags,
  editing = false,
  onRemove,
  onAdd,
  legacyText,
}: FavSportTagsProps): JSX.Element {
  const t = useSportPrefsT();
  const showLegacy = tags.length === 0 && typeof legacyText === 'string' && legacyText.length > 0;
  return (
    <span class="fav-tags">
      {showLegacy ? <span class="fav-legacy">{legacyText}</span> : null}
      {tags.map((k) => {
        const name = sportText(k);
        return (
          <span key={k} class="fav-tag">
            {name}
            {editing ? (
              <button
                type="button"
                class="fav-tag-x"
                aria-label={t('remove', { name })}
                onClick={() => onRemove?.(k)}
              >
                ×
              </button>
            ) : null}
          </span>
        );
      })}
      <button type="button" class="fav-add" onClick={onAdd}>{t('add')}</button>
    </span>
  );
}
