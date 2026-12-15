'use client';

import 'react-day-picker/style.css';

import { useEffect, useId, useRef, useState } from 'react';
import { type DateRange, DayPicker } from 'react-day-picker';

import { businessToday } from '../../../lib/format';
import { CalendarIcon } from '../../icons';
import styles from '../records.module.css';
import { dateToDay, type DayRange, dayToDate, formatDayRange } from './date-range';

interface DateRangeButtonProps {
  /** The applied range; null means all dates. */
  readonly value: DayRange | null;
  readonly onChange: (range: DayRange | null) => void;
  /** What the range filters, for screen readers: "Audit events". */
  readonly subject: string;
  /** Button text while no range is applied; "All dates" by default. */
  readonly emptyLabel?: string;
}

function toPicker(range: DayRange | null): DateRange | undefined {
  return range ? { from: dayToDate(range.from), to: dayToDate(range.to) } : undefined;
}

/**
 * A date-range filter: a button showing the range ("All dates", "1–5 Dec
 * 2026") that opens a calendar to pick the first and last day. The choice
 * applies with "Apply"; "Clear" returns to all dates. Days after today
 * (Addis Ababa) cannot be picked. Escape or a click outside closes the
 * calendar without changing the filter.
 */
export function DateRangeButton({
  value,
  onChange,
  subject,
  emptyLabel = 'All dates',
}: DateRangeButtonProps) {
  const panelId = useId();
  const headingId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(toPicker(value));

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const today = dayToDate(businessToday());
  const label = value ? formatDayRange(value) : emptyLabel;
  const draftRange: DayRange | null = draft?.from
    ? { from: dateToDay(draft.from), to: dateToDay(draft.to ?? draft.from) }
    : null;

  return (
    <div ref={containerRef} className={styles.dateRange}>
      <button
        ref={buttonRef}
        type="button"
        className={`button ${styles.toolbarButton}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`${subject.replace(/ dates?$/i, '')} dates: ${label}`}
        onClick={() => {
          if (!open) setDraft(toPicker(value));
          setOpen((current) => !current);
        }}
      >
        <CalendarIcon size={20} />
        <span>{label}</span>
      </button>
      {open ? (
        <div id={panelId} role="dialog" aria-labelledby={headingId} className={styles.datePanel}>
          <h2 id={headingId} className="visually-hidden">
            Choose the first and last day
          </h2>
          <DayPicker
            mode="range"
            selected={draft}
            onSelect={setDraft}
            resetOnSelect
            defaultMonth={draft?.from ?? today}
            disabled={{ after: today }}
            endMonth={today}
            weekStartsOn={1}
            autoFocus
          />
          <p className={styles.dateSummary} aria-live="polite">
            {draftRange
              ? formatDayRange(draftRange)
              : 'All dates: pick the first day, then the last'}
          </p>
          <div className={styles.dateActions}>
            <button
              type="button"
              className={`button ${styles.buttonQuiet}`}
              onClick={() => {
                setDraft(undefined);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                onChange(draftRange);
                setOpen(false);
                buttonRef.current?.focus();
              }}
            >
              Apply
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
