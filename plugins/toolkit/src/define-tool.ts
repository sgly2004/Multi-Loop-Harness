/**
 * Tool definition helper for the CollWe plugins.
 *
 * The plugins used to reach into the harness checkout by relative path to
 * import its tool factory. That made every plugin depend on a local
 * development checkout: the package was outside the repository, it was an ES
 * module loaded through a CommonJS require, and the resulting race could take
 * the whole host down at startup. A packaged install has no such checkout.
 *
 * This module is the small, stable part of that factory that the plugins
 * actually use: it projects the per-property parameter spec into the JSON
 * schema the model sees, validates the arguments before the executor runs, and
 * returns the registry-ready definition.
 */

/** One declared parameter. The required flag marks the property as always present. */
export interface ToolParameterSpec {
  type: string
  required?: boolean
  items?: { type: string }
  description?: string
  enum?: unknown[]
  [key: string]: unknown
}

export type ToolParameters = Record<string, ToolParameterSpec>

export interface ToolOutputSpec {
  schema: Record<string, unknown>
  render(args: unknown, value: unknown): unknown[]
  presentationMeta?(args: unknown, value: unknown): unknown
}

export interface ToolSpec {
  name: string
  description: string
  parameters: ToolParameters
  output: ToolOutputSpec
  timeoutMs?: number
  execute(args: any, exec?: any): unknown | Promise<unknown>
}

/** Invalid arguments the model produced. */
export class ToolArgsError extends Error {
  readonly code = "INVALID_ARGS"
  readonly violations: string[]
  constructor(violations: string[]) {
    super("invalid arguments: " + violations.join("; "))
    this.name = "ToolArgsError"
    this.violations = violations
  }
}

/**
 * Project the per-property parameter spec into the JSON schema the model sees.
 *
 * The root is an open object. The required flag belongs to the projection,
 * not to the property own schema.
 */
export function parameterSchema(parameters: ToolParameters): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  const required: string[] = []
  for (const [name, spec] of Object.entries(parameters ?? {})) {
    const { required: isRequired, ...rest } = spec
    properties[name] = rest
    if (isRequired) required.push(name)
  }
  return { type: "object", properties, ...(required.length ? { required } : {}) }
}

function typeOf(value: unknown): string {
  if (Array.isArray(value)) return "array"
  if (value === null) return "null"
  return typeof value
}

/**
 * Check the arguments against the declared parameters.
 *
 * Only the shapes the plugins declare are checked: a missing required
 * property, a wrong primitive type, or an array whose items are not of the
 * declared type.
 */
export function validateParameters(parameters: ToolParameters, args: unknown): string[] {
  const violations: string[] = []
  if (typeof args !== "object" || args === null || Array.isArray(args)) return ["arguments must be an object"]
  const record = args as Record<string, unknown>
  for (const [name, spec] of Object.entries(parameters ?? {})) {
    const value = record[name]
    if (value === undefined) {
      if (spec.required) violations.push(name + " is required")
      continue
    }
    if (spec.type && typeOf(value) !== spec.type) {
      violations.push(name + " must be a " + spec.type)
      continue
    }
    if (spec.type === "array" && spec.items && Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeOf(item) !== spec.items?.type) violations.push(name + "[" + String(index) + "] must be a " + String(spec.items?.type))
      })
    }
  }
  return violations
}

/** Build a registry-ready tool definition. */
export function defineTool(spec: ToolSpec): unknown {
  const parameters = parameterSchema(spec.parameters)
  return {
    name: spec.name,
    description: spec.description,
    parameters,
    output: {
      schema: spec.output.schema,
      render: (args: unknown, value: unknown) => spec.output.render(args, value),
      ...(spec.output.presentationMeta ? { presentationMeta: (args: unknown, value: unknown) => spec.output.presentationMeta?.(args, value) } : {}),
    },
    ...(spec.timeoutMs === undefined ? {} : { timeoutMs: spec.timeoutMs }),
    async execute(args: unknown, exec?: unknown) {
      const violations = validateParameters(spec.parameters, args)
      if (violations.length) throw new ToolArgsError(violations)
      return await spec.execute(args, exec)
    },
  }
}