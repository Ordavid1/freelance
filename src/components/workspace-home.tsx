'use client';
import { projectSkillMatch, projectSkills } from '@/lib/projects/skills';
import { countAvailable, countTagMatches, feedUniverse, filterFeed, projectDate, projectStatus as statusOf, type FeedPeriod, type FeedStatus } from '@/lib/projects/feed';
import { ProjectDescription } from '@/components/project-description';
import { HeadhunterTag } from '@/components/headhunter-tag';
import { AI_AGENT_BADGE, PROJECT_NEEDS_HEADING, projectNeedsText, SAMPLE_CLIENT_HISTORY, SAMPLE_FEED_HINT, SAMPLE_FOOTER_TEXT, showsAiBadge, showsLiveBadge } from '@/lib/projects/presentation';
import { LiveBadge } from '@/components/live-badge';
import { EmploymentBadge } from '@/components/employment-badge';
import { requiresQuote, EMPLOYMENT_FIELD_LABEL, EMPLOYMENT_FILTER_ALL_LABEL, EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, employmentTypeOf, isEmploymentType, type EmploymentFilter } from '@/lib/projects/employment';
import { useViewMode } from './view-mode';
import { useState, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { MyApplications } from './my-applications';
import { projects, type Project } from '@/lib/data';
import '@/app/studio.css';
import '@/app/workspace-responsive.css';
import '@/app/workspace-palette.css';
import { TrialStatus } from '@/components/trial-status';
import { AuthControl } from '@/components/auth-control';
import { SignInLink } from '@/components/sign-in-link';
import { AccountSafetyNotice } from './account-safety';
import { HeadhunterHomeTab } from './headhunter-entry';
import { RoleChoice } from './role-choice';
import { ShareProjectButton } from './share-project-button';
import { projectCardId, sharedProjectSlug } from '@/lib/projects/share-link';
import { ChangelogButton } from './changelog';
import { McpEntryLink } from './mcp-entry-link';
import { InstagramLink } from './instagram-link';
import ExternalOpportunities from './external-opportunities';
import { ViewerProvider, useViewer } from '@/components/viewer-context';
// Heavy views load only when they are opened.
const ProjectComposer = dynamic(() => import('@/components/actions').then((module) => module.ProjectComposer));
const ProfileSetup = dynamic(() => import('@/components/publisher-profile-setup').then((module) => module.ProfileSetup));
const StudioInbox = dynamic(() => import('@/components/studio-tools').then((module) => module.StudioInbox));
const BidForm = dynamic(() => import('@/components/studio-tools').then((module) => module.BidForm));
const ProjectProposals = dynamic(() => import('@/components/project-proposals').then((module) => module.ProjectProposals));
const ProjectEditor = dynamic(() => import('@/components/actions').then((module) => module.ProjectEditor));
const CloseProjectButton = dynamic(() => import('@/components/project-proposals').then((module) => module.CloseProjectButton));
// The hard-coded demo cards in lib/data.ts have no project page and closed projects answer 404 there,
// so only open projects from the database link to their own page.
// Welcome panel for visitors without a session; it replaces the personal KPIs, which only make sense signed in.
// Built-in showcase cards and closed projects (no new proposals) get no share button.
const demoSlugs = new Set(projects.map((project) => project.slug));
const isShareable = (project: Project) => !demoSlugs.has(project.slug) && statusOf(project) === 'open';
const WELCOME_TITLE='ברוכים הבאים.';
const WELCOME_NOTE='התחברו כדי להקים פרופיל, להגיש הצעות ולנהל שיחות. אפשר לעיין בפרויקטים גם בלי חשבון.';
const WELCOME_CTA='התחברות והקמת פרופיל';
const menus=['הבית שלי','פרופיל','הודעות','מנוי ותשלומים','פרסום פרויקט'];
type ProjectSort = 'recent' | 'value-low' | 'value-high' | 'date-value' | 'applications-low' | 'applications-high';
function budgetRange(value: string) { const numbers=value.match(/[\d,]+/g)?.map(item=>Number(item.replaceAll(',',''))).filter(Number.isFinite)||[]; return numbers.length ? [Math.min(...numbers),Math.max(...numbers)] as const : [0,0] as const; }
type WorkspaceHomeProps = { children?: ReactNode; headhunterEntry?: boolean; mcpEntry?: boolean; initialView?: 'הבית שלי' | 'פרופיל' | 'פרסום פרויקט' | 'הודעות'; initialProjects?: Project[] | null };
export default function WorkspaceHome(props: WorkspaceHomeProps) { return <ViewerProvider><WorkspaceHomeContent {...props}/></ViewerProvider>; }
function WorkspaceHomeContent({children, initialView = 'הבית שלי', initialProjects = null, headhunterEntry = false, mcpEntry = false}: WorkspaceHomeProps){
 const viewer=useViewer();const signedIn=viewer.status==='signed-in';const viewerName=viewer.user?.name||viewer.user?.email?.split('@')[0]||'';
 // The server renders the public feed; the client only fetches it when the server could not (initialProjects === null).
 const [tags,setTags]=useState<string[]>([]);const [liveProjects,setLiveProjects]=useState<Project[]>(initialProjects||[]);const [ownProjects,setOwnProjects]=useState<Project[]>([]);const [editingSlug,setEditingSlug]=useState<string|null>(null);const [matched,setMatched]=useState(false);const [includeAdjacent,setIncludeAdjacent]=useState(true);const [saved,setSaved]=useState<string[]>([]);
 useEffect(()=>{if(initialProjects)return;let active=true;void fetch('/api/marketplace/projects',{cache:'no-store'}).then(response=>response.ok?response.json():{items:[]}).then(data=>{if(active)setLiveProjects(data.items||[])}).catch(()=>{});return()=>{active=false}},[]);
 // A newly published project is merged locally; the public feed is only re-fetched for events without one.
 useEffect(()=>{const onPublished=(event:Event)=>{const project=(event as CustomEvent)?.detail;if(project?.slug){setLiveProjects(old=>[project,...old.filter(item=>item.slug!==project.slug)]);setOwnProjects(old=>[project,...old.filter(item=>item.slug!==project.slug)]);return}void (async()=>{try{const [publicResponse,ownResponse]=await Promise.all([fetch('/api/marketplace/projects',{cache:'no-store'}),signedIn?fetch('/api/marketplace/projects?mine=1',{cache:'no-store'}):Promise.resolve(null)]);if(publicResponse.ok)setLiveProjects((await publicResponse.json()).items||[]);if(ownResponse?.ok)setOwnProjects((await ownResponse.json()).items||[])}catch{}})()};window.addEventListener('fz-project-published',onPublished);return()=>window.removeEventListener('fz-project-published',onPublished)},[signedIn]);
 // Account-only data (profile tags, own projects, saved projects) is requested for signed-in viewers only.
 useEffect(()=>{if(!signedIn)return;let active=true;const syncProfile=async(event?:Event)=>{const eventProfile=(event as CustomEvent)?.detail;if(eventProfile?.skills){setTags(eventProfile.skills);return}try{const response=await fetch('/api/marketplace/profile',{cache:'no-store'});if(response.ok){const data=await response.json();if(active)setTags(data.profile?.skills||[])}}catch{}};
  void syncProfile();
  void fetch('/api/marketplace/projects?mine=1',{cache:'no-store'}).then(response=>response.ok?response.json():{items:[]}).then(data=>{if(active)setOwnProjects(data.items||[])}).catch(()=>{});
  void fetch('/api/marketplace/saved-projects',{cache:'no-store'}).then(response=>response.ok?response.json():{slugs:[]}).then(data=>{if(active)setSaved(data.slugs||[])}).catch(()=>{});
  const handler=(event:Event)=>void syncProfile(event);window.addEventListener('fz-profile-updated',handler);return()=>{active=false;window.removeEventListener('fz-profile-updated',handler)}},[signedIn]);
 const [personalOpen,setPersonalOpen]=useState(true);const [projectsOpen,setProjectsOpen]=useState(false);
 const [view,setView]=useState<string>(initialView);useEffect(()=>{setView(initialView)},[initialView]);const {mode,setMode,headhunter}=useViewMode();const publisher=mode==='publisher';const setPublisher=(value:boolean)=>setMode(value?'publisher':'freelancer');const onHeadhunterTab=headhunterEntry&&headhunter;const [query,setQuery]=useState('');const [open,setOpen]=useState<string|null>(null);const [sent,setSent]=useState<string[]>([]);const [projectStatus,setProjectStatus]=useState<FeedStatus>('all');const [projectSort,setProjectSort]=useState<ProjectSort>('recent');const [projectPeriod,setFeedPeriod]=useState<FeedPeriod>('all');const [projectEmployment,setProjectEmployment]=useState<EmploymentFilter>('all');
 async function toggleSaved(project:Project){if(project.sample)return;const nextSaved=!saved.includes(project.slug);const response=await fetch('/api/marketplace/saved-projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectSlug:project.slug,saved:nextSaved})});if(!response.ok)return;setSaved(nextSaved?saved.includes(project.slug)?saved:[...saved,project.slug]:saved.filter(slug=>slug!==project.slug))}
 const viewingOwn = publisher;
 // Until the session is known the home panel is laid out but invisible, so nothing misleading flashes and nothing shifts.
 const pendingHome = viewer.status==='loading' && view==='הבית שלי';
 const browsable = feedUniverse(liveProjects, projects);
 // A shared link (/?project=<slug>) opens that card: once the project is in the feed, clear anything that would hide it,
 // switch to the public feed, expand the card and bring it into view. It runs once per page load.
 const [sharedSlug,setSharedSlug]=useState<string|null>(null);
 useEffect(()=>{setSharedSlug(sharedProjectSlug(window.location.search))},[]);
 // A shared project can be older than the capped feed: ask for it by slug once and merge it into the feed.
 const askedForShared=useRef(false);
 useEffect(()=>{if(!sharedSlug||askedForShared.current||browsable.some(project=>project.slug===sharedSlug))return;askedForShared.current=true;
  void fetch(`/api/marketplace/projects?slug=${encodeURIComponent(sharedSlug)}`,{cache:'no-store'}).then(response=>response.ok?response.json():{items:[]}).then(data=>{const found=(data.items||[]).filter((item:Project)=>item.slug===sharedSlug);if(found.length)setLiveProjects(old=>[...old.filter(item=>item.slug!==sharedSlug),...found])}).catch(()=>{});
 },[sharedSlug,browsable]);
 useEffect(()=>{if(!sharedSlug||!browsable.some(project=>project.slug===sharedSlug))return;
  setQuery('');setProjectStatus('all');setFeedPeriod('all');setProjectEmployment('all');setMatched(false);if(publisher)setPublisher(false);
  setOpen(sharedSlug);setProjectsOpen(true);setPersonalOpen(false);setScrollTarget(sharedSlug);setSharedSlug(null);
 },[sharedSlug,browsable]);
 // Scrolling waits for the expanded card and the opened mobile panel to be laid out; it retries briefly while they settle.
 const [scrollTarget,setScrollTarget]=useState<string|null>(null);
 useEffect(()=>{if(!scrollTarget)return;let tries=0;let timer=0;
  const attempt=()=>{const card=document.getElementById(projectCardId(scrollTarget));if(card){card.scrollIntoView({block:'start'});const top=card.getBoundingClientRect().top;if(Math.abs(top)<40&&tries>1){setScrollTarget(null);return}}if(++tries<12)timer=window.setTimeout(attempt,150);else setScrollTarget(null)};
  timer=window.setTimeout(attempt,50);return()=>window.clearTimeout(timer)},[scrollTarget]);
 const feedFilters = { status: projectStatus, period: projectPeriod, employment: projectEmployment, query, tags, includeAdjacent };
 const tagMatchCount = countTagMatches(browsable, feedFilters);
 const feedProjects = (viewingOwn ? ownProjects.filter(project => !query || `${project.title} ${project.description} ${project.skills.join(' ')}`.toLowerCase().includes(query.toLowerCase())) : filterFeed(browsable, { ...feedFilters, matchTags: matched })).sort((a,b)=> {
   if(matched&&!viewingOwn){const rank=(project:Project)=>projectSkillMatch(project,tags,includeAdjacent).kind==='direct'?0:1;const difference=rank(a)-rank(b);if(difference)return difference;}
   if (projectSort === 'value-low') return budgetRange(a.budget)[0] - budgetRange(b.budget)[0];
   if (projectSort === 'value-high') return budgetRange(b.budget)[1] - budgetRange(a.budget)[1];
   if (projectSort === 'date-value') return projectDate(b)-projectDate(a) || budgetRange(b.budget)[1]-budgetRange(a.budget)[1];
   if (projectSort === 'applications-low') return a.proposals-b.proposals;
   if (projectSort === 'applications-high') return b.proposals-a.proposals;
   return projectDate(b)-projectDate(a);
 });
 return <div className="studio" dir="rtl"><aside className="personal"><button type="button" className="mobile-panel-toggle" aria-expanded={personalOpen} aria-controls="mobile-personal-content" onClick={()=>setPersonalOpen(!personalOpen)}><span>המרחב האישי</span><span className="mobile-panel-chevron" aria-hidden="true"/></button><div id="mobile-personal-content" className="mobile-panel-content" data-open={personalOpen}><AuthControl/><nav aria-label="המרחב האישי">{menus.map(m=><button key={m} className={view===m?'selected':''} onClick={()=>setView(m)}>{m}</button>)}</nav><div className={`panel-view${pendingHome?' is-pending':''}`} key={view} aria-hidden={pendingHome||undefined}>
 {view==='הבית שלי'&&(signedIn?<><div className="personal-title panel-heading">טוב לראות אותך{viewerName?`, ${viewerName}`:''}.</div><p>מקום לרעיונות שלך.<br/>ולאנשים שיעזרו להם לקרות.</p><RoleChoice headhunterEnabled={headhunterEntry}/>{onHeadhunterTab?<HeadhunterHomeTab/>:<><div className="panel-heading">הפעילות שלך</div><div className="studio-kpis"><div><b>{ownProjects.length}</b><span>הפרויקטים שלך</span></div><div><b>{countAvailable(browsable)}</b><span>פרויקטים זמינים</span></div><div><b>—</b><span>הצעות והודעות חדשות</span></div></div>{!publisher&&<MyApplications revision={sent.length}/>}</>}</>:<><div className="personal-title panel-heading">{WELCOME_TITLE}</div><p>מקום לרעיונות שלך.<br/>ולאנשים שיעזרו להם לקרות.</p><p className="welcome-note">{WELCOME_NOTE}</p><SignInLink className="button button-dark welcome-cta">{WELCOME_CTA}</SignInLink></>)}
 {view==='פרופיל'&&<><h1>הפרופיל שלי</h1><ProfileSetup headhunterEnabled={headhunterEntry}/></>}{view==='הודעות'&&<StudioInbox/>}{view==='פרסום פרויקט'&&<><h1>מה ניצור יחד?</h1><ProjectComposer onPublished={()=>{setPublisher(true);setView('הבית שלי');setPersonalOpen(true);setProjectsOpen(true)}}/></>}{view==='מנוי ותשלומים'&&<TrialStatus full/>}
 </div><footer>{SAMPLE_FOOTER_TEXT}<div className="workspace-legal-links"><Link href="/privacy">מדיניות פרטיות</Link><Link href="/terms">תנאי שימוש</Link><ChangelogButton/>{mcpEntry&&<McpEntryLink/>}<InstagramLink/></div></footer><div className="workspace-changelog-row workspace-changelog-row--panel"><ChangelogButton/>{mcpEntry&&<McpEntryLink/>}<InstagramLink/></div></div></aside><main className="studio-feed"><button type="button" className="mobile-panel-toggle" aria-expanded={projectsOpen} aria-controls="mobile-projects-content" onClick={()=>setProjectsOpen(!projectsOpen)}><span>{viewingOwn?'הפרויקטים שלי':'פרויקטים לפרילנסרים'}</span><span className="mobile-panel-chevron" aria-hidden="true"/></button><div id="mobile-projects-content" className="mobile-panel-content" data-open={projectsOpen}><AccountSafetyNotice/><div className="feed-intro"><div><span className="soft-label">{viewingOwn?'הפרויקטים שלך':'נמצא את החיבור הבא'}</span><h1>{viewingOwn?'הפרויקטים שלי':'פרויקטים לפרילנסרים בישראל'}</h1><p>{viewingOwn?'הפרויקטים שלך והצעות אמיתיות שהתקבלו.':'פרויקטים פתוחים לפרילנסרים.'}</p></div><Image className="feed-brand-mark" src="/freelance-place-logo.svg" width={56} height={56} alt="Freelance Place" priority/></div><div className="studio-search"><span>⌕</span><input aria-label="חיפוש פרויקטים" placeholder="מה מעניין אותך? כישור, תחום או פרויקט…" value={query} onChange={e=>setQuery(e.target.value)}/><span>{feedProjects.length} פרויקטים</span></div>{!viewingOwn&&<div className="project-filters"><label>סטטוס<select value={projectStatus} onChange={event=>setProjectStatus(event.target.value as FeedStatus)}><option value="all">פתוחים וסגורים</option><option value="open">פתוחים</option><option value="closed">סגורים</option></select></label><label>מיון<select value={projectSort} onChange={event=>setProjectSort(event.target.value as ProjectSort)}><option value="recent">תאריך: מהחדש לישן</option><option value="value-low">תקציב: נמוך לגבוה</option><option value="value-high">תקציב: גבוה לנמוך</option><option value="date-value">תאריך ותקציב</option><option value="applications-low">מספר הצעות: מעט להרבה</option><option value="applications-high">מספר הצעות: הרבה למעט</option></select></label><label>תקופה<select value={projectPeriod} onChange={event=>setFeedPeriod(event.target.value as FeedPeriod)}><option value="all">כל התקופות</option><option value="24h">24 השעות האחרונות</option><option value="72h">72 השעות האחרונות</option><option value="week">השבוע האחרון</option><option value="fortnight">השבועיים האחרונים</option><option value="month">החודש האחרון</option></select></label><label>{EMPLOYMENT_FIELD_LABEL}<select value={projectEmployment} onChange={event=>{const value=event.target.value;setProjectEmployment(value==='all'||isEmploymentType(value)?value:'all')}}><option value="all">{EMPLOYMENT_FILTER_ALL_LABEL}</option>{EMPLOYMENT_TYPES.map(type=><option key={type} value={type}>{EMPLOYMENT_LABELS[type]}</option>)}</select></label></div>}{!viewingOwn&&<button className="tag-filter" aria-pressed={matched} disabled={!tags.length} title={!tags.length?'הוסיפו כישורים בפרופיל כדי לסנן פרויקטים':undefined} onClick={()=>setMatched(!matched)}>{matched?'✓ לפי התגיות שלי':'סינון לפי התגיות שלי'} ({tagMatchCount})</button>}<div className="studio-feed-label"><h2>{viewingOwn?'הפרויקטים שלך':'פרויקטים בשבילך'}</h2><span>{SAMPLE_FEED_HINT}</span></div>
 {matched&&!viewingOwn&&<label className="adjacent-work-choice"><input type="checkbox" checked={includeAdjacent} onChange={event=>setIncludeAdjacent(event.target.checked)}/>כולל פרויקטים בכישורים קרובים</label>}
 {matched&&!viewingOwn&&<p className="skill-filter-summary" role="status">מציגים {feedProjects.length} פרויקטים לפי הכישורים שלך: {tags.join(' · ')}. <button onClick={()=>setMatched(false)}>הצגת כל הפרויקטים</button></p>}
 {!feedProjects.length&&<div className="studio-project empty-state"><strong>לא נמצאו פרויקטים לפי הסינון הנוכחי</strong>אפשר לשנות את החיפוש והמסננים או לעדכן את הכישורים בפרופיל.</div>}
 {feedProjects.slice(0, 100).map((project, index) => {
   const skillMatch = matched && !viewingOwn ? projectSkillMatch(project, tags, includeAdjacent) : null;
   const projectStatusValue = statusOf(project);
   const isOpen = open === project.slug;
   // A tagged card renders this row beside the expand button (the tag is a link and cannot sit inside the button).
   const categoryLabel = <><span className={`category-dot tone-${index}`}/>{project.category}{showsAiBadge(project) && <span className="ai-agent-badge">{AI_AGENT_BADGE}</span>}{showsLiveBadge(project) && <LiveBadge/>}<EmploymentBadge type={employmentTypeOf(project)}/></>;
   const closeProject = () => {
     const close = (items: Project[]) => items.map((item) => item.slug === project.slug ? { ...item, status: 'closed' } : item);
     setOwnProjects(close);
     setLiveProjects(close);
     setOpen((current) => current === project.slug ? null : current);
   };
   const saveEdit = (updated: Partial<Project>) => {
     const apply = (items: Project[]) => items.map((item) => item.slug === project.slug ? { ...item, ...updated, slug: item.slug } : item);
     setOwnProjects(apply);
     setLiveProjects(apply);
     setEditingSlug(null);
   };
   return <article className={`studio-project ${isOpen ? 'expanded' : ''} ${projectStatusValue === 'closed' ? 'closed' : ''}`} id={projectCardId(project.slug)} key={project.slug}>
     <div className={`project-summary${isShareable(project) ? ' has-share' : ''}${project.headhunter ? ' has-hh-tag' : ''}`}>
       {project.headhunter && <div className="project-category" onClick={(event) => { if (!(event.target as HTMLElement).closest('a')) setOpen(isOpen ? null : project.slug); }}>{categoryLabel}<HeadhunterTag headhunter={project.headhunter}/><small>{project.posted}</small></div>}
       <button className="expand-project" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : project.slug)}>
         {!project.headhunter && <div className="project-category">{categoryLabel}<small>{project.posted}</small></div>}
         <h2>{project.title}</h2>
         {skillMatch && skillMatch.kind !== 'none' && <span className={`skill-match-badge ${skillMatch.kind}`}>{skillMatch.kind === 'direct' ? 'מתאים לכישורים שלך' : `כישורים קרובים · ${skillMatch.reason}`}</span>}
         {projectStatusValue === 'closed' && <span className="project-closed-badge">נסגר</span>}
         {projectStatusValue === 'open' && <ProjectDescription text={project.description}/>}
         {projectStatusValue === 'open' && <div className="project-bottom"><strong dir="ltr">{project.budget}</strong><span>{project.deadline}</span><b>{isOpen ? 'סגירה −' : viewingOwn ? 'פרטים נוספים ＋' : 'פרטים והגשת הצעה ＋'}</b></div>}
       </button>
       {viewingOwn && projectStatusValue === 'open' && !project.sample && <div className="project-close-action project-edit-action"><button type="button" aria-expanded={editingSlug === project.slug} onClick={() => setEditingSlug(editingSlug === project.slug ? null : project.slug)}>{editingSlug === project.slug ? 'ביטול העריכה' : 'עריכת הפרויקט'}</button></div>}
       {viewingOwn && projectStatusValue === 'open' && <CloseProjectButton projectSlug={project.slug} onClosed={closeProject}/>}
       <button className="studio-save" aria-label={saved.includes(project.slug) ? 'הסרת פרויקט שמור' : 'שמירת פרויקט'} aria-pressed={saved.includes(project.slug)} disabled={project.sample || projectStatusValue === 'closed'} onClick={() => void toggleSaved(project)}>{saved.includes(project.slug) ? '♥' : '♡'}</button>
       {isShareable(project) && <ShareProjectButton slug={project.slug} title={project.title}/>}
     </div>
     {viewingOwn && projectStatusValue === 'open' && editingSlug === project.slug && <ProjectEditor project={{ ...project, employmentType: employmentTypeOf(project), skills: projectSkills(project) }} onSaved={(updated) => saveEdit(updated as Partial<Project>)} onCancel={() => setEditingSlug(null)}/>}
     {viewingOwn && (projectStatusValue !== 'closed' || isOpen) && <ProjectProposals projectSlug={project.slug} initialStatus={projectStatusValue}/>}
     {isOpen && <div className="project-expanded"><div className="expanded-facts"><div><h3>על הלקוח/ה</h3><p>{project.client}{showsAiBadge(project) && <span className="ai-agent-badge">{AI_AGENT_BADGE}</span>}</p><small>{project.sample ? SAMPLE_CLIENT_HISTORY : project.clientHistory}</small>{project.sample && project.ownerPersona && <small>{project.ownerPersona}</small>}</div><div><h3>כישורים רלוונטיים</h3><div className="studio-tags">{projectSkills(project).map((skill) => <span key={skill}>{skill}</span>)}</div></div></div>{!viewingOwn && projectStatusValue === 'open' && <div className="project-needs"><h3>{PROJECT_NEEDS_HEADING}</h3><p>{projectNeedsText(requiresQuote(employmentTypeOf(project)))}</p></div>}{!viewingOwn && (projectStatusValue === 'closed' ? <p className="closed-project-note">הפרויקט נסגר ולא מקבל הצעות חדשות.</p> : <BidForm project={project.slug} sample={project.sample} employmentType={employmentTypeOf(project)} onSent={() => setSent((old) => old.includes(project.slug) ? old : [...old, project.slug])}/>)}</div>}
   </article>;
 })}<p className="feed-end">מצאת משהו מסקרן? כל הפרטים נפתחים כאן, בלי לאבד את המקום.</p>{signedIn&&!viewingOwn&&<ExternalOpportunities/>}</div><div className="workspace-public-content">{children}</div><div className="workspace-changelog-row"><ChangelogButton/>{mcpEntry&&<McpEntryLink/>}<InstagramLink/></div></main></div>
}
