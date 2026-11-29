'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

// 'headhunter' is a publishing view: it behaves like 'publisher' wherever the difference between posting and bidding matters.
export type ViewMode = 'freelancer' | 'publisher' | 'headhunter';
export const publishesProjects = (mode: ViewMode) => mode !== 'freelancer';
const ViewModeContext = createContext<{ mode: ViewMode; setMode: (mode: ViewMode) => void }>({ mode: 'freelancer', setMode: () => {} });
// Navigation preference only. Never changes account permissions, profile data or email consent.
export function ViewModeProvider({ children }: { children: ReactNode }) {
  const [mode, setValue] = useState<ViewMode>('freelancer');
  useEffect(() => { try { const saved = sessionStorage.getItem('fz-view-mode'); if (saved === 'publisher' || saved === 'headhunter') setValue(saved); } catch {} }, []);
  function setMode(value: ViewMode) {
    setValue(value);
    try { sessionStorage.setItem('fz-view-mode', value); } catch {}
  }
  return <ViewModeContext.Provider value={{ mode, setMode }}>{children}</ViewModeContext.Provider>;
}
export const useViewMode = () => useContext(ViewModeContext);
