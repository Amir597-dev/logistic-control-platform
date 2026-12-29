'use client';

import { type RecordCardsProps, RecordCards } from './data-table';
import { LoadMore } from './pagination';
import styles from './records.module.css';
import type { RecordList } from './use-record-list';

type MobileListProps<T extends { readonly id: string }> = Omit<
  RecordCardsProps<T>,
  'rows' | 'loading'
> & {
  /** From `useRecordList` with `loadMore` on. */
  readonly records: RecordList<T>;
  /** Plural noun for the footer, e.g. "orders". */
  readonly noun: string;
};

/** A list on phones: one card per record and "Load more", instead of a wide table. */
export function MobileList<T extends { readonly id: string }>({
  records,
  noun,
  ...cards
}: MobileListProps<T>) {
  return (
    <section className={styles.listSection} aria-label={cards.caption}>
      <RecordCards {...cards} rows={records.items} loading={records.fetching} />
      {records.total ? (
        <LoadMore
          shown={records.items.length}
          total={records.total}
          noun={noun}
          hasMore={records.hasMore}
          loading={records.loadingMore}
          onLoadMore={records.fetchMore}
        />
      ) : null}
    </section>
  );
}
