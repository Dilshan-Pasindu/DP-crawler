/**
 * Level 1 Analysis Rules - Barrel Export
 * All deterministic analysis rules
 */

export { UNCAUGHT_EXCEPTION_RULE } from "./uncaught-exception.js";
export { CONSOLE_ERROR_GROUP_RULE } from "./console-error-group.js";
export { NETWORK_FAILURE_RULE } from "./network-failure.js";
export { HTTP_RESPONSE_RULE } from "./http-response.js";
export { NAVIGATION_FAILURE_RULE } from "./navigation-failure.js";
export { REPEATED_FAILURE_RULE } from "./repeated-failure.js";
export { CAPABILITY_FAILURE_RULE } from "./capability-failure.js";

import { UNCAUGHT_EXCEPTION_RULE } from "./uncaught-exception.js";
import { CONSOLE_ERROR_GROUP_RULE } from "./console-error-group.js";
import { NETWORK_FAILURE_RULE } from "./network-failure.js";
import { HTTP_RESPONSE_RULE } from "./http-response.js";
import { NAVIGATION_FAILURE_RULE } from "./navigation-failure.js";
import { REPEATED_FAILURE_RULE } from "./repeated-failure.js";
import { CAPABILITY_FAILURE_RULE } from "./capability-failure.js";

export const ALL_RULES = [
  UNCAUGHT_EXCEPTION_RULE,
  CONSOLE_ERROR_GROUP_RULE,
  NETWORK_FAILURE_RULE,
  HTTP_RESPONSE_RULE,
  NAVIGATION_FAILURE_RULE,
  REPEATED_FAILURE_RULE,
  CAPABILITY_FAILURE_RULE,
] as const;