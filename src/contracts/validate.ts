/**
 * Minimal structural validators. No external schema library (N01: minimal
 * dependencies) — the validated shapes are few and fixed, and hand-written
 * validators give us exact stable error codes and paths.
 */
import {
  type Project, type Step, type Modality, type Mode, type CollisionPolicy,
  type JsonSchema, type JsonSchemaProperty, type RankingProfile,
  MODALITIES, MODES, COLLISION_POLICIES, RANKING_PROFILES, PROJECT_SCHEMA_VERSION,
} from './types.ts';
import { LaimaError } from './errors.ts';

export interface Issue { path: string; message: string }

class Ctx {
  issues: Issue[] = [];
  add(path: string, message: string) { this.issues.push({ path, message }); }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

/** Stable ID rule: ids are machine identifiers, not display names (ARCHITECTURE §3). */
export const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export function isValidId(v: unknown): v is string {
  return isStr(v) && ID_PATTERN.test(v);
}

function checkStep(step: unknown, path: string, c: Ctx, seenIds: Set<string>, index: number): void {
  if (!isObj(step)) { c.add(path, 'step must be an object'); return; }

  if (!isValidId(step.id)) {
    c.add(`${path}.id`, `invalid step id (expected ${ID_PATTERN.source})`);
  } else if (seenIds.has(step.id)) {
    c.add(`${path}.id`, `duplicate step id "${step.id}"`);
  } else {
    seenIds.add(step.id);
  }

  if (!isStr(step.name) || step.name.length === 0) c.add(`${path}.name`, 'name must be a non-empty string');
  if (typeof step.enabled !== 'boolean') c.add(`${path}.enabled`, 'enabled must be a boolean');

  // input
  const input = step.input;
  if (!isObj(input)) {
    c.add(`${path}.input`, 'input must be an object');
  } else {
    const src = input.source;
    if (!isObj(src)) {
      c.add(`${path}.input.source`, 'source must be an object');
    } else if (src.kind === 'directory') {
      if (!isStr(src.path) || src.path.length === 0) {
        c.add(`${path}.input.source.path`, 'directory source requires a non-empty path');
      }
    } else if (src.kind === 'step') {
      if (!isValidId(src.stepId)) c.add(`${path}.input.source.stepId`, 'invalid upstream step id');
      if (src.portIds !== undefined && !isStrArr(src.portIds)) {
        c.add(`${path}.input.source.portIds`, 'portIds must be an array of strings');
      }
    } else {
      c.add(`${path}.input.source.kind`, 'source.kind must be "directory" or "step"');
    }

    if (input.modality !== 'auto' && !MODALITIES.includes(input.modality as Modality)) {
      c.add(`${path}.input.modality`, `modality must be "auto" or one of: ${MODALITIES.join(', ')}`);
    }
    if (!MODES.includes(input.mode as Mode)) {
      c.add(`${path}.input.mode`, `mode must be one of: ${MODES.join(', ')}`);
    }
    if (typeof input.recursive !== 'boolean') c.add(`${path}.input.recursive`, 'recursive must be a boolean');
    if (!isStrArr(input.include)) c.add(`${path}.input.include`, 'include must be an array of strings');
    if (!isStrArr(input.exclude)) c.add(`${path}.input.exclude`, 'exclude must be an array of strings');
    if (input.instructions !== undefined && !isStr(input.instructions)) {
      c.add(`${path}.input.instructions`, 'instructions must be a string');
    }
    if (input.context !== undefined && !isStrArr(input.context)) {
      c.add(`${path}.input.context`, 'context must be an array of directory paths');
    }
    if (input.roles !== undefined) {
      if (!isObj(input.roles)) c.add(`${path}.input.roles`, 'roles must be an object');
      else for (const [role, pats] of Object.entries(input.roles)) {
        if (!isStrArr(pats)) c.add(`${path}.input.roles.${role}`, 'role value must be an array of strings');
      }
    }
  }

  // inference
  const inf = step.inference;
  if (!isObj(inf)) {
    c.add(`${path}.inference`, 'inference must be an object');
  } else {
    if (!isValidId(inf.taskId)) c.add(`${path}.inference.taskId`, 'invalid taskId');
    if (inf.modalityId !== undefined && !isValidId(inf.modalityId)) {
      c.add(`${path}.inference.modalityId`, 'invalid modalityId');
    }
    const sel = inf.selection;
    if (!isObj(sel)) {
      c.add(`${path}.inference.selection`, 'selection must be an object');
    } else if (sel.kind === 'auto') {
      if (!RANKING_PROFILES.includes(sel.profile as RankingProfile)) {
        c.add(`${path}.inference.selection.profile`, `profile must be one of: ${RANKING_PROFILES.join(', ')}`);
      }
    } else if (sel.kind === 'pinned') {
      if (!isValidId(sel.recipeId)) c.add(`${path}.inference.selection.recipeId`, 'invalid recipeId');
      if (!isStr(sel.version) || sel.version.length === 0) {
        c.add(`${path}.inference.selection.version`, 'pinned selection requires a version');
      }
    } else {
      c.add(`${path}.inference.selection.kind`, 'selection.kind must be "auto" or "pinned"');
    }
    if (!isObj(inf.parameters)) c.add(`${path}.inference.parameters`, 'parameters must be an object');
  }

  // output
  const out = step.output;
  if (!isObj(out)) {
    c.add(`${path}.output`, 'output must be an object');
  } else {
    if (!isStr(out.directory) || out.directory.length === 0) {
      c.add(`${path}.output.directory`, 'directory must be a non-empty string');
    }
    if (!isStrArr(out.formats)) c.add(`${path}.output.formats`, 'formats must be an array of strings');
    if (!COLLISION_POLICIES.includes(out.collision as CollisionPolicy)) {
      c.add(`${path}.output.collision`, `collision must be one of: ${COLLISION_POLICIES.join(', ')}`);
    }
  }
  void index;
}

/** Structural validation only. Reference/cycle checks live in validateReferences. */
export function validateProject(value: unknown): Issue[] {
  const c = new Ctx();
  if (!isObj(value)) { c.add('$', 'project must be an object'); return c.issues; }

  if (value.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    if (typeof value.schemaVersion === 'number' && value.schemaVersion > PROJECT_SCHEMA_VERSION) {
      c.add('$.schemaVersion', `unsupported future schemaVersion ${value.schemaVersion} (this build supports ${PROJECT_SCHEMA_VERSION})`);
    } else {
      c.add('$.schemaVersion', `schemaVersion must be ${PROJECT_SCHEMA_VERSION}`);
    }
  }
  if (!isValidId(value.id)) c.add('$.id', `invalid project id (expected ${ID_PATTERN.source})`);
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision) || value.revision < 0) {
    c.add('$.revision', 'revision must be a non-negative integer');
  }
  if (!isStr(value.name) || value.name.length === 0) c.add('$.name', 'name must be a non-empty string');

  if (!Array.isArray(value.steps)) {
    c.add('$.steps', 'steps must be an array');
  } else {
    const seen = new Set<string>();
    value.steps.forEach((s, i) => checkStep(s, `$.steps[${i}]`, c, seen, i));
  }
  return c.issues;
}

