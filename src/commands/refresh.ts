import { fetchSchema } from "../notion/schema.js";
import { info } from "./render.js";

export async function cmdRefresh(): Promise<void> {
  const schema = await fetchSchema();
  console.log(info(`Schema refreshed · ${schema.props.length} properties`));
  const optionProps = schema.props.filter((p) => p.options && p.options.length);
  for (const p of optionProps) {
    console.log(`  ${p.name}: ${p.options!.map((o) => o.name).join(", ")}`);
  }
}
