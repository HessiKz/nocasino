import { DatabaseSync } from 'node:sqlite';

// --- Schema DSL ('sdk/db') ---------------------------------------------------

class SqlExpr {
  constructor(strings, values) {
    this.strings = strings;
    this.values = values;
  }
}

export function sql(strings, ...values) {
  return new SqlExpr(strings, values);
}

class ColumnDef {
  constructor(colName, sqlType, opts = {}) {
    this.colName = colName;
    this.sqlType = sqlType;
    this.mode = opts.mode || null;
    this._primaryKey = false;
    this._autoIncrement = false;
    this._notNull = false;
    this._unique = false;
    this._hasDefault = false;
    this._defaultValue = undefined;
    this._tableName = null;
    this._propName = null;
  }

  primaryKey(opts = {}) {
    this._primaryKey = true;
    this._autoIncrement = Boolean(opts && opts.autoIncrement);
    return this;
  }

  notNull() {
    this._notNull = true;
    return this;
  }

  unique() {
    this._unique = true;
    return this;
  }

  default(val) {
    this._hasDefault = true;
    this._defaultValue = val;
    return this;
  }

  references() {
    throw new Error('.references() is not supported on Telegram Serverless SQLite');
  }

  deprecated() {
    return this;
  }
}

export function integer(name, opts) {
  return new ColumnDef(name, 'INTEGER', opts);
}

export function text(name, opts) {
  return new ColumnDef(name, 'TEXT', opts);
}

export function real(name, opts) {
  return new ColumnDef(name, 'REAL', opts);
}

export function numeric(name, opts) {
  return new ColumnDef(name, 'NUMERIC', opts);
}

export function blob(name, opts) {
  return new ColumnDef(name, 'BLOB', opts);
}

export function boolean(name) {
  return new ColumnDef(name, 'INTEGER', { mode: 'boolean' });
}

export function json(name) {
  return new ColumnDef(name, 'TEXT', { mode: 'json' });
}

export function foreignKey() {
  throw new Error('foreignKey() is not supported on Telegram Serverless SQLite');
}

export function index(name) {
  return {
    on(...cols) {
      return { kind: 'index', unique: false, name, cols };
    },
  };
}

export function uniqueIndex(name) {
  return {
    on(...cols) {
      return { kind: 'index', unique: true, name, cols };
    },
  };
}

export function unique(name) {
  return {
    on(...cols) {
      return { kind: 'unique', name, cols };
    },
  };
}

export function primaryKey({ columns }) {
  return { kind: 'primaryKey', columns };
}

export function check(name, expr) {
  return { kind: 'check', name, expr };
}

const TABLES = [];

export function table(tableName, columns, extrasFn) {
  const colsByProp = {};
  const colsBySql = {};
  for (const [prop, col] of Object.entries(columns)) {
    col._tableName = tableName;
    col._propName = prop;
    colsByProp[prop] = col;
    colsBySql[col.colName] = col;
  }
  const extrasRaw = extrasFn ? extrasFn(colsByProp) : {};
  const extras = Array.isArray(extrasRaw) ? extrasRaw : Object.values(extrasRaw || {});
  const meta = {
    tableName,
    columns: colsByProp,
    colsBySql,
    extras,
  };
  const tbl = {
    ...colsByProp,
    _: meta,
  };
  TABLES.push(tbl);
  return tbl;
}

// --- Query Expressions & Operators -------------------------------------------

class Cond {
  constructor(type, payload) {
    this.type = type;
    this.payload = payload;
  }
}

