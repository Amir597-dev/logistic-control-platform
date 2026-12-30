'use client';

import {
  CreateDepositRequestSchema,
  CreateExpenseRequestSchema,
  CURRENCIES,
  CURRENCY_LABELS,
  type Currency,
  EXPENSE_SCOPE_LABELS,
  EXPENSE_SCOPES,
  type ExpenseScope,
  FINANCE_FORM_FIELDS,
  type FinanceAccount,
  FinanceExpenseTypeOptionSchema,
  FinanceOperationOptionSchema,
  type FinanceOrderOption,
  FinanceOrderMatchSchema,
  HEADERS,
  LEDGER_ATTACHMENT_FIELD,
  LedgerAccountTypeSchema,
  type LedgerAccountType,
  LedgerEntryDetailSchema,
  OPERATION_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type PaymentMethod,
  subtractMoney,
  sumMoney,
} from '@lcs/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { z } from 'zod';

import {
  CheckCircleSolidIcon,
  CoinsIcon,
  ContainerIcon,
  FileIcon,
  LayersIcon,
  ShieldCheckIcon,
  UserIcon,
  UsersIcon,
} from '../../../components/icons';
import { ConfirmDialog } from '../../../components/records/confirm-dialog';
import { FieldFrame } from '../../../components/records/fields';
import {
  clearErrorToasts,
  showInvalidFormToast,
  showToast,
} from '../../../components/toast/toast-store';
import { apiRequest } from '../../../lib/api/client';
import { describeApiError } from '../../../lib/api/form-errors';
import { businessToday } from '../../../lib/format';
import { containerMatchText } from '../orders/order-display';
import orderStyles from '../orders/orders.module.css';
import { PartyCombobox } from '../orders/party-combobox';
import styles from './finance.module.css';
import {
  FINANCE_PATH,
  formatMoney,
  formatSignedUsd,
  formatUsd,
  INVOICES_PATH,
  isNegative,
  isNegativeBalance,
  LEDGER_PATH,
  LEDGER_ROUTE,
} from './finance-display';
import {
  AccountPicker,
  apiFields,
  AttachmentField,
  Breadcrumb,
  type FieldErrors,
  InfoNote,
  issuesToFields,
  ledgerEntryKey,
  RateSnapshot,
  useAccount,
  useConversion,
} from './finance-parts';

type Mode = 'deposit' | 'expense';

const AMOUNT_PATTERN = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

interface Values {
  accountType: LedgerAccountType;
  transactionDate: string;
  paymentMethod: PaymentMethod;
  currency: Currency;
  amount: string;
  bankReference: string;
  remarks: string;
  expenseScope: ExpenseScope;
  operationId: string;
  expenseTypeId: string;
}

const COPY = {
  deposit: {
    title: 'New deposit',
    subtitle: 'Post funds to a customer or employee ledger',
    details: 'Deposit details',
    method: 'Deposit method',
    remarks: 'Remarks',
    submit: 'Post deposit',
    attachment: 'Supporting receipt',
    noun: 'Deposit',
  },
  expense: {
    title: 'New expense',
    subtitle: 'Post a customer or employee expense to the ledger',
    details: 'Expense details',
    method: 'Payment method',
    remarks: 'Reason',
    submit: 'Post expense',
    attachment: 'Invoice attachment',
    noun: 'Expense',
  },
} as const;

/** The request body as the contract expects it. */
function buildBody(mode: Mode, values: Values, accountId: string, orderId: string) {
  const common = {
    accountType: values.accountType,
    accountId,
    transactionDate: values.transactionDate,
    paymentMethod: values.paymentMethod,
    currency: values.currency,
    amount: values.amount.replace(/,/g, '').trim(),
    bankReference: values.bankReference.trim() === '' ? null : values.bankReference,
  };
  if (mode === 'deposit') return { ...common, remarks: values.remarks };
  return {
    ...common,
    expenseScope: values.expenseScope,
    orderId: values.expenseScope === 'ORDER' && orderId !== '' ? orderId : null,
    operationId:
      values.expenseScope === 'ORDER' && values.operationId !== '' ? values.operationId : null,
    expenseTypeId: values.expenseTypeId,
    reason: values.remarks,
  };
}

/**
 * New deposit / New expense (approved Finance templates): the account with
 * its balance, the details, the attachment, the exchange-rate snapshot from
 * the API and the posting result. Posting is final (ADR 0009: no drafts).
 */
