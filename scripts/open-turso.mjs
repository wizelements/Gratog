import { getTursoAdminClient } from '../lib/auth/turso-admin-store.mjs';
import { tursoStore } from '../lib/db/turso-store.mjs';

export function openTurso(){
  const client=getTursoAdminClient();
  return {client,db:tursoStore(client).db};
}
