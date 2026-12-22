"use client";

import { useEffect, useRef, useState } from "react";

const PREFIX = "mbs:draft:";
const TTL_MS = 7 * 24 * 60 * 60 * 1000; // draft หมดอายุใน 7 วัน

type Stored<T> = { savedAt: number; value: T };

let cachedUserId: string | number | null = null;

async function getUserId(): Promise<string | number> {
  if (cachedUserId !== null) return cachedUserId;
  try {
    const res = await fetch("/api/me");
    if (res.ok) {
      const data = await res.json();
      cachedUserId = data?.user?.id ?? "anon";
    } else {
      cachedUserId = "anon";
    }
  } catch {
    cachedUserId = "anon";
  }
  return cachedUserId ?? "anon";
}

function storageKey(baseKey: string, userId: string | number) {
  return `${PREFIX}${baseKey}:u${userId}`;
}

function readStored<T>(key: string): Stored<T> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored<T>;
    if (!parsed || typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > TTL_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** ลบ draft (ใช้เมื่อบันทึกสำเร็จหรือผู้ใช้กดเริ่มใหม่) */
export function clearDraft(baseKey: string, userId?: string | number) {
  if (typeof window === "undefined") return;
  try {
    if (userId !== undefined) {
      window.localStorage.removeItem(storageKey(baseKey, userId));
      return;
    }
    const prefix = `${PREFIX}${baseKey}:u`;
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix)) window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors (private mode / quota)
  }
}

/**
 * Autosave draft ของฟอร์มลง localStorage (แยกตาม user, หมดอายุ 7 วัน)
 * - กู้คืนครั้งเดียวตอน mount ผ่าน onRestore
 * - ไม่เขียนทับ draft ก่อน restore เสร็จ
 * - คืน { restored, reset } เพื่อแสดงแจ้งเตือน/ปุ่มเริ่มใหม่
 */
export function useFormDraft<T>(
  baseKey: string,
  value: T,
  onRestore: (draft: T) => void,
  enabled = true,
) {
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const onRestoreRef = useRef(onRestore);
  useEffect(() => {
    onRestoreRef.current = onRestore;
  }, [onRestore]);
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const userId = await getUserId();
      if (cancelled) return;
      const key = storageKey(baseKey, userId);
      keyRef.current = key;
      const stored = readStored<T>(key);
      if (stored) {
        onRestoreRef.current(stored.value);
        setRestored(true);
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [baseKey]);

  useEffect(() => {
    if (!ready || !enabled || !keyRef.current) return;
    const timer = setTimeout(() => {
      try {
        const payload: Stored<T> = { savedAt: Date.now(), value };
        window.localStorage.setItem(keyRef.current!, JSON.stringify(payload));
      } catch {
        // ignore storage errors
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [value, ready, enabled]);

  const reset = () => {
    clearDraft(baseKey);
    setRestored(false);
  };

  return { restored, reset };
}
