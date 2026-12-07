/**
 * DAY 8: WORKING WITH TABLES (DDL) ENGINE SIMULATOR & VERIFICATION LAB
 * Executable Node.js Script (Zero External Dependencies)
 *
 * Demonstrates & Verifies:
 * 1. CREATE TABLE, CREATE TABLE ... LIKE vs CTAS (Index/Constraint Retention)
 * 2. ALTER TABLE Operations (ADD, MODIFY trap, RENAME COLUMN, DROP) + Online DDL Algorithm Classification
 * 3. DDL Implicit Commit Behavior inside Active Transactions
 * 4. Atomic Multi-Table RENAME TABLE Swap
 * 5. DELETE (DML) vs TRUNCATE (DDL) vs DROP (DDL) + Foreign Key Protection
 * 6. Automated Self-Test Assertions
 */

const assert = require('assert');

console.log("==========================================================");
console.log("DAY 8: WORKING WITH TABLES (DDL) SIMULATOR & TEST SUITE");
console.log("==========================================================\n");

class DDLTableEngine {
  constructor() {
    this.tables = new Map();
    this.inTransaction = false;
    this.txSnapshot = null;
  }

  // --- Transaction & Implicit Commit Simulation ---
  begin() {
    this.inTransaction = true;
    this.txSnapshot = this._cloneState();
    return 'START TRANSACTION;';
  }

  rollback() {
    if (!this.inTransaction) return 'ROLLBACK; (No active uncommitted changes)';
    this.tables = this.txSnapshot;
    this.inTransaction = false;
    this.txSnapshot = null;
    return 'ROLLBACK; (Uncommitted DML changes reverted)';
  }

  _implicitCommit(ddlCommand) {
    if (this.inTransaction) {
      this.inTransaction = false;
      this.txSnapshot = null;
      return `⚠️ Implicit COMMIT triggered before DDL: ${ddlCommand}`;
    }
    return null;
  }

  _cloneState() {
    const copy = new Map();
    for (const [name, tbl] of this.tables.entries()) {
      copy.set(name, {
        ...tbl,
        columns: tbl.columns.map(c => ({ ...c })),
        indexes: [...tbl.indexes],
        foreignKeys: tbl.foreignKeys.map(fk => ({ ...fk })),
        rows: tbl.rows.map(r => ({ ...r }))
      });
    }
    return copy;
  }

  // --- CREATE TABLE ---
  createTable(name, columns, { indexes = [], foreignKeys = [], comment = '' } = {}) {
    const commitNote = this._implicitCommit(`CREATE TABLE ${name}`);
    if (this.tables.has(name)) {
      throw new Error(`ERROR 1050 (42S01): Table '${name}' already exists`);
    }
    this.tables.set(name, {
      name,
      columns: columns.map(c => ({ ...c })),
      indexes: [...indexes],
      foreignKeys: foreignKeys.map(fk => ({ ...fk })),
      autoIncrement: 1,
      rows: [],
      comment
    });
    return { status: `Created table '${name}'`, commitNote };
  }

  // --- CREATE TABLE ... LIKE ---
  createTableLike(newName, sourceName) {
    const commitNote = this._implicitCommit(`CREATE TABLE ${newName} LIKE ${sourceName}`);
    const src = this._requireTable(sourceName);
    this.tables.set(newName, {
      name: newName,
      columns: src.columns.map(c => ({ ...c })),
      indexes: [...src.indexes],
      // MySQL LIKE preserves PK/indexes/defaults, but does NOT copy Foreign Keys
      foreignKeys: [],
      autoIncrement: 1,
      rows: [],
      comment: src.comment
    });
    return { status: `Cloned structure '${newName}' LIKE '${sourceName}' (0 rows, indexes preserved)`, commitNote };
  }

  // --- CREATE TABLE ... AS SELECT (CTAS) ---
  createTableAsSelect(newName, sourceName) {
    const commitNote = this._implicitCommit(`CREATE TABLE ${newName} AS SELECT`);
    const src = this._requireTable(sourceName);
    this.tables.set(newName, {
      name: newName,
      // CTAS copies data & basic types, but strips PK, AUTO_INCREMENT, DEFAULT, and INDEXES
      columns: src.columns.map(c => ({ name: c.name, type: c.type, nullable: c.nullable, defaultVal: null, autoInc: false })),
      indexes: [],
      foreignKeys: [],
      autoIncrement: 1,
      rows: src.rows.map(r => ({ ...r })),
      comment: ''
    });
    return { status: `Created CTAS snapshot '${newName}' (${src.rows.length} rows, 0 indexes)`, commitNote };
  }

