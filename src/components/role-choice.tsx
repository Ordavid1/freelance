'use client';
import { TAB_LABEL } from '@/lib/headhunters/editor-copy';
import { useViewMode } from './view-mode';

// The sub tabs of the home and profile panels. The third one exists only while the headhunter feature switch is on.
export function RoleChoice({ headhunterEnabled, label }: { headhunterEnabled: boolean; label?: string }) {
  const { mode, setMode, headhunter, setHeadhunter } = useViewMode();
  const onHeadhunter = headhunterEnabled && headhunter;
  const tabs = [
    { key: 'freelancer', text: 'אני פרילנסר/ית', selected: !onHeadhunter && mode === 'freelancer', pick: () => setMode('freelancer') },
    { key: 'publisher', text: 'אני מחפש/ת פרילנסר', selected: !onHeadhunter && mode === 'publisher', pick: () => setMode('publisher') },
    ...(headhunterEnabled ? [{ key: 'headhunter', text: TAB_LABEL, selected: onHeadhunter, pick: () => setHeadhunter(true) }] : []),
  ];
  return <div className="role-choice" {...(label ? { 'aria-label': label } : {})}>
    {tabs.map((tab) => <button type="button" key={tab.key} aria-pressed={tab.selected} className={tab.selected ? 'selected' : ''} onClick={tab.pick}>{tab.text}</button>)}
  </div>;
}
