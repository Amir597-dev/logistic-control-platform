'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type BankAccount,
  BankAccountSchema,
  CreateBankAccountRequestSchema,
  CURRENCIES,
  CURRENCY_LABELS,
} from '@lcs/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { BuildingIcon, CloseIcon, DocumentLinesIcon, PlusIcon } from '../../../../components/icons';
import { ConfirmDialog } from '../../../../components/records/confirm-dialog';
import { ArchivedBadge, type Column, DataTable } from '../../../../components/records/data-table';
import { CheckboxField, SelectField, TextField } from '../../../../components/records/fields';
import { ListHeading } from '../../../../components/records/list-heading';
import { Notice, type NoticeMessage } from '../../../../components/records/notice';
import { DiscardDialog } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import type { RowAction } from '../../../../components/records/row-actions-menu';
import {
  type FilterField,
  RECORD_STATUS_FIELD,
} from '../../../../components/records/filters/filter-model';
import { useFilters } from '../../../../components/records/filters/use-filters';
import { ListToolbar } from '../../../../components/records/list-toolbar';
import { useInlineForm } from '../../../../components/records/use-inline-form';
import { useIsMobile } from '../../../../components/records/use-is-mobile';
import { apiRequest } from '../../../../lib/api/client';
import { ApiError } from '../../../../lib/api/errors';
import { applyFieldErrors, describeApiError } from '../../../../lib/api/form-errors';

const PATH = '/company/bank-accounts';
const ADD_BUTTON_ID = 'add-bank-account-button';
/** The Company page also holds the profile form, so the status filter has its own name. */
const FILTER_FIELDS: readonly FilterField[] = [{ ...RECORD_STATUS_FIELD, name: 'accounts' }];
const BankAccountListSchema = z.array(BankAccountSchema);
type FormIn = z.input<typeof CreateBankAccountRequestSchema>;
type FormOut = z.output<typeof CreateBankAccountRequestSchema>;
const FIELDS = [
  'bankName',
  'accountName',
  'accountNumber',
  'currency',
  'swiftCode',
  'isPrimary',
] as const;

const EMPTY: FormIn = {
  bankName: '',
  accountName: '',
  accountNumber: '',
  currency: 'ETB',
  swiftCode: '',
  isPrimary: false,
};

function toFormValues(account: BankAccount): FormIn {
  return {
    bankName: account.bankName,
    accountName: account.accountName,
    accountNumber: account.accountNumber,
    currency: account.currency,
    swiftCode: account.swiftCode ?? '',
    isPrimary: account.isPrimary,
  };
}

function describe(account: BankAccount) {
  return `${account.bankName} ${account.accountNumber}`;
}

const COLUMNS: readonly Column<BankAccount>[] = [
  {
    key: 'bank',
    header: 'Bank',
    primary: true,
    render: (row) =>
      row.isPrimary ? (
        <>
          {row.bankName} <span className="status status-processing">Primary</span>
        </>
      ) : (
        row.bankName
      ),
  },
  { key: 'accountName', header: 'Account name', render: (row) => row.accountName },
  {
    key: 'accountNumber',
    header: 'Account number',
    render: (row) => <code>{row.accountNumber}</code>,
  },
  { key: 'currency', header: 'Currency', render: (row) => row.currency },
  { key: 'swift', header: 'SWIFT', render: (row) => row.swiftCode ?? '' },
  {
    key: 'status',
    header: 'Status',
    render: (row) => <ArchivedBadge archivedAt={row.archivedAt} />,
  },
];

type Placed = { readonly where: 'form' | 'list'; readonly message: NoticeMessage } | null;

/**
 * Company bank accounts (printed on invoices in later phases). One active
 * account may be primary. Without company.manage the numbers arrive masked
 * from the API, except the last four characters. The form opens above the
 * list from "Add bank account", a row or its ⋯ menu.
 */