export function PostingFormScreen({ mode }: { readonly mode: Mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const today = businessToday();
  const copy = COPY[mode];
  const ids = { details: useId(), result: useId(), review: useId() };

  const initialType = LedgerAccountTypeSchema.safeParse(params.get('accountType'));
  const [values, setValues] = useState<Values>({
    accountType: initialType.success ? initialType.data : 'CUSTOMER',
    transactionDate: today,
    paymentMethod: mode === 'deposit' ? 'BANK' : 'CASH',
    currency: mode === 'deposit' ? 'ETB' : 'DJF',
    amount: '',
    bankReference: '',
    remarks: '',
    expenseScope: 'ORDER',
    operationId: '',
    expenseTypeId: '',
  });
  const [account, setAccount] = useState<FinanceAccount | null>(null);
  const [order, setOrder] = useState<FinanceOrderOption | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [touched, setTouched] = useState(false);
  // One key per form: a retry after a lost response returns the entry already posted.
  const idempotencyKey = useRef(crypto.randomUUID());

  // Account from a link (?accountType=&accountId=).
  const linked = useAccount(values.accountType, account ? '' : (params.get('accountId') ?? ''));
  useEffect(() => {
    if (linked.data && !account) setAccount(linked.data);
  }, [linked.data, account]);

  const expenseTypes = useQuery({
    queryKey: [FINANCE_PATH, 'expense-type-options'],
    queryFn: ({ signal }) =>
      apiRequest(`${FINANCE_PATH}/expense-type-options`, {
        schema: z.array(FinanceExpenseTypeOptionSchema),
        signal,
      }),
    enabled: mode === 'expense',
    staleTime: 60_000,
  });
  const operations = useQuery({
    queryKey: [FINANCE_PATH, 'order-operations', order?.id ?? ''],
    queryFn: ({ signal }) =>
      apiRequest(`${FINANCE_PATH}/order-options/${order?.id ?? ''}/operations`, {
        schema: z.array(FinanceOperationOptionSchema),
        signal,
      }),
    enabled: mode === 'expense' && order !== null,
  });

  const amountValid =
    AMOUNT_PATTERN.test(values.amount.replace(/,/g, '').trim()) && /[1-9]/.test(values.amount);
  const conversion = useConversion({
    currency: values.currency,
    date: values.transactionDate,
    amount: amountValid ? values.amount.replace(/,/g, '').trim() : undefined,
    enabled: values.transactionDate <= today,
  });

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setTouched(true);
    setValues((current) => ({ ...current, [key]: value }));
    setErrors(({ [key]: _cleared, ...rest }) => rest);
  };

  const switchAccountType = (accountType: LedgerAccountType) => {
    if (accountType === values.accountType) return;
    setValues((current) => ({ ...current, accountType, operationId: '' }));
    setAccount(null);
    setOrder(null);
    setErrors({});
  };

  const usd = conversion.data?.amountUsd ?? null;
  const signed = usd ? (mode === 'deposit' ? usd : `-${usd}`) : null;
  const balanceAfter =
    account && usd
      ? mode === 'deposit'
        ? sumMoney([account.balanceUsd, usd])
        : subtractMoney(account.balanceUsd, usd)
      : null;
  const typeLabel = `${values.accountType === 'CUSTOMER' ? 'Customer' : 'Employee'} ${copy.noun}`;
  const selectedOperation = (operations.data ?? []).find((item) => item.id === values.operationId);

  const validate = (): Record<string, string> => {
    const body = buildBody(mode, values, account?.id ?? '', order?.id ?? '');
    const schema = mode === 'deposit' ? CreateDepositRequestSchema : CreateExpenseRequestSchema;
    const result = schema.safeParse(body);
    const fields = result.success ? {} : issuesToFields(result.error);
    if (!account)
      fields.accountId = `Select a ${values.accountType === 'CUSTOMER' ? 'customer' : 'employee'}`;
    if (mode === 'expense' && !file) {
      fields[LEDGER_ATTACHMENT_FIELD] =
        'Attach the PDF invoice. It is required to post the expense';
    }
    if (values.transactionDate > today)
      fields.transactionDate = 'The transaction date cannot be in the future';
    if (!reviewed) fields.reviewed = 'Confirm that you reviewed the currency and balance effect';
    return fields;
  };

  const submit = async () => {
    clearErrorToasts();
    const fields = validate();
    setErrors(fields);
    if (Object.keys(fields).length > 0) {
      showInvalidFormToast();
      return;
    }
    const body = new FormData();
    body.append(
      mode === 'deposit' ? FINANCE_FORM_FIELDS.deposit : FINANCE_FORM_FIELDS.expense,
      JSON.stringify(buildBody(mode, values, account?.id ?? '', order?.id ?? '')),
    );
    if (file) body.append(LEDGER_ATTACHMENT_FIELD, file, file.name);
    setSubmitting(true);
    try {
      const posted = await apiRequest(
        `${FINANCE_PATH}/${mode === 'deposit' ? 'deposits' : 'expenses'}`,
        {
          method: 'POST',
          body,
          headers: { [HEADERS.idempotencyKey]: idempotencyKey.current },
          schema: LedgerEntryDetailSchema,
        },
      );
      queryClient.setQueryData(ledgerEntryKey(posted.id), posted);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [LEDGER_PATH] }),
        queryClient.invalidateQueries({ queryKey: [FINANCE_PATH] }),
        queryClient.invalidateQueries({ queryKey: [INVOICES_PATH] }),
        queryClient.invalidateQueries({ queryKey: ['/customers'] }),
        queryClient.invalidateQueries({ queryKey: ['/employees'] }),
      ]);
      showToast({ tone: 'success', text: `${posted.number} was posted to the ledger.` });
      router.push(`${LEDGER_ROUTE}/${posted.id}`);
    } catch (error) {
      const serverFields = apiFields(error);
      setErrors(serverFields);
      showToast({
        tone: 'error',
        text:
          Object.keys(serverFields).length > 0
            ? 'Check the highlighted fields.'
            : describeApiError(error, `The ${copy.noun.toLowerCase()} was not posted`),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const leave = () => {
    router.push(LEDGER_ROUTE);
  };
  const cancel = () => {
    if (touched || account || file) setConfirmLeave(true);
    else leave();
  };

  const actions = (
    <>
      <button type="button" className="button button-secondary" onClick={cancel}>
        Cancel
      </button>
      <button
        type="button"
        className="button button-primary"
        disabled={submitting}
        aria-busy={submitting}
        onClick={() => void submit()}
      >
        {submitting ? 'Posting…' : copy.submit}
      </button>
    </>
  );

  return (
    <div className="page-container">
      <Breadcrumb items={[{ label: 'Finance', href: LEDGER_ROUTE }, { label: copy.title }]} />
      <header className={styles.pageHeader}>
        <div className={styles.titleBlock}>
          <h1>{copy.title}</h1>
          <p className={styles.subtitle}>{copy.subtitle}</p>
        </div>
        <div className={`${styles.headerActions} ${styles.notMobile}`}>{actions}</div>
      </header>

      <div className={styles.formLayout}>
        <div className={styles.formMain}>
          <fieldset className={`panel ${styles.accountTypeBar}`}>
            <legend className={styles.inlineLegend}>Account type</legend>
            <div className={orderStyles.segmented}>
              {(['CUSTOMER', 'EMPLOYEE'] as const).map((type) => (
                <label
                  key={type}
                  className={`${orderStyles.segment}${values.accountType === type ? ` ${orderStyles.segmentActive}` : ''}`}
                >
                  <input
                    type="radio"
                    name="accountType"
                    value={type}
                    checked={values.accountType === type}
                    className="visually-hidden"
                    onChange={() => {
                      switchAccountType(type);
                    }}
                  />
                  {type === 'CUSTOMER' ? <UsersIcon size={22} /> : <UserIcon size={22} />}
                  {type === 'CUSTOMER' ? 'Customer' : 'Employee'}
                </label>
              ))}
            </div>
          </fieldset>

          <section className={`panel ${styles.formSection}`} aria-label="Account">
            <h2 className={styles.blockTitle}>
              <UserIcon size={24} />
              Account
            </h2>
            <AccountPicker
              key={values.accountType}
              accountType={values.accountType}
              account={account}
              error={errors.accountId}
              onSelect={(chosen) => {
                setTouched(true);
                setAccount(chosen);
                setErrors(({ accountId: _cleared, ...rest }) => rest);
                if (order && chosen.accountType === 'CUSTOMER' && order.customer.id !== chosen.id) {
                  setOrder(null);
                  set('operationId', '');
                }
              }}
            />
          </section>

          <section className={`panel ${styles.formSection}`} aria-labelledby={ids.details}>
            <h2 id={ids.details} className={styles.blockTitle}>
              <LayersIcon size={24} />
              {copy.details}
            </h2>
            <div className={styles.detailColumns}>
              <div className={styles.formRows}>
                {mode === 'expense' ? (
                  <fieldset className={orderStyles.segmentedField}>
                    <legend className="form-label">
                      Expense scope
                      <span className={orderStyles.required} aria-hidden="true">
                        *
                      </span>
                    </legend>
                    <div className={orderStyles.segmented}>
                      {EXPENSE_SCOPES.map((scope) => (
                        <label
                          key={scope}
                          className={`${orderStyles.segment}${values.expenseScope === scope ? ` ${orderStyles.segmentActive}` : ''}`}
                        >
                          <input
                            type="radio"
                            name="expenseScope"
                            value={scope}
                            checked={values.expenseScope === scope}
                            className="visually-hidden"
                            onChange={() => {
                              set('expenseScope', scope);
                            }}
                          />
                          {scope === 'ORDER' ? <ContainerIcon size={20} /> : <FileIcon size={20} />}
                          {EXPENSE_SCOPE_LABELS[scope]}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ) : null}

                {mode === 'expense' && values.expenseScope === 'ORDER' ? (
                  <>
                    <PartyCombobox
                      id="field-orderId"
                      label="Related order"
                      required
                      placeholder="Search B/L or container"
                      path={`${FINANCE_PATH}/order-options`}
                      params={
                        values.accountType === 'CUSTOMER' && account
                          ? { customerId: account.id }
                          : {}
                      }
                      emptyText="No order matches"
                      schema={FinanceOrderMatchSchema}
                      toOption={(item) => {
                        orderCache.set(item.id, item);
                        return {
                          id: item.id,
                          label: `${item.orderNumber} — ${item.customer.companyName}`,
                          detail: containerMatchText(item),
                        };
                      }}
                      value={order?.id ?? ''}
                      selectedLabel={
                        order ? `${order.orderNumber} — ${order.customer.companyName}` : ''
                      }
                      hint={
                        values.accountType === 'CUSTOMER'
                          ? 'Orders of the selected customer'
                          : 'Any order the employee paid for'
                      }
                      error={errors.orderId}
                      onSelect={(option) => {
                        const chosen = orderCache.get(option.id) ?? null;
                        setOrder(chosen);
                        set('operationId', '');
                        setErrors(({ orderId: _cleared, ...rest }) => rest);
                      }}
                    />
                    <FieldFrame
                      id="field-operationId"
                      label="Related operation"
                      hint="Optional: the operation this expense belongs to"
                      error={errors.operationId}
                    >
                      <select
                        id="field-operationId"
                        className="form-control"
                        value={values.operationId}
                        disabled={!order}
                        onChange={(event) => {
                          set('operationId', event.target.value);
                        }}
                      >
                        <option value="">
                          {!order
                            ? 'Select the order first'
                            : operations.isPending
                              ? 'Loading…'
                              : (operations.data ?? []).length === 0
                                ? 'The order has no operations'
                                : 'None'}
                        </option>
                        {(operations.data ?? []).map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.fileNumber} — {OPERATION_TYPE_LABELS[item.operationType]} (
                            {item.expenseTypeName})
                          </option>
                        ))}
                      </select>
                    </FieldFrame>
                  </>
                ) : null}

                {mode === 'expense' ? (
                  <FieldFrame
                    id="field-expenseTypeId"
                    label="Expense type"
                    required
                    error={errors.expenseTypeId}
                  >
                    <select
                      id="field-expenseTypeId"
                      className="form-control"
                      value={values.expenseTypeId}
                      aria-required
                      aria-invalid={errors.expenseTypeId ? true : undefined}
                      onChange={(event) => {
                        set('expenseTypeId', event.target.value);
                      }}
                    >
                      <option value="">
                        {expenseTypes.isPending ? 'Loading…' : 'Select an expense type'}
                      </option>
                      {(expenseTypes.data ?? []).map((type) => (
                        <option key={type.id} value={type.id}>
                          {type.name}
                        </option>
                      ))}
                    </select>
                  </FieldFrame>
                ) : null}

                <FieldFrame
                  id="field-transactionDate"
                  label="Transaction date"
                  required
                  error={errors.transactionDate}
                >
                  <input
                    id="field-transactionDate"
                    type="date"
                    className="form-control"
                    max={today}
                    value={values.transactionDate}
                    aria-invalid={errors.transactionDate ? true : undefined}
                    onChange={(event) => {
                      set('transactionDate', event.target.value);
                    }}
                  />
                </FieldFrame>

                {mode === 'deposit' ? (
                  <CurrencyField
                    value={values.currency}
                    error={errors.currency}
                    onChange={(currency) => {
                      set('currency', currency);
                    }}
                  />
                ) : null}

                {mode === 'deposit' ? (
                  <ReferenceField
                    method={values.paymentMethod}
                    value={values.bankReference}
                    error={errors.bankReference}
                    onChange={(value) => {
                      set('bankReference', value);
                    }}
                  />
                ) : null}
              </div>

              <div className={styles.formRows}>
                <fieldset className={orderStyles.segmentedField}>
                  <legend className="form-label">
                    {copy.method}
                    <span className={orderStyles.required} aria-hidden="true">
                      *
                    </span>
                  </legend>
                  <div className={orderStyles.segmented}>
                    {PAYMENT_METHODS.map((method) => (
                      <label
                        key={method}
                        className={`${orderStyles.segment}${values.paymentMethod === method ? ` ${orderStyles.segmentActive}` : ''}`}
                      >
                        <input
                          type="radio"
                          name="paymentMethod"
                          value={method}
                          checked={values.paymentMethod === method}
                          className="visually-hidden"
                          onChange={() => {
                            set('paymentMethod', method);
                          }}
                        />
                        {method === 'CASH' ? (
                          <CoinsIcon size={20} />
                        ) : (
                          <ShieldCheckIcon size={20} />
                        )}
                        {PAYMENT_METHOD_LABELS[method]}
                      </label>
                    ))}
                  </div>
                </fieldset>

                {mode === 'expense' ? (
                  <CurrencyField
                    value={values.currency}
                    error={errors.currency}
                    onChange={(currency) => {
                      set('currency', currency);
                    }}
                  />
                ) : null}

                <FieldFrame
                  id="field-amount"
                  label="Original amount"
                  required
                  error={errors.amount}
                >
                  <div className={styles.prefixInput}>
                    <span aria-hidden="true">{values.currency}</span>
                    <input
                      id="field-amount"
                      className="form-control"
                      inputMode="decimal"
                      autoComplete="off"
                      value={values.amount}
                      aria-required
                      aria-invalid={errors.amount ? true : undefined}
                      onChange={(event) => {
                        set('amount', event.target.value);
                      }}
                    />
                  </div>
                </FieldFrame>

                {mode === 'expense' && values.paymentMethod === 'BANK' ? (
                  <ReferenceField
                    method={values.paymentMethod}
                    value={values.bankReference}
                    error={errors.bankReference}
                    onChange={(value) => {
                      set('bankReference', value);
                    }}
                  />
                ) : null}

                <FieldFrame
                  id="field-remarks"
                  label={copy.remarks}
                  required
                  error={mode === 'deposit' ? errors.remarks : errors.reason}
                >
                  <textarea
                    id="field-remarks"
                    className="form-control"
                    rows={2}
                    maxLength={500}
                    value={values.remarks}
                    aria-required
                    onChange={(event) => {
                      set('remarks', event.target.value);
                    }}
                  />
                </FieldFrame>
              </div>
            </div>
          </section>

          <AttachmentField
            title={copy.attachment}
            required={mode === 'expense'}
            pdfOnly={mode === 'expense'}
            file={file}
            error={errors[LEDGER_ATTACHMENT_FIELD]}
            hint={
              mode === 'expense' ? 'Invoice PDF is required before posting.' : 'PDF, JPG or PNG.'
            }
            onChange={(chosen, problem) => {
              setTouched(true);
              setFile(chosen);
              setErrors(({ [LEDGER_ATTACHMENT_FIELD]: _cleared, ...rest }) =>
                problem ? { ...rest, [LEDGER_ATTACHMENT_FIELD]: problem } : rest,
              );
            }}
          />

          <RateSnapshotSection currency={values.currency} conversion={conversion} />
        </div>

        <aside className={`panel ${styles.resultPanel}`} aria-labelledby={ids.result}>
          <h2 id={ids.result} className={styles.blockTitle}>
            <FileIcon size={24} />
            Posting result
          </h2>
          <dl className={styles.resultRows}>
            <div>
              <dt>Transaction type:</dt>
              <dd>{typeLabel}</dd>
            </div>
            {mode === 'expense' && order ? (
              <div>
                <dt>Reference:</dt>
                <dd>
                  {order.orderNumber}
                  {selectedOperation ? ` / ${selectedOperation.fileNumber}` : ''}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Original amount:</dt>
              <dd>
                {amountValid ? formatMoney(values.currency, values.amount.replace(/,/g, '')) : '—'}
              </dd>
            </div>
            <div>
              <dt>USD value:</dt>
              <dd
                className={signed ? (isNegative(signed) ? styles.negative : styles.positive) : ''}
              >
                {signed ? formatSignedUsd(signed) : '—'}
              </dd>
            </div>
          </dl>
          <dl className={`${styles.resultRows} ${styles.resultDivided}`}>
            <div>
              <dt>Balance before:</dt>
              <dd>{account ? formatUsd(account.balanceUsd) : '—'}</dd>
            </div>
            <div>
              <dt>Balance after:</dt>
              <dd
                className={
                  balanceAfter && isNegativeBalance(balanceAfter)
                    ? styles.negative
                    : styles.positiveStrong
                }
              >
                {balanceAfter ? formatUsd(balanceAfter) : '—'}
              </dd>
            </div>
          </dl>
          {balanceAfter && isNegativeBalance(balanceAfter) ? (
            <InfoNote tone="warning">
              The {values.accountType === 'CUSTOMER' ? 'customer' : 'employee'} balance becomes
              negative after this {copy.noun.toLowerCase()}.
            </InfoNote>
          ) : (
            <p className={styles.effectGood}>
              <CheckCircleSolidIcon size={22} />
              {copy.noun} {mode === 'deposit' ? 'increases' : 'reduces'} the{' '}
              {values.accountType === 'CUSTOMER' ? 'customer' : 'employee'} balance.
            </p>
          )}
          <p className={styles.permissionStrip}>
            <ShieldCheckIcon size={22} />
            Finance posting permission:
            <span className="status status-completed">Authorized</span>
          </p>
          {mode === 'expense' && values.accountType === 'EMPLOYEE' ? (
            <InfoNote>
              Operations an employee pays are posted to the employee automatically; use this form
              for other expenses.
            </InfoNote>
          ) : null}
          <InfoNote>
            Posted transactions cannot be edited or deleted. Corrections use a linked reversal.
          </InfoNote>
          <label className={styles.checkRow} htmlFor={ids.review}>
            <input
              id={ids.review}
              type="checkbox"
              checked={reviewed}
              aria-invalid={errors.reviewed ? true : undefined}
              aria-describedby={errors.reviewed ? `${ids.review}-error` : undefined}
              onChange={(event) => {
                setReviewed(event.target.checked);
                setErrors(({ reviewed: _cleared, ...rest }) => rest);
              }}
            />
            I reviewed the currency and balance effect.
          </label>
          {errors.reviewed ? (
            <p id={`${ids.review}-error`} className="field-error">
              {errors.reviewed}
            </p>
          ) : null}
          <div className={styles.asideActions}>{actions}</div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmLeave}
        title={`Discard this ${copy.noun.toLowerCase()}?`}
        message="The details you entered will be lost."
        confirmLabel="Discard"
        danger
        onConfirm={leave}
        onCancel={() => {
          setConfirmLeave(false);
        }}
      />
    </div>
  );
}

/** Orders found by the picker, by id (the picker returns only id and label). */
const orderCache = new Map<string, FinanceOrderOption>();

function CurrencyField({
  value,
  error,
  onChange,
}: {
  readonly value: Currency;
  readonly error: string | undefined;
  readonly onChange: (currency: Currency) => void;
}) {
  return (
    <FieldFrame id="field-currency" label="Currency" required error={error}>
      <select
        id="field-currency"
        className="form-control"
        value={value}
        onChange={(event) => {
          onChange(event.target.value as Currency);
        }}
      >
        {CURRENCIES.map((code) => (
          <option key={code} value={code}>
            {code} — {CURRENCY_LABELS[code]}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}

function ReferenceField({
  method,
  value,
  error,
  onChange,
}: {
  readonly method: PaymentMethod;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}) {
  return (
    <FieldFrame
      id="field-bankReference"
      label="Bank reference"
      required={method === 'BANK'}
      hint={method === 'BANK' ? undefined : 'Optional for cash'}
      error={error}
    >
      <input
        id="field-bankReference"
        className="form-control"
        maxLength={100}
        autoComplete="off"
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </FieldFrame>
  );
}

function RateSnapshotSection({
  currency,
  conversion,
}: {
  readonly currency: Currency;
  readonly conversion: ReturnType<typeof useConversion>;
}) {
  return (
    <div className={`panel ${styles.snapshotPanel}`}>
      <RateSnapshot
        currency={currency}
        conversion={conversion.data}
        pending={conversion.isFetching}
      />
    </div>
  );
}