/**
 * W01: references must point at an EARLIER step (linear workflow, no cycles,
 * no forward dependencies).
 */
export function validateReferences(project: Project): Issue[] {
  const c = new Ctx();
  const indexById = new Map<string, number>();
  project.steps.forEach((s, i) => indexById.set(s.id, i));

  project.steps.forEach((step, i) => {
    const src = step.input.source;
    if (src.kind !== 'step') return;
    const target = indexById.get(src.stepId);
    if (target === undefined) {
      c.add(`$.steps[${i}].input.source.stepId`, `references unknown step "${src.stepId}"`);
      return;
    }
    if (target === i) {
      c.add(`$.steps[${i}].input.source.stepId`, 'step references itself (cycle)');
      return;
    }
    if (target > i) {
      c.add(
        `$.steps[${i}].input.source.stepId`,
        `forward dependency: step "${step.id}" (position ${i}) references "${src.stepId}" at later position ${target}`,
      );
    }
  });
  return c.issues;
}

export function assertValidProject(value: unknown): Project {
  const issues = validateProject(value);
  if (issues.length > 0) {
    const future = issues.find((x) => x.message.includes('unsupported future schemaVersion'));
    throw new LaimaError(
      future ? 'E_UNSUPPORTED_SCHEMA_VERSION' : 'E_SCHEMA_INVALID',
      `project validation failed with ${issues.length} issue(s)`,
      { details: { issues }, hint: issues.map((x) => `${x.path}: ${x.message}`).join('; ') },
    );
  }
  const project = value as Project;
  const refIssues = validateReferences(project);
  if (refIssues.length > 0) {
    throw new LaimaError('E_SCHEMA_INVALID', `project reference validation failed with ${refIssues.length} issue(s)`, {
      details: { issues: refIssues },
      hint: refIssues.map((x) => `${x.path}: ${x.message}`).join('; '),
    });
  }
  return project;
}

