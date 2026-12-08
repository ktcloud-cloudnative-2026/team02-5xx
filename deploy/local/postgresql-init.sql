-- Peak Order Local PostgreSQL initialization
-- Execute once against a newly initialized PostgreSQL instance.
-- Set service passwords separately using psql \password.

CREATE ROLE auth_local_user WITH LOGIN;
CREATE DATABASE auth_local OWNER auth_local_user;
REVOKE CONNECT ON DATABASE auth_local FROM PUBLIC;

CREATE ROLE menu_local_user WITH LOGIN;
CREATE DATABASE menu_local OWNER menu_local_user;
REVOKE CONNECT ON DATABASE menu_local FROM PUBLIC;

CREATE ROLE inventory_local_user WITH LOGIN;
CREATE DATABASE inventory_local OWNER inventory_local_user;
REVOKE CONNECT ON DATABASE inventory_local FROM PUBLIC;

CREATE ROLE order_local_user WITH LOGIN;
CREATE DATABASE order_local OWNER order_local_user;
REVOKE CONNECT ON DATABASE order_local FROM PUBLIC;

CREATE ROLE payment_local_user WITH LOGIN;
CREATE DATABASE payment_local OWNER payment_local_user;
REVOKE CONNECT ON DATABASE payment_local FROM PUBLIC;

CREATE ROLE cooking_local_user WITH LOGIN;
CREATE DATABASE cooking_local OWNER cooking_local_user;
REVOKE CONNECT ON DATABASE cooking_local FROM PUBLIC;

-- Restrict access to system databases.
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template0 FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
