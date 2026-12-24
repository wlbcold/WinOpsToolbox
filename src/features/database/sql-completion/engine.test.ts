import { describe, expect, it } from 'vitest';
import type { TableMeta } from '@/lib/types';
import {
  analyzeSqlContext,
  extractCurrentStatement,
  getSqlSuggestions,
} from './engine';

const SAMPLE_TABLES: TableMeta[] = [
  {
    schemaName: 'main',
    name: 'users',
    objectType: 'table',
    comment: '用户表',
    rowEstimate: 1200,
    ddl: '',
    columns: [
      { name: 'id', dataType: 'INTEGER', isPrimaryKey: true, nullable: false, defaultValue: '', comment: '主键' },
      { name: 'username', dataType: 'TEXT', isPrimaryKey: false, nullable: false, defaultValue: '', comment: '用户名' },
      { name: 'email', dataType: 'TEXT', isPrimaryKey: false, nullable: true, defaultValue: '', comment: '邮箱' },
      { name: 'department', dataType: 'TEXT', isPrimaryKey: false, nullable: true, defaultValue: '', comment: '部门' },
    ],
  },
  {
    schemaName: 'main',
    name: 'orders',
    objectType: 'table',
    comment: '订单表',
    rowEstimate: 5400,
    ddl: '',
    columns: [
      { name: 'order_id', dataType: 'INTEGER', isPrimaryKey: true, nullable: false, defaultValue: '', comment: '订单ID' },
      { name: 'user_id', dataType: 'INTEGER', isPrimaryKey: false, nullable: false, defaultValue: '', comment: '用户ID' },
      { name: 'amount', dataType: 'REAL', isPrimaryKey: false, nullable: false, defaultValue: '0', comment: '金额' },
      { name: 'status', dataType: 'TEXT', isPrimaryKey: false, nullable: false, defaultValue: '', comment: '状态' },
    ],
  },
];

describe('SQL completion engine', () => {
  it('ranks FROM as the very first suggestion when typing "fr" after SELECT *', () => {
    const sql = 'SELECT * fr';
    const { options } = getSqlSuggestions({
      sql,
      cursor: sql.length,
      dialect: 'sqlite',
      tables: SAMPLE_TABLES,
      caseMode: 'upper',
    });
    expect(options.length).toBeGreaterThan(0);
    expect(options[0].label).toBe('FROM');
    expect(options[0].apply).toBe('FROM ');
  });

  it('respects lowercase caseMode for "fr" -> "from "', () => {
    const sql = 'select * fr';
    const { options } = getSqlSuggestions({
      sql,
      cursor: sql.length,
      dialect: 'mysql',
      tables: SAMPLE_TABLES,
      caseMode: 'lower',
    });
    expect(options[0].label).toBe('from');
    expect(options[0].apply).toBe('from ');
  });

  it('suggests tables prominently after FROM', () => {
    const sql = 'SELECT * FROM u';
    const { options } = getSqlSuggestions({
      sql,
      cursor: sql.length,
      dialect: 'sqlite',
      tables: SAMPLE_TABLES,
    });
    expect(options[0].kind).toBe('table');
    expect(options[0].label).toBe('users');
  });

  it('suggests columns of referenced table in WHERE clause', () => {
    const sql = 'SELECT * FROM orders WHERE st';
    const { options } = getSqlSuggestions({
      sql,
      cursor: sql.length,
      dialect: 'postgres',
      tables: SAMPLE_TABLES,
    });
    expect(options[0].kind).toBe('column');
    expect(options[0].label).toBe('status');
  });

  it('resolves table alias dot completion "u." accurately', () => {
    const sql = 'SELECT u. FROM users u WHERE u.id = 1';
    const cursor = sql.indexOf('u.') + 2;
    const { options } = getSqlSuggestions({
      sql,
      cursor,
      dialect: 'mysql',
      tables: SAMPLE_TABLES,
    });
    const labels = options.map((o) => o.label);
    expect(labels).toContain('username');
    expect(labels).toContain('email');
    expect(labels).not.toContain('amount');
  });

  it('matches abbreviations like gb -> GROUP BY and ob -> ORDER BY', () => {
    const r1 = getSqlSuggestions({
      sql: 'SELECT * FROM orders gb',
      cursor: 23,
      dialect: 'sqlite',
      tables: SAMPLE_TABLES,
    });
    expect(r1.options.some((o) => o.label === 'GROUP BY')).toBe(true);

    const r2 = getSqlSuggestions({
      sql: 'SELECT * FROM orders ob',
      cursor: 23,
      dialect: 'sqlite',
      tables: SAMPLE_TABLES,
    });
    expect(r2.options.some((o) => o.label === 'ORDER BY')).toBe(true);
  });

  it('slices current statement properly ignoring semicolons inside quotes', () => {
    const full = "SELECT 'a;b' FROM users; SELECT * FROM orders WHERE am";
    const cur = extractCurrentStatement(full, full.length);
    expect(cur.statement.trim()).toBe('SELECT * FROM orders WHERE am');
    const ctx = analyzeSqlContext(full, full.length);
    expect(ctx.clause).toBe('WHERE');
    expect(ctx.tableRefs[0].tableName).toBe('orders');
  });
});