// ---------------------------------------------------------------------------
// Parameter validation against the JsonSchema subset
// ---------------------------------------------------------------------------

function checkProp(value: unknown, schema: JsonSchemaProperty, path: string, c: Ctx): void {
  switch (schema.type) {
    case 'string': {
      if (!isStr(value)) { c.add(path, 'expected string'); return; }
      if (schema.minLength !== undefined && value.length < schema.minLength) c.add(path, `shorter than minLength ${schema.minLength}`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) c.add(path, `longer than maxLength ${schema.maxLength}`);
      if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) c.add(path, `does not match pattern ${schema.pattern}`);
      return;
    }
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) { c.add(path, 'expected a finite number'); return; }
      if (schema.type === 'integer' && !Number.isInteger(value)) { c.add(path, 'expected an integer'); return; }
      if (schema.minimum !== undefined && value < schema.minimum) c.add(path, `below minimum ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) c.add(path, `above maximum ${schema.maximum}`);
      return;
    }
    case 'boolean':
      if (typeof value !== 'boolean') c.add(path, 'expected boolean');
      return;
    case 'enum':
      if (!schema.enum || !schema.enum.includes(value as string | number)) {
        c.add(path, `expected one of: ${(schema.enum ?? []).join(', ')}`);
      }
      return;
    case 'array': {
      if (!Array.isArray(value)) { c.add(path, 'expected array'); return; }
      if (schema.items) value.forEach((v, i) => checkProp(v, schema.items!, `${path}[${i}]`, c));
      return;
    }
    case 'object': {
      if (!isObj(value)) { c.add(path, 'expected object'); return; }
      for (const req of schema.required ?? []) {
        if (!(req in value)) c.add(`${path}.${req}`, 'required property missing');
      }
      for (const [k, v] of Object.entries(value)) {
        const sub = schema.properties?.[k];
        if (sub) checkProp(v, sub, `${path}.${k}`, c);
      }
      return;
    }
  }
}

export function validateParameters(params: Record<string, unknown>, schema: JsonSchema): Issue[] {
  const c = new Ctx();
  for (const req of schema.required ?? []) {
    if (!(req in params)) c.add(`$.${req}`, 'required parameter missing');
  }
  for (const [key, value] of Object.entries(params)) {
    const prop = schema.properties[key];
    if (!prop) {
      if (schema.additionalProperties === false) c.add(`$.${key}`, 'unknown parameter');
      continue;
    }
    checkProp(value, prop, `$.${key}`, c);
  }
  return c.issues;
}

/** Fills in defaults declared by the schema for absent keys. */
export function applyParameterDefaults(
  params: Record<string, unknown>,
  schema: JsonSchema,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...params };
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (!(key in out) && prop.default !== undefined) out[key] = prop.default;
  }
  return out;
}
