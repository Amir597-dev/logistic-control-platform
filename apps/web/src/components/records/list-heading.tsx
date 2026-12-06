import styles from './records.module.css';

/** "Customers ……… 48 records" above a list. */
export function ListHeading({
  id,
  title,
  total,
}: {
  readonly id?: string;
  readonly title: string;
  /** Null while the first page is loading. */
  readonly total: number | null;
}) {
  return (
    <div className={styles.listHeading}>
      <h2 id={id} className={styles.listTitle}>
        {title}
      </h2>
      {total === null ? null : (
        <span className={styles.listCount}>
          {total} {total === 1 ? 'record' : 'records'}
        </span>
      )}
    </div>
  );
}
