/**
 * Messages about the outcome of an action, shown at the top right of the
 * screen by <Toaster />. The list lives outside React so that a message
 * survives the move to another page (e.g. from a form to the saved record).
 */
export interface ToastMessage {
  readonly tone: 'success' | 'error' | 'info';
  readonly text: string;
}

export interface Toast extends ToastMessage {
  readonly id: number;
  /** Time on screen in milliseconds, not counting pauses. */
  readonly duration: number;
}

export interface ToastState {
  /** Newest first. */
  readonly toasts: readonly Toast[];
  readonly paused: boolean;
}

export const MAX_TOASTS = 3;
const SUCCESS_MS = 5_000;
const LONGEST_MS = 10_000;
const READING_MS_PER_CHARACTER = 70;

/** Failures stay 10 seconds; confirmations 5, or longer when there is more to read. */
export function toastDuration({ tone, text }: ToastMessage): number {
  if (tone !== 'success') return LONGEST_MS;
  return Math.min(LONGEST_MS, Math.max(SUCCESS_MS, text.length * READING_MS_PER_CHARACTER));
}

interface Countdown {
  remaining: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export const EMPTY_TOAST_STATE: ToastState = { toasts: [], paused: false };

export class ToastStore {
  private state: ToastState = EMPTY_TOAST_STATE;
  private nextId = 1;
  private readonly countdowns = new Map<number, Countdown>();
  private readonly listeners = new Set<() => void>();

  readonly getState = (): ToastState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Adds a message on top. The same message again replaces the earlier one. */
  show(message: ToastMessage): void {
    const toast: Toast = {
      id: this.nextId++,
      tone: message.tone,
      text: message.text,
      duration: toastDuration(message),
    };
    const others = this.state.toasts.filter(
      (other) => other.tone !== toast.tone || other.text !== toast.text,
    );
    this.countdowns.set(toast.id, { remaining: toast.duration, startedAt: 0, timer: null });
    this.update({ ...this.state, toasts: [toast, ...others].slice(0, MAX_TOASTS) });
    if (!this.state.paused) this.start(toast.id);
  }

  dismiss(id: number): void {
    this.keep((toast) => toast.id !== id);
  }

  /** Called when an action is tried again: its earlier failure no longer applies. */
  clearErrors(): void {
    this.keep((toast) => toast.tone !== 'error');
  }

  /** Holds every message while the pointer or the keyboard focus is on them. */
  pause(): void {
    if (this.state.paused || this.state.toasts.length === 0) return;
    for (const countdown of this.countdowns.values()) {
      if (countdown.timer === null) continue;
      clearTimeout(countdown.timer);
      countdown.timer = null;
      countdown.remaining = Math.max(0, countdown.remaining - (Date.now() - countdown.startedAt));
    }
    this.update({ ...this.state, paused: true });
  }

  resume(): void {
    if (!this.state.paused) return;
    this.update({ ...this.state, paused: false });
    for (const id of this.countdowns.keys()) this.start(id);
  }

  /** How long a message has been counting down, for drawing its time bar. */
  elapsed(toast: Toast): number {
    const countdown = this.countdowns.get(toast.id);
    if (!countdown) return 0;
    const running = countdown.timer === null ? 0 : Date.now() - countdown.startedAt;
    return toast.duration - countdown.remaining + running;
  }

  private start(id: number): void {
    const countdown = this.countdowns.get(id);
    if (!countdown) return;
    countdown.startedAt = Date.now();
    countdown.timer = setTimeout(() => {
      this.dismiss(id);
    }, countdown.remaining);
  }

  private keep(predicate: (toast: Toast) => boolean): void {
    const toasts = this.state.toasts.filter(predicate);
    if (toasts.length === this.state.toasts.length) return;
    this.update({ ...this.state, toasts });
    // The element under the pointer is gone, so the browser may not report that the pointer left.
    this.resume();
  }

  private update(state: ToastState): void {
    this.state = state;
    const shown = new Set(state.toasts.map((toast) => toast.id));
    for (const [id, countdown] of this.countdowns) {
      if (shown.has(id)) continue;
      if (countdown.timer !== null) clearTimeout(countdown.timer);
      this.countdowns.delete(id);
    }
    for (const listener of this.listeners) listener();
  }
}

export const toastStore = new ToastStore();

/** Shows the outcome of an action at the top right of the screen for a few seconds. */
export function showToast(message: ToastMessage): void {
  toastStore.show(message);
}

/** The form was not sent: each field shows its own error, which stays until it is fixed. */
export function showInvalidFormToast(): void {
  toastStore.show({ tone: 'error', text: 'Check the highlighted fields.' });
}

export function clearErrorToasts(): void {
  toastStore.clearErrors();
}
