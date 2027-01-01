-- Everything a fleet agent role can reach, in every schema, from the catalog. Read-only, safe anywhere.
--
-- The migration's own last check looks only at schema public. This one also covers the other schemas,
-- sequences, functions that run as the caller, and the database itself. All 12 roles must be equal, so a
-- line that only some of them have ends in the number that do.
-- Used by tests/fleet-agent-logins.test.ts. Run it again on the real database before any agent is enabled:
-- the API only serves the schemas it is set to expose, so a line for a schema it does not expose is not reachable there.
WITH r AS (SELECT oid, rolname FROM pg_roles WHERE rolname LIKE 'fleet\_trinity\_%'),
s AS (SELECT oid, nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog', 'information_schema') AND nspname NOT LIKE 'pg\_toast%' AND nspname NOT LIKE 'pg\_temp%'),
c AS (SELECT c.oid, c.relkind, format('%I.%I', s.nspname, c.relname) AS name FROM pg_class c JOIN s ON s.oid = c.relnamespace),
found AS (
  SELECT r.rolname, 'use' AS can, 'schema ' || s.nspname AS what FROM r, s WHERE has_schema_privilege(r.oid, s.oid, 'USAGE')
  UNION ALL SELECT r.rolname, 'create in', 'schema ' || s.nspname FROM r, s WHERE has_schema_privilege(r.oid, s.oid, 'CREATE')
  UNION ALL SELECT r.rolname, p, c.name FROM r, c, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
    WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f') AND (p <> 'MAINTAIN' OR current_setting('server_version_num')::int >= 170000) AND has_table_privilege(r.oid, c.oid, p)
  UNION ALL SELECT r.rolname, p, c.name || '.' || a.attname FROM r, c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
    WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f') AND NOT has_table_privilege(r.oid, c.oid, p) AND has_column_privilege(r.oid, c.oid, a.attnum, p)
  UNION ALL SELECT r.rolname, p, 'sequence ' || c.name FROM r, c, unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) p WHERE c.relkind = 'S' AND has_sequence_privilege(r.oid, c.oid, p)
  UNION ALL SELECT r.rolname, 'run', format('%I.%I(%s)', s.nspname, f.proname, pg_get_function_identity_arguments(f.oid)) FROM r, pg_proc f JOIN s ON s.oid = f.pronamespace WHERE has_function_privilege(r.oid, f.oid, 'EXECUTE')
  UNION ALL SELECT r.rolname, 'act as', o.rolname FROM r, pg_roles o WHERE o.oid <> r.oid AND pg_has_role(r.oid, o.oid, 'MEMBER')
  UNION ALL SELECT r.rolname, 'owns', c.name FROM r JOIN pg_class k ON k.relowner = r.oid JOIN c ON c.oid = k.oid
  UNION ALL SELECT r.rolname, 'has', a FROM r JOIN pg_roles p ON p.oid = r.oid, LATERAL (VALUES ('superuser', p.rolsuper), ('create role', p.rolcreaterole), ('create database', p.rolcreatedb), ('login', p.rolcanlogin), ('replication', p.rolreplication), ('bypass row security', p.rolbypassrls)) v(a, yes) WHERE yes
  UNION ALL SELECT r.rolname, 'create in', 'this database' FROM r WHERE has_database_privilege(r.oid, current_database(), 'CREATE')
)
SELECT can, what || CASE WHEN count(DISTINCT rolname) < (SELECT count(*) FROM r) THEN format(' (%s of %s roles)', count(DISTINCT rolname), (SELECT count(*) FROM r)) ELSE '' END AS what
  FROM found GROUP BY can, what ORDER BY found.can COLLATE "C", found.what COLLATE "C";
