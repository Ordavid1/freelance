import { noIndex } from '@/lib/seo/site';
import type { Metadata } from 'next';
import WorkspaceHome from '@/components/workspace-home';
import { MCP_ENTRY_PATH } from '@/components/mcp-entry-link';
import { pageServed } from '@/lib/seo/served';
import { headhunterEntryEnabled } from '@/lib/db/headhunters';
export const metadata: Metadata = { robots: noIndex, title: 'הקמת פרופיל' };
export const dynamic = 'force-dynamic';
export default async function ProfileImportPage() { return <WorkspaceHome initialView="פרופיל" headhunterEntry={await headhunterEntryEnabled()} mcpEntry={await pageServed(MCP_ENTRY_PATH)}/>; }
