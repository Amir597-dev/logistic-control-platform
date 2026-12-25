'use client';

import { CloseIcon } from '../../icons';
import styles from '../records.module.css';
import type { FilterChip } from './filter-model';

/** The applied filters as chips, each removed on its own, with "Clear all". Renders nothing when none apply. */
export function FilterChips({
  chips,
  onRemove,
  onClearAll,
}: {
  readonly chips: readonly FilterChip[];
  readonly onRemove: (chip: FilterChip) => void;
  readonly onClearAll: () => void;
}) {
  if (chips.length === 0) return null;
  return (
    <div className={styles.chips} aria-label="Applied filters" role="group">
      {chips.map((chip) => (
        <span key={`${chip.name}:${chip.value}`} className={styles.chip}>
          {chip.text}
          <button
            type="button"
            className={styles.chipRemove}
            aria-label={`Remove filter ${chip.text}`}
            onClick={() => {
              onRemove(chip);
            }}
          >
            <CloseIcon size={14} />
          </button>
        </span>
      ))}
      <button type="button" className={styles.clearAll} onClick={onClearAll}>
        Clear all
      </button>
    </div>
  );
}
