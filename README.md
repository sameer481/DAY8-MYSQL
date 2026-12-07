# Day 8: Working with Tables (DDL) Master Guide

A comprehensive architectural and practical guide to **MySQL 8.x Data Definition Language (DDL)** — covering table creation (`CREATE TABLE`, `LIKE`, `CTAS`, `TEMPORARY`), schema inspection (`DESCRIBE`, `SHOW CREATE TABLE`, `INFORMATION_SCHEMA`), safe schema evolution (`ALTER TABLE`, `ALGORITHM=INSTANT` / `INPLACE` / `COPY`), atomic table swaps (`RENAME TABLE`), and cleanup (`DELETE` vs `TRUNCATE` vs `DROP`).

---

## 📑 Table of Contents
1. [What is DDL & How MySQL Executes It](#1-what-is-ddl--how-mysql-executes-it)
   - [Implicit Commit & Atomic DDL in MySQL 8.0](#implicit-commit--atomic-ddl-in-mysql-80)
2. [Creating Tables (`CREATE TABLE`)](#2-creating-tables-create-table)
   - [Full Anatomy of `CREATE TABLE`](#full-anatomy-of-create-table)
   - [Cloning Tables: `LIKE` vs `CTAS` (`CREATE TABLE ... AS SELECT`)](#cloning-tables-like-vs-ctas-create-table--as-select)
   - [Temporary Tables (`CREATE TEMPORARY TABLE`)](#temporary-tables-create-temporary-table)
   - [Generated Columns (`VIRTUAL` vs `STORED`)](#generated-columns-virtual-vs-stored)
3. [Inspecting Table Structure & Metadata](#3-inspecting-table-structure--metadata)
4. [Modifying Tables (`ALTER TABLE`)](#4-modifying-tables-alter-table)
   - [Adding, Dropping & Renaming Columns](#adding-dropping--renaming-columns)
   - [The `MODIFY COLUMN` & `CHANGE COLUMN` Trap](#the-modify-column--change-column-trap)
   - [Managing Constraints & Indexes via `ALTER TABLE`](#managing-constraints--indexes-via-alter-table)
   - [Online DDL: `INSTANT` vs `INPLACE` vs `COPY`](#online-ddl-instant-vs-inplace-vs-copy)
5. [Renaming & Swapping Tables (`RENAME TABLE`)](#5-renaming--swapping-tables-rename-table)
6. [Removing Data & Tables: `DELETE` vs `TRUNCATE` vs `DROP`](#6-removing-data--tables-delete-vs-truncate-vs-drop)
   - [Foreign Key Drop Order](#foreign-key-drop-order)
7. [Production DDL Best Practices](#7-production-ddl-best-practices)
8. [Common Interview Questions](#8-common-interview-questions)

---

## 1. What is DDL & How MySQL Executes It

**DDL (Data Definition Language)** consists of SQL commands that define, inspect, modify, or destroy database structures (tables, columns, indexes, constraints, views, schemas) rather than the row data inside them:
- `CREATE TABLE`
- `ALTER TABLE`
- `RENAME TABLE`
- `TRUNCATE TABLE`
- `DROP TABLE`

### Implicit Commit & Atomic DDL in MySQL 8.0

1. **Implicit Commit Rule (Cannot `ROLLBACK` DDL!)**:
   In MySQL, executing any DDL statement (`CREATE`, `ALTER`, `TRUNCATE`, `DROP`, `RENAME`) **automatically triggers an implicit `COMMIT`** of any currently open transaction right before it runs. You cannot wrap `DROP TABLE` or `ALTER TABLE` inside `START TRANSACTION ... ROLLBACK` to undo it.
   ```sql
   START TRANSACTION;
     INSERT INTO accounts (id, balance) VALUES (10, 500.00);
     CREATE TABLE temp_audit (id INT);  -- ⚠️ Implicitly COMMITS the INSERT above!
   ROLLBACK;                            -- Too late! Row id=10 is already permanently committed!
   ```
2. **Atomic DDL in MySQL 8.0**:
   Prior to MySQL 8.0, DDL metadata lived in `.frm` files on disk, so a server crash mid-DDL could leave orphan files out of sync with InnoDB. MySQL 8.0 introduced a **transactional Data Dictionary** stored inside InnoDB tables—so each individual DDL statement is **atomic** (either it completes fully or cleans up completely on crash/failure). *(Note: atomic crash-safety is not the same as user-controlled `ROLLBACK`.)*

---

## 2. Creating Tables (`CREATE TABLE`)

### Full Anatomy of `CREATE TABLE`

```sql
CREATE TABLE IF NOT EXISTS employees (
  emp_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dept_id SMALLINT UNSIGNED NOT NULL,
  emp_code CHAR(8) NOT NULL UNIQUE,
  first_name VARCHAR(50) NOT NULL,
  last_name VARCHAR(50) NOT NULL,
  full_name VARCHAR(101) GENERATED ALWAYS AS (CONCAT(first_name, ' ', last_name)) VIRTUAL,
  email VARCHAR(120) NOT NULL UNIQUE,
  salary DECIMAL(10, 2) NOT NULL DEFAULT 30000.00,
  hired_at DATE NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT chk_salary CHECK (salary >= 15000.00),
  CONSTRAINT fk_emp_dept FOREIGN KEY (dept_id) REFERENCES departments(dept_id)
    ON DELETE RESTRICT
    ON UPDATE CASCADE,
  INDEX idx_emp_dept_salary (dept_id, salary)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Core employee master table';
```

**Key Clauses Explained:**
- **`IF NOT EXISTS`**: Prevents `ERROR 1050` if the table already exists (makes migration scripts safer to re-run, though check schema drift carefully).
- **`ENGINE=InnoDB`**: Default transactional storage engine supporting ACID transactions, row-level locking, and Foreign Keys.
- **`DEFAULT CHARSET=utf8mb4`**: Ensures full 4-byte UTF-8 Unicode (including emojis) even if server defaults differ.
- **`COMMENT`**: Attaches documentation directly inside `INFORMATION_SCHEMA.TABLES` / `SHOW CREATE TABLE`.

### Cloning Tables: `LIKE` vs `CTAS` (`CREATE TABLE ... AS SELECT`)

| Feature | `CREATE TABLE copy LIKE src;` | `CREATE TABLE copy AS SELECT * FROM src;` |
| :--- | :--- | :--- |
| **Copies Schema & Column Types** | ✅ Exact copy | ⚠️ Infers types from `SELECT` result |
| **Copies `PRIMARY KEY` & Indexes** | ✅ Yes | ❌ **NO** (dropped!) |
| **Copies `AUTO_INCREMENT` & `DEFAULT`** | ✅ Yes | ❌ **NO** (dropped!) |
| **Copies `CHECK` / `FOREIGN KEY`** | ✅ `CHECK` copied (`FK`s are NOT copied by `LIKE`!) | ❌ **NO** |
| **Copies Row Data** | ❌ Empty table (`0` rows) | ✅ Copies rows returned by `SELECT` |
| **Common Pattern** | `CREATE TABLE t_new LIKE t;` followed by `INSERT INTO t_new SELECT * FROM t;` | Quick one-off reporting snapshots |

> [!TIP]
> **Best Practice for Full Table Clones:** When you need an exact clone with both indexes and rows, run `CREATE TABLE new_tbl LIKE old_tbl;` first, then `INSERT INTO new_tbl SELECT * FROM old_tbl;`!

### Temporary Tables (`CREATE TEMPORARY TABLE`)

```sql
CREATE TEMPORARY TABLE session_cart (
  product_id BIGINT UNSIGNED NOT NULL,
  qty SMALLINT UNSIGNED NOT NULL
) ENGINE=InnoDB;
```
- **Session-Scoped**: Visible *only* to the database connection that created it; two sessions can each create a temporary table named `session_cart` simultaneously without collision.
- **Auto-Cleanup**: Dropped automatically when the client disconnects (or manually via `DROP TEMPORARY TABLE IF EXISTS session_cart;`).
- **Shadowing**: If a temporary table shares the name of a permanent table, queries resolve to the temporary table until it is dropped.

### Generated Columns (`VIRTUAL` vs `STORED`)

| Type | Disk Storage | Computed When? | Indexable in InnoDB? | Best Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **`VIRTUAL`** *(Default)* | `0` bytes in table rows | On `SELECT` / index update | ✅ Yes (creates secondary B+ Tree) | Extracting JSON keys, `CONCAT(first, ' ', last)`, lowercase emails |
| **`STORED`** | Stored physically on disk | On `INSERT` & `UPDATE` | ✅ Yes | Expensive expressions read frequently and rarely written |

---

## 3. Inspecting Table Structure & Metadata

| Command | Purpose |
| :--- | :--- |
| `SHOW TABLES;` | List all tables & views in the active database |
| `SHOW FULL TABLES;` | Shows `Table_type` (`BASE TABLE` vs `VIEW`) |
| `DESCRIBE employees;` (or `DESC employees;`) | Quick overview of columns, types, nullability, keys, defaults |
| `SHOW FULL COLUMNS FROM employees;` | Includes collations, privileges, and column comments |
| `SHOW CREATE TABLE employees;` | Prints exact DDL needed to recreate the table, indexes & FKs |
| `SHOW INDEX FROM employees;` | Inspects `PRIMARY`, `UNIQUE`, and secondary B+ Tree indexes + cardinality |
| `SHOW TABLE STATUS LIKE 'employees';` | Checks engine, `Row_format`, approx `Rows`, `Data_length`, `Auto_increment` |
| `SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ...;` | Programmatic metadata querying across tables, columns, and constraints |

---

## 4. Modifying Tables (`ALTER TABLE`)

### Adding, Dropping & Renaming Columns

```sql
-- 1. Add a column at the end (can be INSTANT in MySQL 8.0!)
ALTER TABLE employees
  ADD COLUMN bonus_pct DECIMAL(5, 2) NOT NULL DEFAULT 0.00;

-- 2. Add a column at a specific position (FIRST or AFTER col_name)
ALTER TABLE employees
  ADD COLUMN middle_name VARCHAR(40) NULL AFTER first_name;

-- 3. Rename a column cleanly WITHOUT changing its data type (MySQL 8.0+)
ALTER TABLE employees
  RENAME COLUMN bonus_pct TO annual_bonus_pct;

-- 4. Drop a column permanently
ALTER TABLE employees
  DROP COLUMN middle_name;
```

### The `MODIFY COLUMN` & `CHANGE COLUMN` Trap

> [!CAUTION]
> **Critical MySQL Gotcha:** Both `MODIFY COLUMN` (keeps name, changes type/position) and `CHANGE COLUMN` (renames + changes type) **overwrite the entire column definition!**
> If a column was `VARCHAR(50) NOT NULL DEFAULT 'India'` and you run:
> ```sql
> ALTER TABLE users MODIFY COLUMN country VARCHAR(80);
> ```
> You just **silently made `country` nullable (`NULL`) and wiped out its `DEFAULT`!** Always repeat `NOT NULL`, `DEFAULT`, and `COMMENT` in `MODIFY` / `CHANGE`!

- **`MODIFY COLUMN`**: Changes data type, nullability, default, or position (`FIRST`/`AFTER`), keeping the same name.
- **`CHANGE COLUMN old_col new_col <full_definition>`**: Renames and/or redefines a column (legacy way before `RENAME COLUMN` existed in MySQL 8.0).
- **`ALTER COLUMN col SET DEFAULT val` / `DROP DEFAULT`**: Updates only the default value quickly (metadata-only).

### Managing Constraints & Indexes via `ALTER TABLE`

```sql
-- Add & Drop Named CHECK Constraint (MySQL 8.0.16+)
ALTER TABLE employees ADD CONSTRAINT chk_min_salary CHECK (salary >= 20000.00);
ALTER TABLE employees DROP CHECK chk_min_salary;

-- Add & Drop Index / UNIQUE Constraint
ALTER TABLE employees ADD INDEX idx_emp_hired (hired_at);
ALTER TABLE employees DROP INDEX idx_emp_hired;

-- Add & Drop Foreign Key
ALTER TABLE employees
  ADD CONSTRAINT fk_emp_dept FOREIGN KEY (dept_id) REFERENCES departments(dept_id);
-- Note: DROP FOREIGN KEY removes the constraint, NOT its auto-generated supporting index!
ALTER TABLE employees DROP FOREIGN KEY fk_emp_dept;

-- Reset or bump next AUTO_INCREMENT value (cannot set lower than current MAX(id) + 1)
ALTER TABLE employees AUTO_INCREMENT = 1000;
```

### Online DDL: `INSTANT` vs `INPLACE` vs `COPY`

On production tables with millions of rows, an unguarded `ALTER TABLE` can lock traffic for minutes or hours. MySQL 8.0 InnoDB supports explicit `ALGORITHM` and `LOCK` clauses:

| Algorithm | How It Works | Table Downtime / Locks | Examples in MySQL 8.0 |
| :--- | :--- | :--- | :--- |
| **`INSTANT`** *(8.0.12+)* | Updates metadata in Data Dictionary only — touches **0 data rows**! | Sub-millisecond metadata lock | `ADD COLUMN` (at end in 8.0.12+, anywhere in 8.0.29+), `DROP COLUMN` (8.0.29+), `RENAME COLUMN`, `SET/DROP DEFAULT` |
| **`INPLACE`** | Rebuilds/modifies InnoDB pages in place without full server temp-table copy | `LOCK=NONE` allows concurrent reads & writes | `ADD INDEX`, `DROP INDEX`, `ADD/DROP FOREIGN KEY`, expanding `VARCHAR` within 1B/2B prefix boundary (e.g., `50` $\rightarrow$ `60`) |
| **`COPY`** | Creates a hidden table, copies every row row-by-row, swaps tables | Blocks concurrent `INSERT`/`UPDATE`/`DELETE` (`LOCK=SHARED`) | Changing column data type (`INT` $\rightarrow$ `BIGINT`), changing `VARCHAR` length prefix (`255` chars $\rightarrow$ `256` bytes boundary), changing charset |

```sql
-- Force INSTANT / INPLACE so MySQL fails immediately instead of accidentally locking production!
ALTER TABLE employees
  ADD COLUMN badge_no VARCHAR(20) NULL,
  ALGORITHM=INSTANT;

ALTER TABLE employees
  ADD INDEX idx_emp_lastname (last_name),
  ALGORITHM=INPLACE,
  LOCK=NONE;
```

---

## 5. Renaming & Swapping Tables (`RENAME TABLE`)

`RENAME TABLE` executes atomically at the metadata level:

```sql
-- Simple rename
RENAME TABLE old_orders TO archived_orders;

-- Atomic Zero-Downtime Blue/Green Table Swap (runs in a single atomic operation!)
RENAME TABLE
  catalog_live    TO catalog_backup,
  catalog_staging TO catalog_live;
```
Why use `RENAME TABLE` instead of two separate `ALTER TABLE ... RENAME` commands? With two separate commands, there is a brief moment where `catalog_live` does not exist and application queries fail with `ERROR 1146: Table doesn't exist`. A single multi-table `RENAME TABLE` swaps both atomically!

---

## 6. Removing Data & Tables: `DELETE` vs `TRUNCATE` vs `DROP`

| Dimension | `DELETE FROM tbl [WHERE ...]` | `TRUNCATE TABLE tbl` | `DROP TABLE tbl` |
| :--- | :--- | :--- | :--- |
| **SQL Sub-Language** | **DML** | **DDL** | **DDL** |
| **Removes** | Selected rows (or all rows without `WHERE`) | **All rows** (keeps empty table schema) | **All rows AND table schema/indexes** |
| **Supports `WHERE`?** | ✅ Yes | ❌ No | ❌ No |
| **Can `ROLLBACK`?** | ✅ Yes (before `COMMIT`) | ❌ No (implicit commit) | ❌ No (implicit commit) |
| **`AUTO_INCREMENT` Counter** | ❌ Preserved (next insert continues from old max+1) | ✅ **Resets back to `1`** | N/A (table deleted) |
| **Fires `ON DELETE` Triggers?** | ✅ Yes (row-by-row) | ❌ **No** | ❌ No |
| **Foreign Key Constraint** | Deletes child rows / obeys `ON DELETE` rules | ❌ **Fails (`ERROR 1701`)** if any FK references this table | ❌ **Fails** if referenced by a child table's FK |
| **Speed on Large Tables** | $O(N)$ (writes undo/redo per row) | $O(1)$ (drops & recreates InnoDB tablespace) | $O(1)$ |

### Foreign Key Drop Order

When dropping related tables, always drop **child tables (containing `FOREIGN KEY`) before parent tables**, or drop the FK constraint first:
```sql
-- ✅ Correct Order: Child first, then Parent
DROP TABLE IF EXISTS employees;
DROP TABLE IF EXISTS departments;
```

---

## 7. Production DDL Best Practices

1. **Specify `ALGORITHM=INSTANT` or `ALGORITHM=INPLACE, LOCK=NONE`** on large tables so unsafe migrations fail fast rather than stalling production writes.
2. **Always repeat full column attributes** (`NOT NULL`, `DEFAULT`, `COMMENT`) when using `MODIFY COLUMN` or `CHANGE COLUMN`.
3. **Never change `VARCHAR` across the 1-byte / 2-byte length prefix boundary blindly**: in `utf8mb4`, `VARCHAR(63)` uses at most $63 \times 4 = 252 \le 255$ bytes (1-byte length prefix), whereas `VARCHAR(64)` uses $64 \times 4 = 256 > 255$ bytes (2-byte length prefix) — crossing that boundary triggers `ALGORITHM=COPY`!
4. **Use `RENAME COLUMN` (MySQL 8.0+)** instead of `CHANGE COLUMN` when only renaming a column.
5. **Prefer `TRUNCATE TABLE` over `DELETE FROM tbl;`** when purging entire standalone staging tables, and check whether `AUTO_INCREMENT` reset and skipped `DELETE` triggers are desired.
6. **Keep schema migrations idempotent** using `IF NOT EXISTS` / `IF EXISTS` or dedicated migration tools (Flyway, Liquibase, Prisma Migrate, Alembic).

---

## 8. Common Interview Questions

1. **What is the difference between `DELETE`, `TRUNCATE`, and `DROP` in MySQL?**
   `DELETE` is DML (supports `WHERE`, rollbackable, fires triggers, preserves `AUTO_INCREMENT`, $O(N)$). `TRUNCATE` is DDL (removes all rows fast in $O(1)$, cannot rollback, skips triggers, resets `AUTO_INCREMENT` to 1, keeps structure). `DROP` is DDL (removes both data and table definition/indexes).
2. **Why can't you roll back an `ALTER TABLE` or `TRUNCATE TABLE` inside a transaction?**
   Because every DDL statement in MySQL triggers an implicit `COMMIT` before executing.
3. **What is the difference between `CREATE TABLE b LIKE a` and `CREATE TABLE b AS SELECT * FROM a`?**
   `LIKE` clones the exact column types, indexes, `PRIMARY KEY`, and `AUTO_INCREMENT` with zero rows. `CTAS` copies the rows and inferred column types, but strips indexes, primary keys, defaults, and foreign keys.
4. **What happens if you omit `NOT NULL` during `ALTER TABLE t MODIFY COLUMN col VARCHAR(100);`?**
   MySQL replaces the full column definition—if `col` was previously `NOT NULL` or had a `DEFAULT`, both are silently removed unless explicitly restated.
5. **How does `ALGORITHM=INSTANT` work in MySQL 8.0?**
   Introduced in MySQL 8.0.12, it updates only the InnoDB Data Dictionary metadata without rewriting or locking existing table rows, completing in milliseconds regardless of table size.

---

*Author: Sameer Mohammed | 30 Days of Database Mastery*