export const eq = (col, val) => new Cond('cmp', { op: '=', col, val });
export const ne = (col, val) => new Cond('cmp', { op: '!=', col, val });
export const gt = (col, val) => new Cond('cmp', { op: '>', col, val });
export const gte = (col, val) => new Cond('cmp', { op: '>=', col, val });
export const lt = (col, val) => new Cond('cmp', { op: '<', col, val });
export const lte = (col, val) => new Cond('cmp', { op: '<=', col, val });
export const like = (col, val) => new Cond('cmp', { op: 'LIKE', col, val });
export const notLike = (col, val) => new Cond('cmp', { op: 'NOT LIKE', col, val });
export const isNull = (col) => new Cond('unary', { op: 'IS NULL', col });
export const isNotNull = (col) => new Cond('unary', { op: 'IS NOT NULL', col });
export const and = (...items) => new Cond('logic', { op: 'AND', items: items.filter(Boolean) });
export const or = (...items) => new Cond('logic', { op: 'OR', items: items.filter(Boolean) });
export const not = (item) => new Cond('not', { item });
export const inArray = (col, arr) => new Cond('in', { op: 'IN', col, arr });
export const notInArray = (col, arr) => new Cond('in', { op: 'NOT IN', col, arr });
export const between = (col, min, max) => new Cond('between', { op: 'BETWEEN', col, min, max });
export const notBetween = (col, min, max) => new Cond('between', { op: 'NOT BETWEEN', col, min, max });

export const asc = (col) => ({ kind: 'order', dir: 'ASC', col });
export const desc = (col) => ({ kind: 'order', dir: 'DESC', col });

export const count = (col) => ({ kind: 'agg', fn: 'COUNT', col: col || '*' });
export const sum = (col) => ({ kind: 'agg', fn: 'SUM', col });
export const avg = (col) => ({ kind: 'agg', fn: 'AVG', col });
export const min = (col) => ({ kind: 'agg', fn: 'MIN', col });
export const max = (col) => ({ kind: 'agg', fn: 'MAX', col });

// --- SQLite Engine & Mock State ----------------------------------------------

let sqlite = null;
let initializedTables = new Set();
let nowMsOverride = null;

export const apiCalls = [];
const apiMocks = new Map();

export class BotApiError extends Error {
  constructor(payload = {}, method = 'unknown') {
    const code = payload.error_code ?? payload.code ?? 400;
    const description = payload.description ?? 'Bot API Error';
    super(`BotApiError ${code} (${method}): ${description}`);
    this.name = 'BotApiError';
    this.code = code;
    this.description = description;
    this.method = method;
    this.parameters = payload.parameters || {};
  }
}

export function setApiMock(method, fn) {
  if (fn == null) apiMocks.delete(method);
  else apiMocks.set(method, fn);
}

export function setNowMs(ms) {
  nowMsOverride = ms;
}

export function getNowMs() {
  return nowMsOverride == null ? Date.now() : nowMsOverride;
}

export function resetTestEnv() {
  if (sqlite) {
    try {
      sqlite.close();
    } catch {
      // ignore
    }
  }
  sqlite = new DatabaseSync(':memory:');
  initializedTables = new Set();
  apiCalls.length = 0;
  apiMocks.clear();
  nowMsOverride = null;
  ensureAllTables();
}

function getSqlite() {
  if (!sqlite) {
    sqlite = new DatabaseSync(':memory:');
  }
  ensureAllTables();
  return sqlite;
}

function renderSqlExprInline(expr) {
  if (!(expr instanceof SqlExpr)) return String(expr);
  let out = '';
  for (let i = 0; i < expr.strings.length; i++) {
    out += expr.strings[i];
    if (i < expr.values.length) {
      const v = expr.values[i];
      if (v instanceof ColumnDef) out += `"${v.colName}"`;
      else if (typeof v === 'string') out += `'${v.replace(/'/g, "''")}'`;
      else out += String(v);
    }
  }
  return out;
}

