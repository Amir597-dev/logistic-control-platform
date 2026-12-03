# First administrator and account recovery

Both commands run on the server (or a developer machine) with database access. They are not
available over HTTP, so only people with server access can use them. Every use is recorded in
the audit trail.

Passwords are never placed in files or environment variables. By default each command
generates a one-time temporary password, for example `K7mPq-x2RtN-hW9cF-3vBnZ` (about 116 bits
of randomness, without look-alike characters), and shows it once. With `--prompt` you type the
password yourself; it is hidden and asked twice. In both cases the user must choose their own
password at the next sign-in.

## Create the first administrator

Works only while the system has no users.

```bash
# development
pnpm db:bootstrap-admin
pnpm db:bootstrap-admin --username admin --display-name "Abebe Kebede" --prompt

# staging / production (one-off API container)
docker compose -f compose.stack.yaml --env-file stack.env run --rm \
  api node dist/database/cli.js bootstrap-admin --username admin
```

Sign in at the login page with the user name and the temporary password, then set a new
password on the page that opens.

Audit event: `user.bootstrap-admin.created`.

## Break-glass password reset

Use only when nobody can reset the password in the application, typically when the only
administrator has forgotten theirs. Ordinary resets are done by an administrator in the
application (Phase 3).

1. Confirm the person's identity through a trusted channel (in person or a known phone number).
2. Run the command with a reason that will appear in the audit trail:

   ```bash
   # development
   pnpm db:reset-password --username admin --reason "Forgot password; identity confirmed by phone"

   # staging / production
   docker compose -f compose.stack.yaml --env-file stack.env run --rm \
     api node dist/database/cli.js reset-password --username admin \
     --reason "Forgot password; identity confirmed by phone"
   ```

3. Give the printed temporary password to the person privately (never by group chat or e-mail
   copied to others).
4. The person signs in and chooses a new password.

The command, in one transaction:

- replaces the password with the temporary one and marks it as temporary;
- signs the user out everywhere (all sessions revoked);
- records `user.password.reset` with the reason, the number of sessions ended and the method;

and then clears the account's failed-login lockout.

It refuses, without changing anything, when the user does not exist, when the account is
disabled (re-enabling is an administrator decision taken in the application), when no reason is
given, or when a typed password does not meet the password policy.

## Good practice

- Keep at least two active administrator accounts once Phase 3 is delivered, so the break-glass
  command is a last resort.
- Review `user.password.reset` events during regular audit checks.
- Restrict who has shell and database access to the servers: that access is what allows these
  commands.
