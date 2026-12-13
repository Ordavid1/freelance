// Compile-time only (picked up by `npm run typecheck`): an ExternalProject must never pass as a Project.
import type { Project } from '../src/lib/data.ts';
import type { ExternalProject } from '../src/lib/external/types.ts';

declare const ext: ExternalProject;
declare const native: Project;

function takesProject(_: Project): void {}
function takesExternal(_: ExternalProject): void {}

// @ts-expect-error an external listing is not a native project
takesProject(ext);
// @ts-expect-error and a native project is not an external listing
takesExternal(native);
// @ts-expect-error the discriminant cannot be faked by a Project
const _origin: 'external' = (native as Project & { origin?: 'external' }).origin;
// @ts-expect-error the slug must carry the ext: prefix
const _slug: ExternalProject['slug'] = 'brand-language';

export {};
