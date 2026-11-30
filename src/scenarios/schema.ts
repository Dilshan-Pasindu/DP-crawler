import { z } from "zod";

export const ScenarioTargetSelectorSchema = z
  .object({
    key: z.string().min(1).optional(),
    testId: z.string().min(1).optional(),
    elementId: z.string().min(1).optional(),
    role: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
  })
  .refine(
    (s) =>
      s.key !== undefined ||
      s.testId !== undefined ||
      s.elementId !== undefined ||
      s.name !== undefined ||
      s.role !== undefined,
    { message: "Scenario target selector must specify at least one locator field." },
  );

export const ScenarioStepSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.enum(["invoke", "toggle", "expand", "collapse", "focus"]),
    target: ScenarioTargetSelectorSchema,
  }),
  z.object({
    action: z.enum(["setValue", "select"]),
    value: z.string(),
    target: ScenarioTargetSelectorSchema,
  }),
  z.object({
    action: z.literal("assertPresent"),
    target: ScenarioTargetSelectorSchema,
  }),
  z.object({
    action: z.literal("assertLocation"),
    contains: z.string().min(1),
  }),
]);

export const ScenarioFileSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  stopOnFailure: z.boolean().default(true),
  steps: z.array(ScenarioStepSchema).min(1),
});

export type ScenarioTargetSelector = z.infer<typeof ScenarioTargetSelectorSchema>;
export type ScenarioStep = z.infer<typeof ScenarioStepSchema>;
export type ScenarioFile = z.infer<typeof ScenarioFileSchema>;
