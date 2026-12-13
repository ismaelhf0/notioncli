import { Box, Text } from "ink";
import { Schema, Task } from "../notion/types.js";
import { propValueToString } from "../lib/display.js";
import { priorityStyle, statusStyle, dueStyle, base, muted, ACCENT, Style } from "./theme.js";

interface Props {
  task: Task;
  schema: Schema;
}

export function TaskDetail({ task, schema }: Props) {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1}>
      <Text {...base} bold color={ACCENT}>
        ▓ {task.title}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {schema.props.map((p) => {
          if (p.name === schema.titleProp) return null;
          const text = propValueToString(task.values[p.name]);
          if (!text) return null;
          let style: Style = base;
          if (schema.statusProp && p.name === schema.statusProp) style = statusStyle(task.status);
          else if (p.name === "Priority") style = priorityStyle(text);
          else if (p.type === "date") style = dueStyle((task.values[p.name] as any)?.start ?? null);
          return (
            <Box key={p.name}>
              <Box width={18}>
                <Text {...muted}>{p.name}</Text>
              </Box>
              <Text {...style}>{text}</Text>
            </Box>
          );
        })}
      </Box>
      <Box marginTop={1}>
        <Box width={18}>
          <Text {...muted}>url</Text>
        </Box>
        <Text {...base} underline>
          {task.url}
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text {...muted}>enter/esc back · o open · s start · d done · u undo</Text>
      </Box>
    </Box>
  );
}
