-- Preview of migration 20261219120000_money_in_cents (ADR 0013). Read only:
-- run it BEFORE deploying the migration, e.g.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f infrastructure/scripts/cent-rounding-preview.sql
--
-- It lists every customer and employee whose balance as shown on the screens
-- (rounded to cents) will change, with the stored 4-decimal balance today and
-- the balance in cents afterwards, using the same formulas as the migration:
--   * conversions: round(amount / units_per_usd, 2);
--   * order charges (and their reversals): round(quantity * round(rate, 2), 2);
--   * an operation's entries for one account net to the cent amount of the
--     last operation version posted to that account.
-- Accounts whose shown balance does not move are not listed. An empty result
-- means no shown balance changes.

WITH entries AS (
    SELECT t."account_type", coalesce(t."customer_id", t."employee_id") AS "account_id", t."kind",
           t."direction", t."amount", t."units_per_usd", t."amount_usd", t."operation_id",
           t."operation_version", t."order_charge_id", t."sequence",
           CASE t."direction" WHEN 'CREDIT' THEN 1 ELSE -1 END AS "sign"
    FROM "ledger_transactions" t
),
current_balances AS (
    SELECT "account_type", "account_id", sum("sign" * "amount_usd") AS "balance"
    FROM entries GROUP BY "account_type", "account_id"
),
plain AS (
    -- Everything but order charges and operation entries.
    SELECT e."account_type", e."account_id", e."sign" * round(e."amount" / e."units_per_usd", 2) AS "usd"
    FROM entries e
    WHERE e."order_charge_id" IS NULL AND e."kind" NOT IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT')
),
charges AS (
    SELECT e."account_type", e."account_id", e."sign" * round(c."quantity" * round(c."rate_usd", 2), 2) AS "usd"
    FROM entries e JOIN "order_charges" c ON c."id" = e."order_charge_id"
),
last_posted AS (
    SELECT DISTINCT ON (e."account_type", e."account_id", e."operation_id")
           e."account_type", e."account_id", e."operation_id", e."operation_version"
    FROM entries e
    WHERE e."kind" IN ('OPERATION_EXPENSE', 'OPERATION_ADJUSTMENT')
    ORDER BY e."account_type", e."account_id", e."operation_id", e."sequence" DESC
),
operations AS (
    SELECT p."account_type", p."account_id", -round(v."amount_djf" / v."units_per_usd", 2) AS "usd"
    FROM last_posted p
    JOIN "operation_versions" v ON v."operation_id" = p."operation_id" AND v."version" = p."operation_version"
),
new_balances AS (
    SELECT "account_type", "account_id", sum("usd") AS "balance"
    FROM (SELECT * FROM plain UNION ALL SELECT * FROM charges UNION ALL SELECT * FROM operations) parts
    GROUP BY "account_type", "account_id"
)
SELECT c."account_type",
       coalesce(cu."code", em."code") AS "code",
       coalesce(cu."customer_name", em."full_name") AS "name",
       c."balance" AS "stored_balance_today",
       round(c."balance", 2) AS "shown_today",
       n."balance" AS "balance_after",
       n."balance" - round(c."balance", 2) AS "shown_change"
FROM current_balances c
JOIN new_balances n ON n."account_type" = c."account_type" AND n."account_id" = c."account_id"
LEFT JOIN "customers" cu ON c."account_type" = 'CUSTOMER' AND cu."id" = c."account_id"
LEFT JOIN "employees" em ON c."account_type" = 'EMPLOYEE' AND em."id" = c."account_id"
WHERE n."balance" <> round(c."balance", 2)
ORDER BY c."account_type", abs(n."balance" - round(c."balance", 2)) DESC, 2;
