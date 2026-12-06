-- Database-level access control (separate from the app's member/head/admin roles).
-- Each program connects with its own account and only gets the privileges it needs.
-- The passwords below are classroom-only example values. Change them on any shared machine.

DROP USER IF EXISTS 'committee_app'@'127.0.0.1', 'committee_etl'@'127.0.0.1',
                    'committee_report'@'127.0.0.1', 'committee_backup'@'127.0.0.1';
DROP ROLE IF EXISTS role_app, role_etl, role_report, role_backup;

CREATE ROLE role_app;      -- the Node API: day-to-day reads and writes, no schema changes
CREATE ROLE role_etl;      -- the ETL job: read operational data, rebuild the warehouse
CREATE ROLE role_report;   -- the dashboard: read the warehouse only
CREATE ROLE role_backup;   -- backup script: read-only dump privileges

GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON committee_db.* TO role_app;
GRANT SELECT ON committee_dw.* TO role_app;

GRANT SELECT ON committee_db.* TO role_etl;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER ON committee_dw.* TO role_etl;

GRANT SELECT ON committee_dw.* TO role_report;

GRANT SELECT, LOCK TABLES, SHOW VIEW, TRIGGER, EVENT ON committee_db.* TO role_backup;
GRANT SELECT, LOCK TABLES, SHOW VIEW, TRIGGER, EVENT ON committee_dw.* TO role_backup;
-- needed so mysqldump --routines can read stored procedure definitions
GRANT SELECT ON mysql.proc TO role_backup;

CREATE USER 'committee_app'@'127.0.0.1'    IDENTIFIED BY 'app_demo_2026';
CREATE USER 'committee_etl'@'127.0.0.1'    IDENTIFIED BY 'etl_demo_2026';
CREATE USER 'committee_report'@'127.0.0.1' IDENTIFIED BY 'report_demo_2026';
CREATE USER 'committee_backup'@'127.0.0.1' IDENTIFIED BY 'backup_demo_2026';

GRANT role_app    TO 'committee_app'@'127.0.0.1';
GRANT role_etl    TO 'committee_etl'@'127.0.0.1';
GRANT role_report TO 'committee_report'@'127.0.0.1';
GRANT role_backup TO 'committee_backup'@'127.0.0.1';

SET DEFAULT ROLE role_app    FOR 'committee_app'@'127.0.0.1';
SET DEFAULT ROLE role_etl    FOR 'committee_etl'@'127.0.0.1';
SET DEFAULT ROLE role_report FOR 'committee_report'@'127.0.0.1';
SET DEFAULT ROLE role_backup FOR 'committee_backup'@'127.0.0.1';

FLUSH PRIVILEGES;
