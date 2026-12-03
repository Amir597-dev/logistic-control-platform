/**
 * Reads a secret from the terminal without echoing it, so it never appears
 * on screen, in shell history or in a file. Requires an interactive terminal.
 * Ctrl+C aborts the command.
 */
export async function promptHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    throw new Error(
      '--prompt needs an interactive terminal; omit it to generate a password instead',
    );
  }

  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');

  return new Promise<string>((resolve, reject) => {
    let value = '';
    const finish = (error?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          finish();
          return;
        }
        if (char === '\u0003') {
          finish(new Error('Cancelled'));
          return;
        }
        if (char === '\u007f' || char === '\b') {
          // Backspace removes the last whole code point, never half of a surrogate pair.
          value = Array.from(value).slice(0, -1).join('');
        } else if (char >= ' ') {
          value += char;
        }
      }
    };
    stdin.on('data', onData);
  });
}

/** Asks twice and returns the secret only when both entries match. */
export async function promptNewPassword(): Promise<string> {
  const first = await promptHidden('Temporary password: ');
  const second = await promptHidden('Repeat the temporary password: ');
  if (first !== second) throw new Error('The passwords do not match; nothing was changed');
  return first;
}
