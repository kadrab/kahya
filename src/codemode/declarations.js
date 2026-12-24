import { z } from "zod";
import { camelCase } from "../text.js";

/**
 * Describes tools as a TypeScript API. A model reads and writes code far better than it fills in
 * tool calls, and one declaration per tool costs a fraction of a JSON schema.
 *
 * @param {import("../tools/delegation.js").Tool[]} tools
 * @param {string} types  Declarations the `returns` of the tools refer to.
 */
export function declareApi(tools, types) {
  const members = tools.map(
    (tool) => `  /** ${tool.description} */\n  ${camelCase(tool.name)}(${inputOf(tool)}): Promise<${tool.returns}>;`,
  );
  return `${types}\n\ndeclare const kahya: {\n${members.join("\n")}\n};`;
}

function inputOf(tool) {
  const fields = Object.keys(tool.input);
  if (!fields.length) return "";
  const schema = z.toJSONSchema(z.object(tool.input));
  const optional = fields.every((field) => !schema.required?.includes(field));
  return `input${optional ? "?" : ""}: ${typeOf(schema, "  ")}`;
}

const SIMPLE = { string: "string", number: "number", integer: "number", boolean: "boolean", null: "null" };

/** Covers the JSON Schema that the tools' inputs use; anything else is `unknown`. */
function typeOf(schema, indent) {
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.type === "array") return `${typeOf(schema.items || {}, indent)}[]`;
  if (schema.type !== "object") return SIMPLE[schema.type] || "unknown";
  const inner = indent + "  ";
  const fields = Object.entries(schema.properties || {}).map(([name, field]) => {
    const comment = field.description ? `${inner}/** ${field.description} */\n` : "";
    const mark = schema.required?.includes(name) ? "" : "?";
    return `${comment}${inner}${name}${mark}: ${typeOf(field, inner)};`;
  });
  return `{\n${fields.join("\n")}\n${indent}}`;
}
