-- =====================================================================
-- DAY 8: WORKING WITH TABLES (DDL - DATA DEFINITION LANGUAGE)
-- Target Engine: MySQL 8.x (InnoDB, utf8mb4, Strict Mode)
-- Topics: CREATE, LIKE vs CTAS, TEMPORARY, INSPECT, ALTER, ONLINE DDL,
--         RENAME SWAP, DELETE vs TRUNCATE vs DROP, GENERATED COLUMNS
-- =====================================================================

SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';

DROP DATABASE IF EXISTS ddl_tables_lab;
CREATE DATABASE ddl_tables_lab
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE ddl_tables_lab;

-- =====================================================================
-- 1. CREATE TABLE (COLUMN CONSTRAINTS, GENERATED COLUMNS, FKs & INDEXES)
-- =====================================================================

-- Parent Table
CREATE TABLE IF NOT EXISTS departments (
  dept_id SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dept_code VARCHAR(10) NOT NULL UNIQUE,
  dept_name VARCHAR(80) NOT NULL,
  annual_budget DECIMAL(12, 2) NOT NULL DEFAULT 100000.00,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT chk_dept_budget CHECK (annual_budget >= 0)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Company organizational departments';

-- Child Table with VIRTUAL Generated Column, CHECK, FOREIGN KEY, and Composite Index
CREATE TABLE IF NOT EXISTS employees (
  emp_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dept_id SMALLINT UNSIGNED NOT NULL,
  emp_code CHAR(8) NOT NULL UNIQUE,
  first_name VARCHAR(50) NOT NULL,
  last_name VARCHAR(50) NOT NULL,
  -- Virtual Generated Column: 0 extra row bytes, computed dynamically & indexable
  full_name VARCHAR(101) GENERATED ALWAYS AS (CONCAT(first_name, ' ', last_name)) VIRTUAL,
  email VARCHAR(120) NOT NULL UNIQUE,
  salary DECIMAL(10, 2) NOT NULL DEFAULT 30000.00,
  hired_at DATE NOT NULL,
  CONSTRAINT chk_emp_salary CHECK (salary >= 15000.00),
  CONSTRAINT fk_emp_dept
    FOREIGN KEY (dept_id) REFERENCES departments(dept_id)
    ON DELETE RESTRICT
    ON UPDATE CASCADE,
  INDEX idx_emp_dept_salary (dept_id, salary),
  INDEX idx_emp_fullname (full_name)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Employee master table';

INSERT INTO departments (dept_code, dept_name, annual_budget) VALUES
('ENG', 'Engineering', 1200000.00),
('DATA', 'Data & Analytics', 850000.00),
('OPS', 'Cloud Operations', 600000.00);

INSERT INTO employees (dept_id, emp_code, first_name, last_name, email, salary, hired_at) VALUES
(1, 'EMP00001', 'Sameer', 'Mohammed', 'sameer@company.io', 95000.00, '2026-01-15'),
(2, 'EMP00002', 'Alice', 'Chen', 'alice@company.io', 110000.00, '2025-11-01'),
(1, 'EMP00003', 'Rahul', 'Verma', 'rahul@company.io', 82000.00, '2026-03-10');

-- =====================================================================
-- 2. CLONING TABLES (LIKE vs CTAS) & TEMPORARY TABLES
-- =====================================================================

-- Pattern A: CREATE TABLE ... LIKE (copies schema, indexes, PK, AUTO_INCREMENT, 0 rows)
CREATE TABLE departments_like_clone LIKE departments;
INSERT INTO departments_like_clone SELECT * FROM departments;

-- Pattern B: CREATE TABLE ... AS SELECT (CTAS: copies rows, DROPS PK & indexes!)
CREATE TABLE departments_ctas_snapshot AS
SELECT dept_id, dept_code, dept_name, annual_budget
FROM departments;

-- Compare preserved indexes: LIKE has PRIMARY + UNIQUE; CTAS has 0 indexes!
SHOW INDEX FROM departments_like_clone;
SHOW INDEX FROM departments_ctas_snapshot;

-- Pattern C: Session-scoped TEMPORARY TABLE (invisible to other sessions)
CREATE TEMPORARY TABLE temp_payroll_preview (
  emp_id INT UNSIGNED PRIMARY KEY,
  full_name VARCHAR(101) NOT NULL,
  monthly_gross DECIMAL(10, 2) NOT NULL
) ENGINE=InnoDB;

INSERT INTO temp_payroll_preview (emp_id, full_name, monthly_gross)
SELECT emp_id, full_name, ROUND(salary / 12, 2)
FROM employees;

SELECT * FROM temp_payroll_preview;

DROP TEMPORARY TABLE IF EXISTS temp_payroll_preview;

-- =====================================================================
-- 3. INSPECTING TABLE STRUCTURE & INFORMATION_SCHEMA METADATA
-- =====================================================================

SHOW FULL TABLES;
DESCRIBE employees;
SHOW FULL COLUMNS FROM employees;
SHOW CREATE TABLE employees;
SHOW TABLE STATUS WHERE Name IN ('departments', 'employees');

SELECT
  TABLE_NAME,
  ENGINE,
  TABLE_ROWS,
  DATA_LENGTH,
  INDEX_LENGTH,
  AUTO_INCREMENT,
  TABLE_COMMENT
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = 'ddl_tables_lab'
ORDER BY TABLE_NAME;

SELECT
  CONSTRAINT_NAME,
  CONSTRAINT_TYPE,
  TABLE_NAME
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
WHERE TABLE_SCHEMA = 'ddl_tables_lab'
ORDER BY TABLE_NAME, CONSTRAINT_TYPE;

-- =====================================================================
-- 4. ALTER TABLE (COLUMNS, CONSTRAINTS, INDEXES & ONLINE DDL)
-- =====================================================================

-- 4A. Instant metadata-only ADD COLUMN at the end of table (MySQL 8.0.12+)
ALTER TABLE departments
  ADD COLUMN cost_center VARCHAR(20) NOT NULL DEFAULT 'CC-000',
  ALGORITHM=INSTANT;

ALTER TABLE employees
  ADD COLUMN bonus_pct DECIMAL(5, 2) NOT NULL DEFAULT 0.00;

-- 4B. Add columns at specific positions (AFTER)
ALTER TABLE employees
  ADD COLUMN middle_name VARCHAR(40) NULL AFTER first_name,
  ADD COLUMN phone VARCHAR(20) NULL AFTER email;

-- 4C. Cleanly rename a column without restating its full type (MySQL 8.0+)
ALTER TABLE employees
  RENAME COLUMN phone TO mobile_number;

-- 4D. Populate NULLs safely before converting a column to NOT NULL with MODIFY COLUMN
UPDATE employees
SET mobile_number = '+91-0000000000'
WHERE emp_id > 0 AND mobile_number IS NULL;

-- CRITICAL RULE: Always restate NOT NULL / DEFAULT in MODIFY COLUMN!
ALTER TABLE employees
  MODIFY COLUMN mobile_number VARCHAR(25) NOT NULL DEFAULT '+91-0000000000';

-- 4E. CHANGE COLUMN (renames + changes type simultaneously)
ALTER TABLE employees
  CHANGE COLUMN middle_name preferred_name VARCHAR(50) NULL;

-- 4F. ALTER COLUMN SET DEFAULT / DROP DEFAULT (fast metadata-only default change)
ALTER TABLE employees
  ALTER COLUMN salary SET DEFAULT 35000.00;

-- 4G. Add & Drop named CHECK constraint and Secondary Index using INPLACE Online DDL
ALTER TABLE employees
  ADD CONSTRAINT chk_bonus_pct CHECK (bonus_pct BETWEEN 0.00 AND 100.00);

ALTER TABLE employees
  ADD INDEX idx_emp_hired_at (hired_at),
  ALGORITHM=INPLACE,
  LOCK=NONE;

ALTER TABLE employees
  DROP CHECK chk_bonus_pct,
  DROP INDEX idx_emp_hired_at;

-- 4H. Drop unneeded column
ALTER TABLE employees
  DROP COLUMN preferred_name;

-- 4I. Adjust next AUTO_INCREMENT seed (useful after bulk import or staging)
ALTER TABLE departments
  AUTO_INCREMENT = 100;

INSERT INTO departments (dept_code, dept_name, annual_budget)
VALUES ('SEC', 'Information Security', 500000.00);

SELECT dept_id, dept_code, dept_name FROM departments ORDER BY dept_id;

-- =====================================================================
-- 5. RENAME TABLE & ATOMIC ZERO-DOWNTIME BLUE/GREEN TABLE SWAP
-- =====================================================================

CREATE TABLE audit_logs_live (
  log_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_msg VARCHAR(120) NOT NULL,
  logged_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

INSERT INTO audit_logs_live (event_msg) VALUES ('v1-initial-boot'), ('v1-user-login');

-- Build rebuilt/refreshed staging table offline without disturbing live traffic
CREATE TABLE audit_logs_staging LIKE audit_logs_live;
INSERT INTO audit_logs_staging (event_msg) VALUES ('v2-fresh-index-rebuild'), ('v2-ready');

-- Atomic Multi-Table Swap: both renames occur together with zero gap!
RENAME TABLE
  audit_logs_live    TO audit_logs_archive,
  audit_logs_staging TO audit_logs_live;

SELECT 'LIVE AFTER SWAP' AS source, log_id, event_msg FROM audit_logs_live
UNION ALL
SELECT 'ARCHIVED TABLE'  AS source, log_id, event_msg FROM audit_logs_archive;

-- =====================================================================
-- 6. DELETE vs TRUNCATE vs DROP (AUTO_INCREMENT & FK ORDERING)
-- =====================================================================

CREATE TABLE staging_imports (
  batch_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payload VARCHAR(60) NOT NULL
) ENGINE=InnoDB;

INSERT INTO staging_imports (payload) VALUES ('row-1'), ('row-2'), ('row-3');

-- DELETE (DML): removes rows, PRESERVES AUTO_INCREMENT counter (next row becomes #4)
DELETE FROM staging_imports WHERE batch_id > 0;
INSERT INTO staging_imports (payload) VALUES ('after-delete');
SELECT batch_id AS id_after_delete, payload FROM staging_imports;

-- TRUNCATE (DDL): drops & recreates tablespace in O(1), RESETS AUTO_INCREMENT to 1!
TRUNCATE TABLE staging_imports;
INSERT INTO staging_imports (payload) VALUES ('after-truncate');
SELECT batch_id AS id_after_truncate, payload FROM staging_imports;

-- Demonstrating Foreign Key Drop Order (Child table MUST be dropped before Parent)
CREATE TABLE demo_parent_orgs (
  org_id INT UNSIGNED PRIMARY KEY,
  org_name VARCHAR(60) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE demo_child_members (
  member_id INT UNSIGNED PRIMARY KEY,
  org_id INT UNSIGNED NOT NULL,
  CONSTRAINT fk_demo_org FOREIGN KEY (org_id) REFERENCES demo_parent_orgs(org_id)
) ENGINE=InnoDB;

-- Invalid order (would fail with ERROR 3730: Cannot drop table referenced by FK):
-- DROP TABLE demo_parent_orgs;

-- Correct order: Drop Child first, then Parent (and clean up demo tables)
DROP TABLE IF EXISTS demo_child_members;
DROP TABLE IF EXISTS demo_parent_orgs;
DROP TABLE IF EXISTS staging_imports, audit_logs_archive, departments_like_clone, departments_ctas_snapshot;

-- Final inspection of remaining core tables
SHOW FULL TABLES;
DESCRIBE employees;