  // --- DML INSERT & DELETE ---
  insertRow(tableName, row) {
    const tbl = this._requireTable(tableName);
    const record = { ...row };
    const pkCol = tbl.columns.find(c => c.autoInc);
    if (pkCol && record[pkCol.name] === undefined) {
      record[pkCol.name] = tbl.autoIncrement++;
    } else if (pkCol && record[pkCol.name] >= tbl.autoIncrement) {
      tbl.autoIncrement = record[pkCol.name] + 1;
    }
    tbl.rows.push(record);
    return record;
  }

  deleteAll(tableName) {
    const tbl = this._requireTable(tableName);
    const removed = tbl.rows.length;
    tbl.rows = [];
    // DML DELETE does NOT reset AUTO_INCREMENT
    return `DELETE FROM ${tableName}: ${removed} rows deleted (AUTO_INCREMENT remains ${tbl.autoIncrement})`;
  }

  // --- DDL TRUNCATE, ALTER, RENAME, DROP ---
  truncateTable(tableName) {
    this._implicitCommit(`TRUNCATE TABLE ${tableName}`);
    this._ensureNotReferencedByFK(tableName, 'TRUNCATE');
    const tbl = this._requireTable(tableName);
    tbl.rows = [];
    tbl.autoIncrement = 1;
    return `TRUNCATE TABLE ${tableName}: emptied in O(1) (AUTO_INCREMENT reset to 1)`;
  }

  alterAddColumn(tableName, columnDef, position = 'LAST') {
    this._implicitCommit(`ALTER TABLE ${tableName} ADD COLUMN`);
    const tbl = this._requireTable(tableName);
    if (position === 'LAST') {
      tbl.columns.push({ ...columnDef });
      return { algorithm: 'INSTANT', message: `Added '${columnDef.name}' at end via ALGORITHM=INSTANT` };
    }
    tbl.columns.unshift({ ...columnDef });
    return { algorithm: 'INSTANT / INPLACE', message: `Added '${columnDef.name}' at position ${position}` };
  }

  alterModifyColumn(tableName, colName, newDef) {
    this._implicitCommit(`ALTER TABLE ${tableName} MODIFY COLUMN`);
    const tbl = this._requireTable(tableName);
    const idx = tbl.columns.findIndex(c => c.name === colName);
    if (idx === -1) throw new Error(`Unknown column '${colName}'`);

    const prev = tbl.columns[idx];
    const typeChanged = prev.type !== newDef.type;
    const lostNotNull = prev.nullable === false && newDef.nullable !== false;
    tbl.columns[idx] = { name: colName, ...newDef };

    return {
      algorithm: typeChanged ? 'COPY' : 'INPLACE',
      warning: lostNotNull ? `⚠️ Trap triggered: NOT NULL on '${colName}' was dropped because MODIFY omitted it!` : null
    };
  }

  alterRenameColumn(tableName, oldCol, newCol) {
    this._implicitCommit(`ALTER TABLE ${tableName} RENAME COLUMN`);
    const tbl = this._requireTable(tableName);
    const col = tbl.columns.find(c => c.name === oldCol);
    if (!col) throw new Error(`Unknown column '${oldCol}'`);
    col.name = newCol;
    tbl.rows.forEach(r => {
      r[newCol] = r[oldCol];
      delete r[oldCol];
    });
    return { algorithm: 'INSTANT', message: `Renamed '${oldCol}' -> '${newCol}' (metadata-only)` };
  }

  renameSwap(pairs) {
    this._implicitCommit('RENAME TABLE');
    // Validate all sources exist before mutating (atomic swap)
    const staged = pairs.map(([oldName, newName]) => ({
      oldName,
      newName,
      tbl: this._requireTable(oldName)
    }));
    staged.forEach(({ oldName }) => this.tables.delete(oldName));
    staged.forEach(({ newName, tbl }) => {
      tbl.name = newName;
      this.tables.set(newName, tbl);
    });
    return `Atomic RENAME swap complete: ${pairs.map(([a, b]) => `${a} -> ${b}`).join(', ')}`;
  }

  dropTable(tableName) {
    this._implicitCommit(`DROP TABLE ${tableName}`);
    this._ensureNotReferencedByFK(tableName, 'DROP');
    this._requireTable(tableName);
    this.tables.delete(tableName);
    return `DROP TABLE ${tableName}: removed schema & data`;
  }

  _requireTable(name) {
    const tbl = this.tables.get(name);
    if (!tbl) throw new Error(`ERROR 1146 (42S02): Table '${name}' doesn't exist`);
    return tbl;
  }

  _ensureNotReferencedByFK(targetName, op) {
    for (const [childName, tbl] of this.tables.entries()) {
      if (childName !== targetName && tbl.foreignKeys.some(fk => fk.refTable === targetName)) {
        throw new Error(
          `ERROR 1701/3730: Cannot ${op} table '${targetName}'; referenced by foreign key in '${childName}'`
        );
      }
    }
  }
}

