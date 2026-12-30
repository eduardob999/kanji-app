import { useEffect, useState } from 'react';
import { dayKey } from '../domain/days';

/**
 * Today as `YYYY-MM-DD`, moving on when the day does.
 *
 * Checked when the app is looked at again and once a minute while it is open:
 * a phone that slept through midnight fires no timer until it wakes. Renders
 * only when the day has changed.
 */
export function useToday(): string {
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const check = () => setToday(dayKey(new Date()));
    const timer = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return today;
}
