import styles from './records.module.css';

export interface NoticeMessage {
  readonly tone: 'success' | 'error' | 'info';
  readonly text: string;
}

const TONE_CLASS = {
  success: styles.noticeSuccess,
  error: styles.noticeError,
  info: styles.noticeInfo,
} as const;

/**
 * Live region for the outcome of an action. Errors interrupt screen readers
 * (role=alert); confirmations are announced politely.
 */
export function Notice({ message }: { readonly message: NoticeMessage | null }) {
  return (
    <div role={message?.tone === 'error' ? 'alert' : 'status'} aria-live="polite">
      {message ? (
        <p className={`${styles.notice} ${TONE_CLASS[message.tone]}`}>{message.text}</p>
      ) : null}
    </div>
  );
}
