import { CronExpressionParser } from "cron-parser";
import { validationError } from "./errors.js";

export function nextCronRunAt(expression: string, timezone: string, from = new Date()): Date {
  try {
    const parsed = CronExpressionParser.parse(expression, {
      currentDate: from,
      tz: timezone,
    });
    return parsed.next().toDate();
  } catch {
    throw validationError("Invalid cron expression", { cronExpression: expression, timezone });
  }
}