export function BankAccountsPanel({ canManage }: { readonly canManage: boolean }) {
  const queryClient = useQueryClient();
  const mobile = useIsMobile();
  const titleId = useId();
  const rowIdPrefix = useId();
  const listTitleId = useId();
  const filters = useFilters(FILTER_FIELDS);
  const status = filters.values.accounts ?? 'active';
  const [notice, setNotice] = useState<Placed>(null);
  const [pending, setPending] = useState<{
    account: BankAccount;
    action: 'archive' | 'restore';
  } | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(CreateBankAccountRequestSchema),
    defaultValues: EMPTY,
  });
  const dirty = form.formState.isDirty;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const inline = useInlineForm({
    isDirty: () => dirtyRef.current,
    titleId,
    rowIdPrefix,
    addButtonId: ADD_BUTTON_ID,
  });
  const target = canManage ? inline.target : null;
  const editId = target?.kind === 'edit' ? target.id : null;

  const list = useQuery({
    queryKey: [PATH, status],
    queryFn: ({ signal }) =>
      apiRequest(`${PATH}?status=${status}`, { schema: BankAccountListSchema, signal }),
    placeholderData: keepPreviousData,
  });
  // There is no single-account endpoint: the open account is read from the full list.
  const everyAccount = useQuery({
    queryKey: [PATH, 'all'],
    queryFn: ({ signal }) =>
      apiRequest(`${PATH}?status=all`, { schema: BankAccountListSchema, signal }),
    enabled: editId !== null,
  });
  const selected =
    editId === null
      ? null
      : (everyAccount.data?.find((account) => account.id === editId) ??
        list.data?.find((account) => account.id === editId) ??
        null);
  const missing =
    editId !== null && everyAccount.isSuccess && !everyAccount.data.some((a) => a.id === editId);

  const formKey =
    target === null
      ? 'closed'
      : target.kind === 'new'
        ? 'new'
        : `${selected?.id ?? 'loading'}:${String(selected?.version ?? '')}`;
  const selectedRef = useRef(selected);
  useEffect(() => {
    selectedRef.current = selected;
  });
  const { reset } = form;
  useEffect(() => {
    if (formKey === 'new') reset(EMPTY);
    else if (selectedRef.current) reset(toFormValues(selectedRef.current));
  }, [formKey, reset]);

  const { closeNow } = inline;
  useEffect(() => {
    if (missing) {
      setNotice({
        where: 'list',
        message: { tone: 'error', text: 'This bank account no longer exists.' },
      });
      closeNow();
    }
  }, [missing, closeNow]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: [PATH] });
  };

  const openAccount = (account: BankAccount) => {
    setNotice(null);
    setHighlightId(account.id);
    inline.open({ kind: 'edit', id: account.id });
  };

  const onFailure = (error: unknown, where: 'form' | 'list') => {
    if (where === 'form') applyFieldErrors(error, form.setError, FIELDS);
    setNotice({ where, message: { tone: 'error', text: describeApiError(error) } });
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') refresh();
  };

  const save = useMutation({
    mutationFn: (values: FormOut) =>
      selected
        ? apiRequest(`${PATH}/${selected.id}`, {
            method: 'PATCH',
            body: { ...values, version: selected.version },
            schema: BankAccountSchema,
          })
        : apiRequest(PATH, { method: 'POST', body: values, schema: BankAccountSchema }),
    onSuccess: (account) => {
      refresh();
      setHighlightId(account.id);
      if (selected) {
        reset(toFormValues(account));
        setNotice({
          where: 'list',
          message: { tone: 'success', text: `Bank account ${describe(account)} updated.` },
        });
        inline.closeNow();
      } else {
        reset(EMPTY);
        setNotice({
          where: 'form',
          message: {
            tone: 'success',
            text: `Bank account ${describe(account)} saved. You can add the next one.`,
          },
        });
      }
    },
    onError: (error) => {
      onFailure(error, 'form');
    },
  });

  const archiveOrRestore = useMutation({
    mutationFn: ({ account, action }: { account: BankAccount; action: 'archive' | 'restore' }) =>
      apiRequest(`${PATH}/${account.id}/${action}`, {
        method: 'POST',
        body: { version: account.version },
        schema: BankAccountSchema,
      }),
    onSuccess: (account, { action }) => {
      setPending(null);
      refresh();
      setHighlightId(account.id);
      setNotice({
        where: editId === account.id ? 'form' : 'list',
        message: {
          tone: 'success',
          text: `Bank account ${describe(account)} ${action === 'archive' ? 'archived' : 'restored'}.`,
        },
      });
    },
    onError: (error, { account }) => {
      setPending(null);
      onFailure(error, editId === account.id ? 'form' : 'list');
    },
  });

  const requestArchive = (account: BankAccount, action: 'archive' | 'restore') => {
    const ask = () => {
      setNotice(null);
      setPending({ account, action });
    };
    if (editId === account.id) inline.guard(ask);
    else ask();
  };

  const rowActions = canManage
    ? (account: BankAccount): RowAction[] => [
        {
          label: account.archivedAt ? 'View' : 'Edit',
          onSelect: () => {
            openAccount(account);
          },
        },
        account.archivedAt
          ? {
              label: 'Restore',
              onSelect: () => {
                requestArchive(account, 'restore');
              },
            }
          : {
              label: 'Archive',
              danger: true,
              onSelect: () => {
                requestArchive(account, 'archive');
              },
            },
      ]
    : undefined;

  const archived = selected !== null && selected.archivedAt !== null;
  const loadingRecord = editId !== null && selected === null;
  const busy = save.isPending || archiveOrRestore.isPending;
  const formDisabled = busy || archived || loadingRecord;

  return (
    <section className={`panel ${styles.formPanel}`} aria-labelledby={listTitleId}>
      <div className={styles.formHeader}>
        <ListHeading id={listTitleId} title="Bank accounts" total={list.data?.length ?? null} />
        <div className={styles.toolbar}>
          <ListToolbar filters={filters} filterTitle="Filter bank accounts" />
          {canManage ? (
            <button
              type="button"
              id={ADD_BUTTON_ID}
              className={`button button-secondary ${styles.addButton}`}
              onClick={() => {
                setNotice(null);
                inline.open({ kind: 'new' });
              }}
            >
              <PlusIcon size={18} />
              Add bank account
            </button>
          ) : null}
        </div>
      </div>

      {target ? (
        <div className={styles.inlineForm}>
          <div className={styles.formHeader}>
            <h3 id={titleId} className={styles.formTitle} tabIndex={-1}>
              {target.kind === 'new'
                ? 'New bank account'
                : selected
                  ? `${archived ? 'Archived' : 'Edit'} bank account: ${describe(selected)}`
                  : 'Loading bank account…'}
            </h3>
            {archived ? <span className={styles.formMeta}>Restore it to change it.</span> : null}
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close the form"
              disabled={busy}
              onClick={() => {
                setNotice(null);
                inline.close();
              }}
            >
              <CloseIcon size={20} />
            </button>
          </div>
          <form
            noValidate
            onSubmit={(event) => {
              setNotice(null);
              void form.handleSubmit((values) => {
                if (!loadingRecord) save.mutate(values);
              })(event);
            }}
          >
            <div className={styles.formGrid}>
              <TextField
                form={form}
                name="bankName"
                label="Bank name"
                required
                maxLength={120}
                disabled={formDisabled}
              />
              <TextField
                form={form}
                name="accountName"
                label="Account name"
                required
                maxLength={150}
                disabled={formDisabled}
              />
              <TextField
                form={form}
                name="accountNumber"
                label="Account number"
                required
                maxLength={34}
                hint="Letters, digits, spaces or dashes"
                disabled={formDisabled}
              />
              <SelectField
                form={form}
                name="currency"
                label="Currency"
                required
                options={CURRENCIES.map((currency) => ({
                  value: currency,
                  label: `${currency} (${CURRENCY_LABELS[currency]})`,
                }))}
                disabled={formDisabled}
              />
              <TextField
                form={form}
                name="swiftCode"
                label="SWIFT/BIC code"
                maxLength={11}
                hint="Optional. 8 or 11 characters"
                disabled={formDisabled}
              />
              <CheckboxField
                form={form}
                name="isPrimary"
                label="Primary account"
                disabled={formDisabled}
              />
            </div>
            <div className={styles.actions}>
              <button
                type="submit"
                className="button button-primary"
                disabled={formDisabled}
                aria-busy={save.isPending}
              >
                {save.isPending ? 'Saving…' : selected ? 'Update' : 'Save'}
              </button>
              <button
                type="button"
                className={`button ${styles.buttonQuiet}`}
                disabled={busy}
                onClick={() => {
                  setNotice(null);
                  inline.close();
                }}
              >
                Cancel
              </button>
              {selected && !archived ? (
                <button
                  type="button"
                  className={`button ${styles.buttonDanger}`}
                  disabled={busy}
                  onClick={() => {
                    requestArchive(selected, 'archive');
                  }}
                >
                  Archive
                </button>
              ) : null}
              {selected && archived ? (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => {
                    requestArchive(selected, 'restore');
                  }}
                >
                  Restore
                </button>
              ) : null}
            </div>
          </form>
          <div className={styles.formNotice}>
            <Notice message={notice?.where === 'form' ? notice.message : null} />
          </div>
        </div>
      ) : null}

      <div className={styles.listSection}>
        <Notice message={notice?.where === 'list' ? notice.message : null} />
        {list.isError ? (
          <Notice
            message={{
              tone: 'error',
              text: describeApiError(list.error, 'The bank accounts could not be loaded'),
            }}
          />
        ) : null}
        <DataTable
          caption="Company bank accounts"
          columns={COLUMNS}
          rows={list.data ?? []}
          loading={list.isFetching}
          emptyText="No bank accounts."
          idPrefix={rowIdPrefix}
          selectedId={editId ?? highlightId}
          onSelect={canManage ? openAccount : undefined}
          rowActions={rowActions}
          describeRow={describe}
          layout={mobile ? 'cards' : 'table'}
          card={(row) => ({
            leading: <BuildingIcon size={26} />,
            badge: <ArchivedBadge archivedAt={row.archivedAt} />,
            lines: [
              { label: 'Account name', value: row.accountName },
              {
                label: 'Account number and currency',
                icon: <DocumentLinesIcon size={18} />,
                value: `${row.accountNumber} · ${row.currency}${row.isPrimary ? ' · Primary' : ''}`,
              },
            ],
          })}
        />
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.action === 'restore' ? 'Restore bank account?' : 'Archive bank account?'}
        message={
          pending?.action === 'restore'
            ? `${describe(pending.account)} will be available again. It is restored as a non-primary account.`
            : `${pending ? describe(pending.account) : ''} will no longer be offered. If it is the primary account, no account will be primary.`
        }
        confirmLabel={pending?.action === 'restore' ? 'Restore' : 'Archive'}
        danger={pending?.action === 'archive'}
        busy={archiveOrRestore.isPending}
        onCancel={() => {
          setPending(null);
        }}
        onConfirm={() => {
          if (pending) archiveOrRestore.mutate(pending);
        }}
      />
      <DiscardDialog {...inline.discardDialog} />
    </section>
  );
}
