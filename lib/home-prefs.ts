'use client';
import {useEffect, useSyncExternalStore} from 'react';
import {readJson, writeJson} from './storage';

/**
 * What the Today page shows on this device. Feeding is always there; everything else can be hidden.
 * Hiding a section only removes it from Today: family members' records still appear under Records.
 *
 * Diaper and sleep can also be switched on for a few days (a number: the time it ends), for the
 * days a baby is unwell and the family wants to watch more closely, after which they fold away again.
 */
export type ModuleState = 'on' | 'off' | number;
export type HomePrefs = {
  diaper: ModuleState;
  sleep: ModuleState;
  /** The "more" row: tummy time, bath, medicine, temperature. */
  other: boolean;
  /** Today's totals. Off is the calm mode: only "last time" and the log buttons. */
  stats: boolean;
  weather: boolean;
  /** Tint the feeding tile once three hours have passed. Off by default: no nudging. */
  gapAlert: boolean;
};
export const TEMP_DAYS = 3;
const KEY = 'home-display-v1';
const defaults: HomePrefs = {
  diaper: 'on',
  sleep: 'on',
  other: true,
  stats: true,
  weather: true,
  gapAlert: false,
};

let current = defaults;
let loaded = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function setHomePrefs(patch: Partial<HomePrefs>) {
  current = {...current, ...patch};
  writeJson(KEY, current);
  listeners.forEach(listener => listener());
}
/** Re-renders the caller when a setting changes. Starts from the defaults so prerendered HTML matches. */
export function useHomePrefs() {
  useEffect(() => {
    if (loaded) return;
    loaded = true;
    const stored = readJson<Partial<HomePrefs>>(KEY);
    if (stored) {
      current = {...defaults, ...stored};
      listeners.forEach(listener => listener());
    }
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => defaults,
  );
}
/** Whether a section shows right now; a temporary one stops showing once its time is up. */
export const moduleOn = (state: ModuleState, now: number) =>
  state === 'on' || (typeof state === 'number' && now < state);
export const temporaryUntil = (now: number) => now + TEMP_DAYS * 86400000;
/** Whole days left on a temporary section, at least 1 while it is still showing. */
export const daysLeft = (state: ModuleState, now: number) =>
  typeof state === 'number' && now < state
    ? Math.min(TEMP_DAYS, Math.max(1, Math.ceil((state - now) / 86400000)))
    : 0;
