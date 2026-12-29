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
import { PageHeader } from './page-header';
import styles from './records.module.css';
import { addActionFor, type SectionTab, tabForPath } from './section-tab-model';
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
 * Section page frame: the current tab's name and subtitle, its primary action
 * ("New customer") on the right, the section tabs below, then the page.
 */
export function SectionFrame({
  label,
  tabs,
  children,
}: {
  /** The section's name, for the tab bar. */
  readonly label: string;
  readonly tabs: readonly SectionTab[];
  readonly children: ReactNode;
}) {
  const pathname = usePathname();
  const session = useSession();
  const current = tabForPath(tabs, pathname);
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
        <PageHeader
          title={current?.label ?? label}
          subtitle={current?.subtitle}
          actions={
            addActionFor(tabs, pathname, session) ? (
              <SectionAddButton
                tabs={tabs}
                onAdd={() => {
                  handler.current?.();
                  return handler.current !== null;
                }}
              />
            ) : null
          }
          tabs={<SectionTabs label={label} tabs={tabs} />}
        />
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
