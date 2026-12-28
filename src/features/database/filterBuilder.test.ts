import { describe, expect, it } from 'vitest';
import type { ColumnMeta } from '@/lib/types';
import { buildFilterWhereSql, countActiveFilterRules, createFilterRule } from './filterBuilder';

const COLS: ColumnMeta[] = [
  { name: 'id', dataType: 'bigint', isPrimaryKey: true, nullable: false, defaultValue: '', comment: '主键ID' },
  { name: 'name', dataType: 'varchar(255)', isPrimaryKey: false, nullable: true, defaultValue: '', comment: '台风名称' },
  { name: 'basin', dataType: 'varchar(255)', isPrimaryKey: false, nullable: true, defaultValue: '', comment: '流域' },
  { name: 'py_xs', dataType: 'double', isPrimaryKey: false, nullable: true, defaultValue: '', comment: '暴雨系数' },
];

describe('Navicat-style filter builder', () => {
  it('builds single eq / contains / null / between / in conditions cleanly', () => {
    const r1 = createFilterRule('name', 'contains', '利奇马');
    expect(buildFilterWhereSql([r1], COLS, 'mysql')).toBe("`name` LIKE '%利奇马%'");

    const r2 = createFilterRule('id', 'eq', '12');
    expect(buildFilterWhereSql([r2], COLS, 'mysql')).toBe('`id` = 12');

    const r3 = createFilterRule('basin', 'is_not_null');
    expect(buildFilterWhereSql([r3], COLS, 'postgres')).toBe('"basin" IS NOT NULL');

    const r4 = { ...createFilterRule('py_xs', 'between', '0.5'), value2: '1.2' };
    expect(buildFilterWhereSql([r4], COLS, 'mysql')).toBe('`py_xs` BETWEEN 0.5 AND 1.2');

    const r5 = createFilterRule('name', 'in', "a'b, c，d");
    expect(buildFilterWhereSql([r5], COLS, 'sqlserver')).toBe("[name] IN ('a''b', 'c', 'd')");
  });

  it('combines multiple rules with AND/OR and skips disabled or incomplete rules', () => {
    const r1 = createFilterRule('name', 'contains', '烟花');
    const r2 = { ...createFilterRule('basin', 'starts_with', '展茅'), logic: 'OR' as const };
    const r3 = { ...createFilterRule('id', 'gt', '100'), enabled: false };
    const r4 = createFilterRule('basin', 'eq', '   ');

    const sql = buildFilterWhereSql([r1, r2, r3, r4], COLS, 'mysql');
    expect(sql).toBe("`name` LIKE '%烟花%' OR `basin` LIKE '展茅%'");
    expect(countActiveFilterRules([r1, r2, r3, r4], COLS, 'mysql')).toBe(2);
  });
});
