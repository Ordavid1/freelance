import { SiteFooter } from '@/components/site-footer';
import Link from 'next/link';
import WorkspaceHome from '@/components/workspace-home';
import { CollectionData, DiscoveryLinks, ProjectLinks, Questions } from '@/components/discovery/public-content';
import { homeTeaser } from '@/lib/seo/comparison';
import { getHomeQuestions } from '@/lib/seo/content';
import { membershipFacts } from '@/lib/seo/facts';
import { metadataFor } from '@/lib/seo/registry';
import { discoveryProjects } from '@/lib/seo/projects';
import { listFeedProjects } from '@/lib/db/projects';
import { headhunterEntryEnabled } from '@/lib/db/headhunters';
import { pageServed } from '@/lib/seo/served';
import { MCP_ENTRY_PATH } from '@/components/mcp-entry-link';
export const dynamic = 'force-dynamic';
export const metadata = metadataFor('/');
// The same listing the public API serves, rendered into the first paint. null (read failed) lets the client fetch it once.
async function initialFeed() {
  try { return await listFeedProjects(); }
  catch (error) { console.error('Home feed unavailable', error instanceof Error ? error.name : 'Error'); return null; }
}
export default async function Home({ searchParams }: { searchParams?: Promise<{ view?: string }> } = {}) {
  const params = await searchParams;
  const initialView = params?.view === 'messages' ? 'הודעות' : 'הבית שלי';
  const [discovery, initialProjects, headhunterEntry, mcpEntry] = await Promise.all([discoveryProjects(), initialFeed(), headhunterEntryEnabled(), pageServed(MCP_ENTRY_PATH)]);
  const projects = discovery.slice(0, 12);
  const facts = membershipFacts();
  return <WorkspaceHome initialView={initialView} initialProjects={initialProjects} headhunterEntry={headhunterEntry} mcpEntry={mcpEntry}><section className="discovery-content" aria-labelledby="discovery-heading"><h2 id="discovery-heading">Freelance Place — מקום לפרילנסרים ולפרויקטים בישראל</h2><p>פרויקט טוב מתחיל בהגדרה ברורה ובאנשים המתאימים. Freelance Place מרכז מרחב עבודה בעברית לפרילנסרים ולעסקים: גילוי פרויקטים, הכנת פרופיל מקצועי וניסוח הצעת מחיר שנבדקת לפני השליחה.</p><p>מחפשים אלטרנטיבה ל־XPlace.com? {homeTeaser(facts)} <Link href="/alternatives/xplace">להשוואה המלאה, עם המקורות והמדידות</Link>.</p><DiscoveryLinks /><ProjectLinks projects={projects} /><Questions items={getHomeQuestions(facts)} /><CollectionData title="פרויקטים לפרילנסרים בישראל" path="/" projects={projects} /></section><div className="workspace-feed-footer"><SiteFooter /></div></WorkspaceHome>;
}
