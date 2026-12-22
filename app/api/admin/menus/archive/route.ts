import type { NextRequest } from 'next/server';
import { DELETE as archiveOneMenu } from '../route';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Compatibility for signed operator clients. Expired menus are already
// excluded from the public week. Never silently archive drafts in bulk.
// Use the same session, CSRF, version and audit checks as the menu editor.
export async function POST(request: NextRequest) {
  return archiveOneMenu(request);
}
