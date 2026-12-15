-- Creates the two database roles and one database. Run it once per database as
-- an administrator, with psql. It is safe to run again: it creates only what is
-- missing, and never drops or empties anything.
--
--   psql -U postgres -h localhost -v db=sportvenue_dev -f scripts/setup-database.sql
--
-- It asks for a password for each role the first time, without showing it. If
-- that step is interrupted, set the password later with: \password sportvenue_app
--
--   sportvenue_owner  owns the tables. Only migrations use it (MIGRATION_DATABASE_URL).
--   sportvenue_app    reads and writes rows, nothing else. The server uses it (DATABASE_URL).

\set ON_ERROR_STOP on

\if :{?db}
\else
  \echo 'Name the database: -v db=sportvenue_dev'
  \quit
\endif

SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'sportvenue_owner') AS create_owner,
       NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'sportvenue_app') AS create_app \gset

-- \password sends only a hash, so the password reaches neither the screen nor the
-- server's log. Scripts can pass -v owner_password=... and -v app_password=... instead.
\if :create_owner
  CREATE ROLE sportvenue_owner LOGIN;
  \if :{?owner_password}
    ALTER ROLE sportvenue_owner PASSWORD :'owner_password';
  \else
    \echo 'Choose a password for sportvenue_owner (migrations).'
    \password sportvenue_owner
  \endif
\endif

\if :create_app
  CREATE ROLE sportvenue_app LOGIN;
  \if :{?app_password}
    ALTER ROLE sportvenue_app PASSWORD :'app_password';
  \else
    \echo 'Choose a password for sportvenue_app (the server).'
    \password sportvenue_app
  \endif
\endif

-- A stuck query or a forgotten transaction must not hold a connection or a lock for long.
ALTER ROLE sportvenue_app SET statement_timeout = '10s';
ALTER ROLE sportvenue_app SET idle_in_transaction_session_timeout = '10s';
-- Compiling a query pays off for long reports. Ours are short, and it made lists about twice as slow.
ALTER ROLE sportvenue_app SET jit = off;

SELECT format('CREATE DATABASE %I OWNER sportvenue_owner', :'db')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db') \gexec

\connect :"db"

REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO sportvenue_app;

ALTER SCHEMA public OWNER TO sportvenue_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO sportvenue_app;

-- Tables that later migrations create get the same privileges, so migrations never mention roles.
ALTER DEFAULT PRIVILEGES FOR ROLE sportvenue_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sportvenue_app;

\echo Database :db is ready. Next: npm run db:migrate
