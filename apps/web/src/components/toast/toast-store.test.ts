import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_TOASTS, toastDuration, ToastStore } from './toast-store';

const texts = (store: ToastStore) => store.getState().toasts.map((toast) => toast.text);

describe('ToastStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('removes a confirmation after 5 seconds and a failure after 10', () => {
    const store = new ToastStore();
    store.show({ tone: 'error', text: 'Not saved' });
    store.show({ tone: 'success', text: 'Saved' });
    vi.advanceTimersByTime(4_999);
    expect(texts(store)).toEqual(['Saved', 'Not saved']);
    vi.advanceTimersByTime(1);
    expect(texts(store)).toEqual(['Not saved']);
    vi.advanceTimersByTime(5_000);
    expect(texts(store)).toEqual([]);
  });

  it('keeps a long confirmation longer, at most 10 seconds', () => {
    expect(toastDuration({ tone: 'success', text: 'x'.repeat(100) })).toBe(7_000);
    expect(toastDuration({ tone: 'success', text: 'x'.repeat(500) })).toBe(10_000);
  });

  it('shows the newest first and only the latest few', () => {
    const store = new ToastStore();
    for (let n = 1; n <= MAX_TOASTS + 1; n++) store.show({ tone: 'success', text: String(n) });
    expect(texts(store)).toEqual(['4', '3', '2']);
  });

  it('restarts the time of a repeated message instead of showing it twice', () => {
    const store = new ToastStore();
    store.show({ tone: 'success', text: 'Saved' });
    vi.advanceTimersByTime(4_000);
    store.show({ tone: 'success', text: 'Saved' });
    vi.advanceTimersByTime(4_000);
    expect(texts(store)).toEqual(['Saved']);
  });

  it('holds the remaining time while paused, also for a message that arrives meanwhile', () => {
    const store = new ToastStore();
    store.show({ tone: 'success', text: 'First' });
    vi.advanceTimersByTime(3_000);
    store.pause();
    store.show({ tone: 'success', text: 'Second' });
    vi.advanceTimersByTime(60_000);
    expect(texts(store)).toEqual(['Second', 'First']);
    store.resume();
    vi.advanceTimersByTime(2_000);
    expect(texts(store)).toEqual(['Second']);
    vi.advanceTimersByTime(3_000);
    expect(texts(store)).toEqual([]);
  });

  it('resumes the others when one is dismissed under the pointer', () => {
    const store = new ToastStore();
    store.show({ tone: 'success', text: 'First' });
    store.show({ tone: 'success', text: 'Second' });
    store.pause();
    store.dismiss(store.getState().toasts[0]?.id ?? 0);
    expect(store.getState().paused).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(texts(store)).toEqual([]);
  });

  it('clears only failures when an action is tried again', () => {
    const store = new ToastStore();
    store.show({ tone: 'error', text: 'Not saved' });
    store.show({ tone: 'success', text: 'Saved' });
    store.clearErrors();
    expect(texts(store)).toEqual(['Saved']);
  });
});
