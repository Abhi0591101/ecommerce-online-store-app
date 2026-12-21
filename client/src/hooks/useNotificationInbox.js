import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ensureAudioUnlockedOnGesture,
  playNotificationChime
} from '../utils/audio';

export default function useNotificationInbox(fetchInbox, pollMs = 20000, enabled = true) {
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const unreadRef = useRef(0);
  const primedRef = useRef(false);
  const fetchInboxRef = useRef(fetchInbox);
  const requestIdRef = useRef(0);
  useEffect(() => {
    fetchInboxRef.current = fetchInbox;
  }, [fetchInbox]);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const fetchInboxNow = fetchInboxRef.current;
    if (!fetchInboxNow) return;
    try {
      const res = await fetchInboxNow();
      if (requestId !== requestIdRef.current) return;
      const rows = Array.isArray(res?.items) ? res.items : [];
      const nextUnread = Number(res?.unread ?? rows.filter((n) => !n.read).length);
      setItems(rows);
      setUnread(nextUnread);
      if (primedRef.current && nextUnread > unreadRef.current) {
        playNotificationChime();
      }
      primedRef.current = true;
      unreadRef.current = nextUnread;
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const cleanup = ensureAudioUnlockedOnGesture();
    load();
    const t = setInterval(load, pollMs);
    return () => {
      cleanup();
      clearInterval(t);
      requestIdRef.current += 1;
    };
  }, [enabled, load, pollMs]);
  return { items, unread, load };
}
