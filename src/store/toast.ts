import { create } from 'zustand';
import { UI_CONFIG } from '@/lib/config';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastState {
  toasts: ToastItem[];
  push: (message: string, tone?: ToastTone) => number;
  dismiss: (id: number) => void;
}

let nextToastId = 1;

export const useToastStore = create<ToastState>()((set, get) => ({
  toasts: [],
  push: (message, tone = 'info') => {
    const id = nextToastId;
    nextToastId += 1;
    set({ toasts: [...get().toasts, { id, message, tone }] });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => get().dismiss(id), UI_CONFIG.toastDurationMs);
    }
    return id;
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((toast) => toast.id !== id) }),
}));

/** Imperative helper for event handlers and async code. */
export function pushToast(message: string, tone: ToastTone = 'info'): number {
  return useToastStore.getState().push(message, tone);
}
