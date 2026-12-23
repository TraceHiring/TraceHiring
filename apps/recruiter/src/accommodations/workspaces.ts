// The workspaces the caller can see, read as the caller under RLS: the extra-time list is asked per workspace
// (specs/m3b-candidate-experience.md §3.5). A workspace where the caller is not staff answers an empty list.
import type { ApiResult } from '../api/client';
import type { RecruiterSupabase } from '../auth/supabase-client';

export interface Workspace {
  id: string;
  name: string;
}

const COLUMNS = 'id,org_id,name';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadWorkspaces(
  supabase: RecruiterSupabase,
  orgId: string,
): Promise<ApiResult<Workspace[]>> {
  try {
    const rows = await supabase.from('workspaces').select(COLUMNS).eq('org_id', orgId);
    if ((rows.error !== null && rows.error !== undefined) || !Array.isArray(rows.data)) {
      return { ok: false, code: 'unavailable' };
    }
    const found: Workspace[] = [];
    for (const raw of rows.data) {
      const row = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      const { id, org_id: org, name } = row;
      if (typeof id !== 'string' || !UUID.test(id) || typeof name !== 'string') {
        return { ok: false, code: 'invalid_response' };
      }
      if (org === orgId) found.push({ id, name });
    }
    return { ok: true, data: found.sort((a, b) => a.name.localeCompare(b.name, 'en')) };
  } catch {
    return { ok: false, code: 'network' };
  }
}
