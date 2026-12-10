import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExpectedOutcomeFields } from "@/features/crawl-configuration/ExpectedOutcomeFields";
import { SuccessCriterionInputSchema } from "@shared/schemas";

afterEach(cleanup);

it("collects an action key and observable post-action expectations", () => {
  const onChange = vi.fn();
  const { rerender } = render(<ExpectedOutcomeFields value={[]} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Add expected result" }));
  expect(onChange.mock.lastCall?.[0]).toEqual([{ actionKey: "" }]);

  rerender(<ExpectedOutcomeFields value={[{ actionKey: "" }]} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText("Action key"), { target: { value: "el_123" } });
  expect(onChange.mock.lastCall?.[0]).toEqual([{ actionKey: "el_123" }]);

  rerender(<ExpectedOutcomeFields value={[{ actionKey: "el_123" }]} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText("Expected URL path"), { target: { value: "/dashboard" } });
  expect(onChange.mock.lastCall?.[0]).toEqual([{ actionKey: "el_123", expectedPath: "/dashboard" }]);
  expect(SuccessCriterionInputSchema.safeParse(onChange.mock.lastCall?.[0][0]).success).toBe(true);
  expect(SuccessCriterionInputSchema.safeParse({ actionKey: "el_123" }).success).toBe(false);
});
