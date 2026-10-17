// Database security hardening.
// - Enables Row Level Security on every public table.
// - Revokes the Supabase-default grants that expose public tables to the
//   anonymous / authenticated PostgREST roles (which reach the DB via the
//   public REST API using the anon key).
// - Adjusts default privileges so future tables don't auto-grant those roles.
// The app connects as the `postgres` role, which OWNS these tables and has
// rolbypassrls=true, so it is unaffected. Public visitors therefore only ever
// see data through the Express server's own validated routes, never raw DB.

async function migratePart3(db) {
  // RLS / grant hardening only applies to PostgreSQL. Skip entirely on SQLite
  // so we never query PostgreSQL system catalogs (pg_class) through SQLite.
  if (!db || db.dialect !== 'postgres') return;
  let tables = [];
  try {
    tables = (await db.all(`
      SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='r' ORDER BY c.relname`)).map((r) => r.t);
  } catch (e) {
    console.log('security: could not list tables -> ' + e.message);
    return;
  }

  const soft = async (label, sql) => {
    try { await db.run(sql); } catch (e) { console.log('security: ' + label + ' skipped -> ' + e.message); }
  };

  for (const t of tables) {
    await soft('rls ' + t, `ALTER TABLE public."${t}" ENABLE ROW LEVEL SECURITY`);
  }
  await soft('revoke tables', `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated, PUBLIC`);
  await soft('revoke sequences', `REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated, PUBLIC`);
  await soft('default priv tables', `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC`);
  await soft('default priv sequences', `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC`);
}

module.exports = { migratePart3 };