// -----------------------------------------------------------------
// EXECUTE SCENARIOS
// -----------------------------------------------------------------
const db = new DDLTableEngine();

console.log("--- 1. CREATE TABLE, LIKE vs CTAS Comparison ---");
db.createTable(
  'departments',
  [
    { name: 'dept_id', type: 'SMALLINT UNSIGNED', nullable: false, autoInc: true },
    { name: 'dept_code', type: 'VARCHAR(10)', nullable: false },
    { name: 'dept_name', type: 'VARCHAR(80)', nullable: false }
  ],
  { indexes: ['PRIMARY(dept_id)', 'UNIQUE(dept_code)'] }
);
db.insertRow('departments', { dept_code: 'ENG', dept_name: 'Engineering' });
db.insertRow('departments', { dept_code: 'DATA', dept_name: 'Data & Analytics' });

console.log(db.createTableLike('departments_like', 'departments').status);
console.log(db.createTableAsSelect('departments_ctas', 'departments').status);
console.log("Indexes in LIKE clone:", db.tables.get('departments_like').indexes);
console.log("Indexes in CTAS copy :", db.tables.get('departments_ctas').indexes);

console.log("\n--- 2. ALTER TABLE & Online DDL + MODIFY Trap ---");
console.log(db.alterAddColumn('departments', { name: 'location', type: 'VARCHAR(60)', nullable: true }).message);
console.log(db.alterRenameColumn('departments', 'location', 'hq_city').message);
const trapRes = db.alterModifyColumn('departments', 'dept_name', { type: 'VARCHAR(80)', nullable: true });
console.log(`MODIFY dept_name algorithm: ${trapRes.algorithm} | ${trapRes.warning}`);

console.log("\n--- 3. Implicit Commit Inside Transaction ---");
console.log(db.begin());
db.insertRow('departments', { dept_code: 'SEC', dept_name: 'Security', hq_city: 'Hyderabad' });
const ddlInTx = db.createTable('temp_audit', [{ name: 'id', type: 'INT', nullable: false }]);
console.log(ddlInTx.commitNote);
console.log(db.rollback());
console.log("Rows in departments after ROLLBACK (SEC persisted due to implicit commit!):", db.tables.get('departments').rows.length);

console.log("\n--- 4. Atomic RENAME TABLE Swap ---");
db.createTable('catalog_live', [{ name: 'id', type: 'INT', nullable: false, autoInc: true }]);
db.insertRow('catalog_live', { version: 'v1' });
db.createTable('catalog_staging', [{ name: 'id', type: 'INT', nullable: false, autoInc: true }]);
db.insertRow('catalog_staging', { version: 'v2' });
console.log(db.renameSwap([['catalog_live', 'catalog_old'], ['catalog_staging', 'catalog_live']]));
console.log("Active catalog_live payload:", db.tables.get('catalog_live').rows);

console.log("\n--- 5. DELETE vs TRUNCATE & FK Drop Order ---");
console.log(db.deleteAll('catalog_live'));
const rowAfterDel = db.insertRow('catalog_live', { version: 'v2-after-delete' });
console.log("ID after DELETE  :", rowAfterDel.id);
console.log(db.truncateTable('catalog_live'));
const rowAfterTrunc = db.insertRow('catalog_live', { version: 'v2-after-truncate' });
console.log("ID after TRUNCATE:", rowAfterTrunc.id);

db.createTable(
  'employees',
  [
    { name: 'emp_id', type: 'INT UNSIGNED', nullable: false, autoInc: true },
    { name: 'dept_id', type: 'SMALLINT UNSIGNED', nullable: false }
  ],
  { indexes: ['PRIMARY(emp_id)'], foreignKeys: [{ name: 'fk_emp_dept', refTable: 'departments' }] }
);

try {
  db.dropTable('departments');
} catch (err) {
  console.log("Blocked invalid DROP parent:", err.message);
}
console.log(db.dropTable('employees'));
console.log(db.dropTable('departments'));

// -----------------------------------------------------------------
// 6. AUTOMATED SELF-TEST ASSERTIONS
// -----------------------------------------------------------------
assert.strictEqual(db.tables.get('departments_like').indexes.length, 2);
assert.strictEqual(db.tables.get('departments_like').rows.length, 0);
assert.strictEqual(db.tables.get('departments_ctas').indexes.length, 0);
assert.strictEqual(db.tables.get('departments_ctas').rows.length, 2);
assert.ok(trapRes.warning.includes('NOT NULL'));
assert.strictEqual(rowAfterDel.id, 2);
assert.strictEqual(rowAfterTrunc.id, 1);
assert.strictEqual(db.tables.has('departments'), false);

console.log("\n==========================================================");
console.log("✅ All Day 8 MySQL DDL Verification Tests Passed!");
console.log("==========================================================");
