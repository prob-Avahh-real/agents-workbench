import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_DIR } from './paths.mjs';

const schemaCache = new Map();

export class SchemaError extends Error {
  constructor(message, errors = []) {
    super(message);
    this.name = 'SchemaError';
    this.errors = errors;
  }
}

export function loadSchema(name) {
  if (schemaCache.has(name)) return schemaCache.get(name);
  const file = join(SCHEMA_DIR, name);
  if (!existsSync(file)) throw new SchemaError(`schema file missing: ${file}`);
  const schema = JSON.parse(readFileSync(file, 'utf8'));
  schemaCache.set(name, schema);
  return schema;
}

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function matchesType(value, expected) {
  const actual = typeOf(value);
  if (expected === 'integer') return actual === 'number' && Number.isInteger(value);
  if (expected === 'number') return actual === 'number' && Number.isFinite(value);
  return actual === expected;
}

function resolveRef(ref, rootSchema) {
  if (ref.startsWith('#')) {
    throw new SchemaError(`unsupported local $ref: ${ref}`);
  }
  return loadSchema(ref);
}

function push(errors, path, message) {
  errors.push(`${path}: ${message}`);
}

/**
 * Validate `data` against a JSON Schema subset used by Task / Role / Flow.
 * Supported keywords: type, enum, const, required, properties, additionalProperties,
 * items, minItems, maxItems, uniqueItems, minLength, pattern, minimum, maximum, $ref.
 */
export function validateSchema(schema, data, path = '$', rootSchema = schema) {
  const errors = [];
  walk(schema, data, path, rootSchema, errors);
  return errors;
}

function walk(schema, data, path, rootSchema, errors) {
  if (!schema || typeof schema !== 'object') return;

  if (schema.$ref) {
    walk(resolveRef(schema.$ref, rootSchema), data, path, rootSchema, errors);
    return;
  }

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((expected) => matchesType(data, expected))) {
      push(errors, path, `expected type ${types.join('|')}, got ${typeOf(data)}`);
      return;
    }
  }

  if (schema.enum && !schema.enum.includes(data)) {
    push(errors, path, `expected one of ${schema.enum.join(', ')}`);
  }

  if (Object.prototype.hasOwnProperty.call(schema, 'const') && data !== schema.const) {
    push(errors, path, `expected const ${JSON.stringify(schema.const)}`);
  }

  if (typeof data === 'string') {
    if (typeof schema.minLength === 'number' && data.length < schema.minLength) {
      push(errors, path, `minLength ${schema.minLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(data)) {
      push(errors, path, `does not match pattern ${schema.pattern}`);
    }
  }

  if (typeof data === 'number') {
    if (typeof schema.minimum === 'number' && data < schema.minimum) {
      push(errors, path, `minimum ${schema.minimum}`);
    }
    if (typeof schema.maximum === 'number' && data > schema.maximum) {
      push(errors, path, `maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(data)) {
    if (typeof schema.minItems === 'number' && data.length < schema.minItems) {
      push(errors, path, `minItems ${schema.minItems}`);
    }
    if (typeof schema.maxItems === 'number' && data.length > schema.maxItems) {
      push(errors, path, `maxItems ${schema.maxItems}`);
    }
    if (schema.uniqueItems) {
      const seen = new Set();
      data.forEach((item, index) => {
        const key = JSON.stringify(item);
        if (seen.has(key)) push(errors, `${path}[${index}]`, 'duplicate item');
        seen.add(key);
      });
    }
    if (schema.items) {
      data.forEach((item, index) => walk(schema.items, item, `${path}[${index}]`, rootSchema, errors));
    }
  }

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const properties = schema.properties || {};
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) {
        push(errors, path, `missing required property ${key}`);
      }
    }
    for (const [key, value] of Object.entries(data)) {
      if (properties[key]) {
        walk(properties[key], value, `${path}.${key}`, rootSchema, errors);
      } else if (schema.additionalProperties === false) {
        push(errors, `${path}.${key}`, 'additional property not allowed');
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        walk(schema.additionalProperties, value, `${path}.${key}`, rootSchema, errors);
      }
    }
  }
}

export function assertValid(kind, data) {
  const schemaName = `${kind}.schema.json`;
  const errors = validateSchema(loadSchema(schemaName), data);
  if (errors.length) {
    throw new SchemaError(`${kind} failed schema validation`, errors);
  }
  return data;
}

export function validateTask(task) {
  return validateSchema(loadSchema('task.schema.json'), task);
}

export function validateRole(role) {
  return validateSchema(loadSchema('role.schema.json'), role);
}

export function validateFlowDocument(flow) {
  return validateSchema(loadSchema('flow.schema.json'), flow);
}
