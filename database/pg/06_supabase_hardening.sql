-- Supabase only (run after 03_roles.sql and 04_indexes.sql).
-- Supabase gives its built-in API roles (anon, authenticated) full rights on new tables
-- in the public schema. This system does not use the Supabase Data API: the app goes
-- through our own Node.js server, which signs in as committee_app. So the API roles get
-- nothing, even if the Data API is switched on later by mistake.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON SCHEMA dw, app FROM anon, authenticated;

-- Same for tables created later by the postgres account.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
