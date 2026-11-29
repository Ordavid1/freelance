'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

type ViewMode = 'freelancer' | 'publisher';
type ViewModeValue = {
  mode: ViewMode;
  setMode: (mode: ViewMode) => void;
  /** The third sub tab ("אני הדהאנטר") of the home and profile panels. It sits beside the two roles: picking a role leaves it, and `mode` keeps the last role. */
  headhunter: boolean;
  setHeadhunter: (value: boolean) => void;
};
const ViewModeContext = createContext<ViewModeValue>({ mode: 'freelancer', setMode: () => {}, headhunter: false, setHeadhunter: () => {} });
// Navigation preference only. Never changes account permissions, profile data or email consent.
export function ViewModeProvider({ children }: { children: ReactNode }) {
  const [mode, setValue] = useState<ViewMode>('freelancer');
  const [headhunter, setHeadhunterValue] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem('fz-view-mode') === 'publisher') setValue('publisher');
      if (sessionStorage.getItem('fz-view-headhunter') === '1') setHeadhunterValue(true);
    } catch {}
  }, []);
  function setHeadhunter(value: boolean) {
    setHeadhunterValue(value);
    try { sessionStorage.setItem('fz-view-headhunter', value ? '1' : '0'); } catch {}
  }
  function setMode(value: ViewMode) {
    setValue(value);
    try { sessionStorage.setItem('fz-view-mode', value); } catch {}
    setHeadhunter(false);
  }
  return <ViewModeContext.Provider value={{ mode, setMode, headhunter, setHeadhunter }}>{children}</ViewModeContext.Provider>;
}
export const useViewMode = () => useContext(ViewModeContext);
