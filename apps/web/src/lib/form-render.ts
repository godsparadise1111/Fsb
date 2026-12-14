// Client-side mirror of the form rules enforced by the API (apps/api/src/forms/form-schema.ts).
// It only decides what to show and what to send; the server validates every submission again and is the authority.

export type FieldDef = {
  name: string; label: string; type: string; required?: boolean; options?: string[];
  minLength?: number; maxLength?: number; min?: number; max?: number;
};
export type Condition = { field: string; operator: string; value?: unknown };
export type Rule = { when: Condition; then: { required?: string[]; visible?: string[]; hidden?: string[] } };
export type FormValues = Record<string, unknown>;

function matches(condition: Condition, values: FormValues): boolean {
  const actual = values[condition.field];
  const expected = condition.value;
  switch (condition.operator) {
    case 'exists': return actual !== undefined && actual !== null && actual !== '' && !(Array.isArray(actual) && actual.length === 0);
    case 'eq': return actual === expected;
    case 'neq': return actual !== expected;
    case 'gt': return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
    case 'gte': return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
    case 'lt': return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
    case 'lte': return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
    case 'in': return Array.isArray(expected) && expected.includes(actual);
    case 'contains':
      if (Array.isArray(actual)) return actual.includes(expected);
      return typeof actual === 'string' && typeof expected === 'string' && actual.includes(expected);
    default: return false;
  }
}

/** Number inputs hold text while typing; rules compare numbers, exactly like the server does. */
function typed(fields: FieldDef[], values: FormValues): FormValues {
  const copy: FormValues = { ...values };
  for (const field of fields) {
    if (field.type !== 'number') continue;
    const value = copy[field.name];
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) copy[field.name] = Number(value);
  }
  return copy;
}

export function evaluateRules(fields: FieldDef[], rules: Rule[], rawValues: FormValues) {
  const values = typed(fields, rawValues);
  const required = new Set(fields.filter(field => field.required === true).map(field => field.name));
  const hidden = new Set<string>();
  const visibleTargets = new Set<string>();
  const visibleNow = new Set<string>();
  for (const rule of rules) {
    for (const name of rule.then?.visible ?? []) visibleTargets.add(name);
    if (!rule.when || !matches(rule.when, values)) continue;
    for (const name of rule.then?.visible ?? []) visibleNow.add(name);
    for (const name of rule.then?.required ?? []) required.add(name);
    for (const name of rule.then?.hidden ?? []) hidden.add(name);
  }
  const isShown = (name: string) => !hidden.has(name) && !(visibleTargets.has(name) && !visibleNow.has(name));
  return { isShown, required };
}

const isEmpty = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** Values for shown fields only, in the types the API expects (numbers as numbers, empty values omitted). */
export function buildSubmission(fields: FieldDef[], rules: Rule[], raw: FormValues): FormValues {
  const { isShown } = evaluateRules(fields, rules, raw);
  const data: FormValues = {};
  for (const field of fields) {
    if (!isShown(field.name)) continue;
    const value = raw[field.name];
    if (field.type === 'checkbox') { if (value === true) data[field.name] = true; continue; }
    if (isEmpty(value)) continue;
    data[field.name] = field.type === 'number' ? Number(value) : value;
  }
  return data;
}

/** Friendly required/range checks before sending. Returns field name -> message. */
export function checkRequired(fields: FieldDef[], rules: Rule[], raw: FormValues): Record<string, string> {
  const { isShown, required } = evaluateRules(fields, rules, raw);
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (!isShown(field.name) || !required.has(field.name)) continue;
    const value = raw[field.name];
    if (field.type === 'checkbox' ? value !== true : isEmpty(value)) errors[field.name] = 'این فیلد الزامی است.';
  }
  for (const field of fields) {
    if (!isShown(field.name) || errors[field.name]) continue;
    const value = raw[field.name];
    if (field.type === 'number' && !isEmpty(value)) {
      const number = Number(value);
      if (!Number.isFinite(number)) errors[field.name] = 'عدد معتبر وارد کنید.';
      else if (field.min !== undefined && number < field.min) errors[field.name] = `حداقل مقدار ${field.min} است.`;
      else if (field.max !== undefined && number > field.max) errors[field.name] = `حداکثر مقدار ${field.max} است.`;
    }
  }
  return errors;
}
