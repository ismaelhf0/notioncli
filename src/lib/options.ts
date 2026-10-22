import { PropOption } from "../notion/types.js";

export class OptionMatchError extends Error {
  constructor(
    public readonly input: string,
    public readonly valid: string[],
  ) {
    super(
      `"${input}" doesn't match any option.\nValid: ${valid.join(", ")}`,
    );
    this.name = "OptionMatchError";
  }
}

/**
 * Case-insensitive match of a user value against a list of option names.
 * Order of preference: exact (case-insensitive) → unique prefix → unique
 * substring. Throws OptionMatchError when nothing matches or it's ambiguous.
 */
export function matchOption(input: string, options: string[]): string {
  const q = input.trim().toLowerCase();
  if (!q) throw new OptionMatchError(input, options);

  const exact = options.find((o) => o.toLowerCase() === q);
  if (exact) return exact;

  const prefix = options.filter((o) => o.toLowerCase().startsWith(q));
  if (prefix.length === 1) return prefix[0];
  if (prefix.length > 1) {
    // prefer an exact-ish single among ambiguous prefixes? no — report choices
    throw new OptionMatchError(input, prefix);
  }

  const sub = options.filter((o) => o.toLowerCase().includes(q));
  if (sub.length === 1) return sub[0];
  if (sub.length > 1) throw new OptionMatchError(input, sub);

  throw new OptionMatchError(input, options);
}

export function matchOptionName(input: string, options: PropOption[]): string {
  return matchOption(
    input,
    options.map((o) => o.name),
  );
}

/** Slugify a Notion property name into a CLI flag: "Task type" -> "task-type". */
export function slugifyProp(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
