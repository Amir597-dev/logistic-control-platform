'use client';

import { usePathname } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';

import { useSession } from '../../lib/session/session-provider';
import { PlusIcon } from '../icons';
import styles from './records.module.css';
import { addActionFor, type SectionTab } from './section-tab-model';
import { SectionTabs } from './section-tabs';
import { useParamWriter } from './url-state';

/** Element id of the header action, so focus can return to it when a new-record form closes. */
export const SECTION_ADD_BUTTON_ID = 'section-add-button';

type AddHandler = () => void;

interface SectionActions {
  /** The screen takes over the header action (to protect unsaved changes); returns the undo. */
  readonly registerAdd: (handler: AddHandler) => () => void;
}

const SectionActionsContext = createContext<SectionActions | null>(null);

/**
 * Lets a screen handle the section header's Add button itself. Without a
 * handler the button simply opens `?form=new`.
 */
export function useSectionAddHandler(handler: AddHandler): void {
  const actions = useContext(SectionActionsContext);
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  }, [handler]);
  useEffect(() => {
    if (!actions) return undefined;
    return actions.registerAdd(() => {
      latest.current();
    });
  }, [actions]);
}

/**
 * Section page frame from the approved template: title and subtitle, the
 * current tab's primary action ("Add customer") on the right, the section
 * tabs below, then the page.
 */
export function SectionFrame({
  title,
  subtitle,
  tabs,
  children,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly tabs: readonly SectionTab[];
  readonly children: ReactNode;
}) {
  const handler = useRef<AddHandler | null>(null);
  const registerAdd = useCallback((next: AddHandler) => {
    handler.current = next;
    return () => {
      if (handler.current === next) handler.current = null;
    };
  }, []);
  const actions = useMemo(() => ({ registerAdd }), [registerAdd]);

  return (
    <SectionActionsContext.Provider value={actions}>
      <div className="page-container">
        <header className={styles.sectionHeader}>
          <div className={styles.sectionTitleRow}>
            <div>
              <h1>{title}</h1>
              <p className={styles.sectionSubtitle}>{subtitle}</p>
            </div>
            <SectionAddButton
              tabs={tabs}
              onAdd={() => {
                handler.current?.();
                return handler.current !== null;
              }}
            />
          </div>
          <SectionTabs label={title} tabs={tabs} />
        </header>
        {children}
      </div>
    </SectionActionsContext.Provider>
  );
}

function SectionAddButton({
  tabs,
  onAdd,
}: {
  readonly tabs: readonly SectionTab[];
  /** Returns false when no screen handled it. */
  readonly onAdd: () => boolean;
}) {
  const pathname = usePathname();
  const session = useSession();
  const write = useParamWriter();
  const action = addActionFor(tabs, pathname, session);
  if (!action) return null;
  return (
    <button
      type="button"
      id={SECTION_ADD_BUTTON_ID}
      className={`button button-primary ${styles.addButton}`}
      onClick={() => {
        if (!onAdd()) write({ form: 'new' });
      }}
    >
      <PlusIcon size={20} />
      {action.label}
    </button>
  );
}
