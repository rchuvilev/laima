import { describe, expect, test } from 'bun:test';
import {
  validateProject, validateReferences, assertValidProject, isValidId,
  validateParameters, applyParameterDefaults,
} from '../../src/contracts/validate.ts';
import { LaimaError } from '../../src/contracts/errors.ts';
import type { Project, JsonSchema } from '../../src/contracts/types.ts';
import { makeStep } from '../../src/core/project/step-factory.ts';

const base = (steps: Project['steps'] = []): Project => ({
  schemaVersion: 1, id: 'demo', revision: 0, name: 'Demo', steps,
});

describe('isValidId', () => {
  test('accepts lowercase machine ids', () => {
    expect(isValidId('transcribe')).toBe(true);
    expect(isValidId('step-1.v2_a')).toBe(true);
  });
  test('rejects display names and uppercase', () => {
    expect(isValidId('My Step')).toBe(false);
    expect(isValidId('Transcribe')).toBe(false);
    expect(isValidId('')).toBe(false);
    expect(isValidId('-leading')).toBe(false);
  });
});

describe('validateProject', () => {
  test('a minimal project is valid', () => {
    expect(validateProject(base())).toEqual([]);
  });

  test('a future schemaVersion is rejected explicitly, not downgraded', () => {
    const issues = validateProject({ ...base(), schemaVersion: 99 });
    expect(issues.some((i) => i.message.includes('unsupported future schemaVersion'))).toBe(true);
  });

  test('a future schemaVersion maps to its own error code', () => {
    try {
      assertValidProject({ ...base(), schemaVersion: 99 });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as LaimaError).code).toBe('E_UNSUPPORTED_SCHEMA_VERSION');
    }
  });

  test('duplicate step ids are caught', () => {
    const step = makeStep({ id: 'a', taskId: 'chunk', inputPath: 'in' });
    const issues = validateProject(base([step, { ...step }]));
    expect(issues.some((i) => i.message.includes('duplicate step id'))).toBe(true);
  });

  test('a negative revision is rejected', () => {
    expect(validateProject({ ...base(), revision: -1 }).length).toBeGreaterThan(0);
  });

  test('non-object input does not throw', () => {
    expect(validateProject(null).length).toBeGreaterThan(0);
    expect(validateProject('a string').length).toBeGreaterThan(0);
  });
});

describe('validateReferences', () => {
  const dirStep = (id: string) => makeStep({ id, taskId: 'chunk', inputPath: 'in' });
  const refStep = (id: string, from: string) => makeStep({ id, taskId: 'index', fromStep: from });

  test('a backward reference is allowed', () => {
    expect(validateReferences(base([dirStep('a'), refStep('b', 'a')]))).toEqual([]);
  });

  test('a forward reference is rejected (no DAG, linear only)', () => {
    const issues = validateReferences(base([refStep('a', 'b'), dirStep('b')]));
    expect(issues.some((i) => i.message.includes('forward dependency'))).toBe(true);
  });

  test('a self reference is rejected as a cycle', () => {
    const issues = validateReferences(base([refStep('a', 'a')]));
    expect(issues.some((i) => i.message.includes('cycle'))).toBe(true);
  });

  test('an unknown reference is rejected', () => {
    const issues = validateReferences(base([refStep('a', 'nope')]));
    expect(issues.some((i) => i.message.includes('unknown step'))).toBe(true);
  });
});

describe('validateParameters', () => {
  const schema: JsonSchema = {
    type: 'object',
    properties: {
      size: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
      name: { type: 'string', minLength: 2 },
      mode: { type: 'enum', enum: ['a', 'b'] },
      ratio: { type: 'number', minimum: 0, maximum: 1 },
      flag: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string' } },
    },
    required: ['size'],
    additionalProperties: false,
  };

  test('valid parameters produce no issues', () => {
    expect(validateParameters({ size: 5, name: 'ok', mode: 'a', ratio: 0.5, flag: true, tags: ['x'] }, schema)).toEqual([]);
  });

  test('a missing required parameter is reported', () => {
    expect(validateParameters({}, schema).some((i) => i.message.includes('required'))).toBe(true);
  });

  test('range violations are reported', () => {
    expect(validateParameters({ size: 0 }, schema).some((i) => i.message.includes('below minimum'))).toBe(true);
    expect(validateParameters({ size: 101 }, schema).some((i) => i.message.includes('above maximum'))).toBe(true);
  });

  test('a float for an integer field is rejected', () => {
    expect(validateParameters({ size: 1.5 }, schema).some((i) => i.message.includes('integer'))).toBe(true);
  });

  test('NaN and Infinity are rejected, not coerced', () => {
    expect(validateParameters({ size: Number.NaN }, schema).length).toBeGreaterThan(0);
    expect(validateParameters({ size: Number.POSITIVE_INFINITY }, schema).length).toBeGreaterThan(0);
  });

  test('an unknown parameter is rejected when additionalProperties is false', () => {
    expect(validateParameters({ size: 5, nope: 1 }, schema).some((i) => i.message.includes('unknown parameter'))).toBe(true);
  });

  test('an enum value outside the set is rejected', () => {
    expect(validateParameters({ size: 5, mode: 'z' }, schema).some((i) => i.message.includes('expected one of'))).toBe(true);
  });

  test('array item types are checked', () => {
    expect(validateParameters({ size: 5, tags: [1] }, schema).some((i) => i.path === '$.tags[0]')).toBe(true);
  });
});

describe('applyParameterDefaults', () => {
  const schema: JsonSchema = {
    type: 'object',
    properties: { a: { type: 'integer', default: 7 }, b: { type: 'string' } },
  };

  test('fills absent keys only', () => {
    expect(applyParameterDefaults({}, schema)).toEqual({ a: 7 });
    expect(applyParameterDefaults({ a: 1 }, schema)).toEqual({ a: 1 });
  });

  test('does not invent a value for a property with no default', () => {
    expect('b' in applyParameterDefaults({}, schema)).toBe(false);
  });
});