function formatDefaultLiteral(val) {
  if (val instanceof SqlExpr) return renderSqlExprInline(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return `'${val.replace(/'/g, "''")}'`;
  if (val === null) return 'NULL';
  return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
}

function ensureTable(tbl) {
  if (!sqlite) sqlite = new DatabaseSync(':memory:');
  const meta = tbl?._;
  if (!meta || initializedTables.has(meta.tableName)) return;
  initializedTables.add(meta.tableName);

  const defs = [];
  for (const col of Object.values(meta.columns)) {
    let d = `"${col.colName}" ${col.sqlType}`;
    if (col._primaryKey) {
      d += ' PRIMARY KEY';
      if (col._autoIncrement) d += ' AUTOINCREMENT';
    }
    if (col._notNull) d += ' NOT NULL';
    if (col._unique) d += ' UNIQUE';
    if (col._hasDefault) d += ` DEFAULT ${formatDefaultLiteral(col._defaultValue)}`;
    defs.push(d);
  }

  const indexes = [];
  for (const ex of meta.extras) {
    if (!ex) continue;
    if (ex.kind === 'primaryKey') {
      const cols = ex.columns.map((c) => `"${c.colName}"`).join(', ');
      defs.push(`PRIMARY KEY (${cols})`);
    } else if (ex.kind === 'check') {
      const exprSql = renderSqlExprInline(ex.expr);
      defs.push(`CONSTRAINT "${ex.name}" CHECK (${exprSql})`);
    } else if (ex.kind === 'unique') {
      const cols = ex.cols.map((c) => `"${c.colName}"`).join(', ');
      defs.push(`CONSTRAINT "${ex.name}" UNIQUE (${cols})`);
    } else if (ex.kind === 'index') {
      const cols = ex.cols.map((c) => `"${c.colName}"`).join(', ');
      const uq = ex.unique ? 'UNIQUE ' : '';
      indexes.push(`CREATE ${uq}INDEX IF NOT EXISTS "${ex.name}" ON "${meta.tableName}" (${cols});`);
    }
  }

  sqlite.exec(`CREATE TABLE IF NOT EXISTS "${meta.tableName}" (${defs.join(', ')});`);
  for (const idxSql of indexes) {
    sqlite.exec(idxSql);
  }
}

function ensureAllTables() {
  for (const tbl of TABLES) ensureTable(tbl);
}

// --- Value Conversion & SQL Compilation --------------------------------------

function toSqlValue(val, col) {
  if (val === undefined) return null;
  if (val === null) return null;
  if (col?.mode === 'boolean') return val ? 1 : 0;
  if (col?.mode === 'json') return typeof val === 'string' ? val : JSON.stringify(val);
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

function fromSqlValue(val, col) {
  if (val === null || val === undefined) return null;
  if (col?.mode === 'boolean') return Boolean(val);
  if (col?.mode === 'json') {
    if (typeof val === 'string') {
      try {
        return JSON.parse(val);
      } catch {
        return val;
      }
    }
    return val;
  }
  return val;
}

function mapRowFromTable(rawRow, tbl, projection = null) {
  if (!rawRow) return null;
  const meta = tbl._;
  if (!projection) {
    const out = {};
    for (const [prop, col] of Object.entries(meta.columns)) {
      if (Object.prototype.hasOwnProperty.call(rawRow, col.colName)) {
        out[prop] = fromSqlValue(rawRow[col.colName], col);
      }
    }
    return out;
  }
  const out = {};
  for (const [alias, target] of Object.entries(projection)) {
    if (target instanceof ColumnDef) {
      out[alias] = fromSqlValue(rawRow[alias] !== undefined ? rawRow[alias] : rawRow[target.colName], target);
    } else {
      out[alias] = rawRow[alias];
    }
  }
  return out;
}

function compileColRef(col) {
  if (col instanceof ColumnDef) return `"${col.colName}"`;
  if (typeof col === 'string') return col;
  throw new Error('Invalid column reference in query');
}

function compileSqlExpr(expr, params) {
  let out = '';
  for (let i = 0; i < expr.strings.length; i++) {
    out += expr.strings[i];
    if (i < expr.values.length) {
      const v = expr.values[i];
      if (v instanceof ColumnDef) {
        out += `"${v.colName}"`;
      } else if (v instanceof SqlExpr) {
        out += compileSqlExpr(v, params);
      } else {
        params.push(toSqlValue(v));
        out += '?';
      }
    }
  }
  return out;
}

function compileCond(cond, params) {
  if (!cond) return '1=1';
  if (cond instanceof SqlExpr) return `(${compileSqlExpr(cond, params)})`;
  if (cond.type === 'cmp') {
    const { op, col, val } = cond.payload;
    if (val instanceof ColumnDef) {
      return `${compileColRef(col)} ${op} ${compileColRef(val)}`;
    }
    if (val instanceof SqlExpr) {
      return `${compileColRef(col)} ${op} (${compileSqlExpr(val, params)})`;
    }
    params.push(toSqlValue(val, col));
    return `${compileColRef(col)} ${op} ?`;
  }
  if (cond.type === 'unary') {
    return `${compileColRef(cond.payload.col)} ${cond.payload.op}`;
  }
  if (cond.type === 'not') {
    return `NOT (${compileCond(cond.payload.item, params)})`;
  }
  if (cond.type === 'logic') {
    const { op, items } = cond.payload;
    if (!items.length) return op === 'AND' ? '1=1' : '1=0';
    return `(${items.map((it) => compileCond(it, params)).join(` ${op} `)})`;
  }
  if (cond.type === 'in') {
    const { op, col, arr } = cond.payload;
    if (!arr || arr.length === 0) return op === 'IN' ? '1=0' : '1=1';
    const marks = arr.map((v) => {
      params.push(toSqlValue(v, col));
      return '?';
    });
    return `${compileColRef(col)} ${op} (${marks.join(', ')})`;
  }
  if (cond.type === 'between') {
    const { op, col, min: mn, max: mx } = cond.payload;
    params.push(toSqlValue(mn, col), toSqlValue(mx, col));
    return `${compileColRef(col)} ${op} ? AND ?`;
  }
  throw new Error(`Unsupported condition type: ${cond.type}`);
}

// --- Query Builders ----------------------------------------------------------

class SelectBuilder {
  constructor(projection) {
    this._projection = projection || null;
    this._table = null;
    this._where = null;
    this._orderBy = [];
    this._limit = null;
    this._offset = null;
    this._groupBy = [];
    this._having = null;
  }

  from(tbl) {
    this._table = tbl;
    return this;
  }

  where(cond) {
    this._where = cond;
    return this;
  }

  orderBy(...items) {
    for (const it of items) {
      if (!it) continue;
      if (it.kind === 'order') this._orderBy.push(it);
      else this._orderBy.push({ kind: 'order', dir: 'ASC', col: it });
    }
    return this;
  }

  limit(n) {
    this._limit = n;
    return this;
  }

  offset(n) {
    this._offset = n;
    return this;
  }

  groupBy(...cols) {
    this._groupBy.push(...cols);
    return this;
  }

  having(cond) {
    this._having = cond;
    return this;
  }

  _buildSql() {
    ensureTable(this._table);
    const params = [];
    let selectList = '*';
    if (this._projection) {
      const parts = [];
      for (const [alias, target] of Object.entries(this._projection)) {
        if (target instanceof ColumnDef) {
          parts.push(`"${target.colName}" AS "${alias}"`);
        } else if (target?.kind === 'agg') {
          const arg = target.col === '*' ? '*' : compileColRef(target.col);
          parts.push(`${target.fn}(${arg}) AS "${alias}"`);
        } else if (target instanceof SqlExpr) {
          parts.push(`(${compileSqlExpr(target, params)}) AS "${alias}"`);
        } else {
          throw new Error(`Unsupported projection for ${alias}`);
        }
      }
      selectList = parts.join(', ');
    }

    let query = `SELECT ${selectList} FROM "${this._table._.tableName}"`;
    if (this._where) query += ` WHERE ${compileCond(this._where, params)}`;
    if (this._groupBy.length) {
      query += ` GROUP BY ${this._groupBy.map(compileColRef).join(', ')}`;
    }
    if (this._having) query += ` HAVING ${compileCond(this._having, params)}`;
    if (this._orderBy.length) {
      query += ` ORDER BY ${this._orderBy.map((o) => `${compileColRef(o.col)} ${o.dir}`).join(', ')}`;
    }
    if (this._limit !== null) {
      query += ' LIMIT ?';
      params.push(this._limit);
    }
    if (this._offset !== null) {
      query += ' OFFSET ?';
      params.push(this._offset);
    }
    return { query, params };
  }

  async all() {
    const conn = getSqlite();
    const { query, params } = this._buildSql();
    const rows = conn.prepare(query).all(...params);
    return rows.map((r) => mapRowFromTable(r, this._table, this._projection));
  }

  async get() {
    const conn = getSqlite();
    const { query, params } = this._buildSql();
    const row = conn.prepare(query).get(...params);
    return row ? mapRowFromTable(row, this._table, this._projection) : null;
  }

  async values() {
    const conn = getSqlite();
    const { query, params } = this._buildSql();
    const rows = conn.prepare(query).all(...params);
    return rows.map((r) => Object.values(r));
  }

  then(resolve, reject) {
    return this.all().then(resolve, reject);
  }
}

class InsertBuilder {
  constructor(tbl) {
    this._table = tbl;
    this._rows = [];
    this._conflict = null;
    this._returning = false;
  }

  values(vals) {
    this._rows = Array.isArray(vals) ? vals : [vals];
    return this;
  }

  onConflictDoNothing(opts) {
    this._conflict = { mode: 'nothing', target: opts?.target };
    return this;
  }

  onConflictDoUpdate({ target, set }) {
    this._conflict = { mode: 'update', target, set };
    return this;
  }

  returning() {
    this._returning = true;
    return this;
  }

  _execute() {
    ensureTable(this._table);
    const conn = getSqlite();
    const meta = this._table._.columns;
    if (!this._rows.length) {
      return this._returning ? [] : { rowsAffected: 0, lastInsertRowid: 0, rows: [] };
    }

    const keysSet = new Set();
    for (const r of this._rows) {
      for (const k of Object.keys(r)) {
        if (r[k] !== undefined && meta[k]) keysSet.add(k);
      }
    }
    const keys = [...keysSet];
    const colNames = keys.map((k) => `"${meta[k].colName}"`).join(', ');
    const params = [];
    const valueTuples = this._rows.map((r) => {
      const marks = keys.map((k) => {
        params.push(toSqlValue(r[k], meta[k]));
        return '?';
      });
      return `(${marks.join(', ')})`;
    });

    let query = `INSERT INTO "${this._table._.tableName}" (${colNames}) VALUES ${valueTuples.join(', ')}`;

    if (this._conflict?.mode === 'nothing') {
      if (this._conflict.target) {
        const targets = (Array.isArray(this._conflict.target) ? this._conflict.target : [this._conflict.target])
          .map((c) => `"${c.colName}"`)
          .join(', ');
        query += ` ON CONFLICT (${targets}) DO NOTHING`;
      } else {
        query += ' ON CONFLICT DO NOTHING';
      }
    } else if (this._conflict?.mode === 'update') {
      const targets = (Array.isArray(this._conflict.target) ? this._conflict.target : [this._conflict.target])
        .map((c) => `"${c.colName}"`)
        .join(', ');
      const sets = [];
      for (const [k, v] of Object.entries(this._conflict.set)) {
        const col = meta[k];
        if (!col) continue;
        if (v instanceof SqlExpr) {
          sets.push(`"${col.colName}" = ${compileSqlExpr(v, params)}`);
        } else {
          params.push(toSqlValue(v, col));
          sets.push(`"${col.colName}" = ?`);
        }
      }
      query += ` ON CONFLICT (${targets}) DO UPDATE SET ${sets.join(', ')}`;
    }

    if (this._returning) {
      query += ' RETURNING *';
      const rows = conn.prepare(query).all(...params);
      return rows.map((r) => mapRowFromTable(r, this._table));
    }

    const res = conn.prepare(query).run(...params);
    return {
      rowsAffected: Number(res.changes ?? 0),
      lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      rows: [],
    };
  }

  async run() {
    return this._execute();
  }

  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
}

class UpdateBuilder {
  constructor(tbl) {
    this._table = tbl;
    this._set = {};
    this._where = null;
    this._returning = false;
  }

  set(obj) {
    this._set = obj || {};
    return this;
  }

  where(cond) {
    this._where = cond;
    return this;
  }

  returning() {
    this._returning = true;
    return this;
  }

  _execute() {
    ensureTable(this._table);
    const conn = getSqlite();
    const meta = this._table._.columns;
    const params = [];
    const sets = [];
    for (const [k, v] of Object.entries(this._set)) {
      if (v === undefined) continue;
      const col = meta[k];
      if (!col) continue;
      if (v instanceof SqlExpr) {
        sets.push(`"${col.colName}" = ${compileSqlExpr(v, params)}`);
      } else {
        params.push(toSqlValue(v, col));
        sets.push(`"${col.colName}" = ?`);
      }
    }
    let query = `UPDATE "${this._table._.tableName}" SET ${sets.join(', ')}`;
    if (this._where) query += ` WHERE ${compileCond(this._where, params)}`;

    if (this._returning) {
      query += ' RETURNING *';
      const rows = conn.prepare(query).all(...params);
      return rows.map((r) => mapRowFromTable(r, this._table));
    }

    const res = conn.prepare(query).run(...params);
    return {
      rowsAffected: Number(res.changes ?? 0),
      lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      rows: [],
    };
  }

  async run() {
    return this._execute();
  }

  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
}

class DeleteBuilder {
  constructor(tbl) {
    this._table = tbl;
    this._where = null;
    this._returning = false;
  }

  where(cond) {
    this._where = cond;
    return this;
  }

  returning() {
    this._returning = true;
    return this;
  }

  _execute() {
    ensureTable(this._table);
    const conn = getSqlite();
    const params = [];
    let query = `DELETE FROM "${this._table._.tableName}"`;
    if (this._where) query += ` WHERE ${compileCond(this._where, params)}`;

    if (this._returning) {
      query += ' RETURNING *';
      const rows = conn.prepare(query).all(...params);
      return rows.map((r) => mapRowFromTable(r, this._table));
    }

    const res = conn.prepare(query).run(...params);
    return {
      rowsAffected: Number(res.changes ?? 0),
      lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      rows: [],
    };
  }

  async run() {
    return this._execute();
  }

  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
}

function prepareRawSql(queryOrSql, namedParams) {
  if (queryOrSql instanceof SqlExpr) {
    const params = [];
    const textSql = compileSqlExpr(queryOrSql, params);
    return { textSql, params, named: false };
  }
  return { textSql: queryOrSql, params: namedParams || {}, named: true };
}

export const db = {
  select(projection) {
    return new SelectBuilder(projection);
  },
  insert(tbl) {
    return new InsertBuilder(tbl);
  },
  update(tbl) {
    return new UpdateBuilder(tbl);
  },
  delete(tbl) {
    return new DeleteBuilder(tbl);
  },
  async $count(tbl, whereCond) {
    ensureTable(tbl);
    const conn = getSqlite();
    const params = [];
    let query = `SELECT COUNT(*) AS c FROM "${tbl._.tableName}"`;
    if (whereCond) query += ` WHERE ${compileCond(whereCond, params)}`;
    const row = conn.prepare(query).get(...params);
    return Number(row?.c ?? 0);
  },
  async run(queryOrSql, namedParams) {
    const conn = getSqlite();
    const { textSql, params, named } = prepareRawSql(queryOrSql, namedParams);
    const res = named ? conn.prepare(textSql).run(params) : conn.prepare(textSql).run(...params);
    return {
      rowsAffected: Number(res.changes ?? 0),
      lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      rows: [],
    };
  },
  async all(queryOrSql, namedParams) {
    const conn = getSqlite();
    const { textSql, params, named } = prepareRawSql(queryOrSql, namedParams);
    return named ? conn.prepare(textSql).all(params) : conn.prepare(textSql).all(...params);
  },
  async get(queryOrSql, namedParams) {
    const conn = getSqlite();
    const { textSql, params, named } = prepareRawSql(queryOrSql, namedParams);
    const row = named ? conn.prepare(textSql).get(params) : conn.prepare(textSql).get(...params);
    return row ?? null;
  },
  async values(queryOrSql, namedParams) {
    const rows = await this.all(queryOrSql, namedParams);
    return rows.map((r) => Object.values(r));
  },
};

// --- Bot API Proxy ('sdk') ---------------------------------------------------

export const api = new Proxy(
  {},
  {
    get(_target, prop) {
      const method = String(prop);
      return async (params = {}) => {
        apiCalls.push({ method, params: structuredClone(params) });
        const handler = apiMocks.get(method);
        if (handler) {
          return handler(params);
        }
        return { ok: true, message_id: apiCalls.length };
      };
    },
  },
);

export const fetch = globalThis.fetch;
