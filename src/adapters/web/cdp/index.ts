/**
 * CDP Client - Public API Exports
 */

// Core types
export * from "./types.js";

// Connection
export { CDPConnection, CDPSession, generateId, resolveChromiumExecutablePath } from "./connection.js";

// Browser
export { CDPBrowser } from "./browser.js";
export { DEFAULT_VIEWPORT, DEFAULT_USER_AGENT } from "./browser.js";

// Context
export { CDPBrowserContext } from "./context.js";

// Page
export { CDPPage } from "./page.js";

// Frame
export { CDPFrame } from "./frame.js";

// Locator
export { CDPLocator } from "./locator.js";

// Frame Locator
export { CDPFrameLocator } from "./frame-locator.js";

// Input
export { CDPKeyboard } from "./keyboard.js";
export { CDPMouse } from "./mouse.js";
export { CDPTouchscreen } from "./touchscreen.js";

// Accessibility
export { CDPAccessibility } from "./accessibility.js";

// Tracing
export { CDPTracing } from "./tracing.js";

// Network
export { CDPResponse } from "./response.js";
export { CDPRequest } from "./request.js";

// Dialogs
export { CDPDialog } from "./dialog.js";

// Element handles
export { CDPElementHandle } from "./element-handle.js";
export { CDPJSHandle } from "./js-handle.js";

// Coverage
export { CDPCoverage } from "./coverage.js";