/**
 * Custom CDP Client Types
 * Mirrors Playwright's API surface needed by the crawler
 */

export interface CDPClientOptions {
  endpointUrl?: string;
  headless?: boolean;
  executablePath?: string;
  args?: string[];
  env?: Record<string, string>;
  timeout?: number;
  slowMo?: number;
}

export interface BrowserContextOptions {
  viewport?: { width: number; height: number } | null;
  userAgent?: string;
  locale?: string;
  timezoneId?: string;
  geolocation?: { latitude: number; longitude: number };
  permissions?: string[];
  extraHTTPHeaders?: Record<string, string>;
  offline?: boolean;
  httpCredentials?: { username: string; password: string };
  ignoreHTTPSErrors?: boolean;
  javaScriptEnabled?: boolean;
  bypassCSP?: boolean;
  colorScheme?: "light" | "dark" | "no-preference" | null;
  reducedMotion?: "reduce" | "no-preference" | null;
  forcedColors?: "active" | "none" | null;
  recordVideo?: { dir: string; size?: { width: number; height: number } } | null;
  recordHar?: { path: string; omitContent?: boolean } | null;
  storageState?: string | object;
  baseURL?: string;
  strictSelectors?: boolean;
  serviceWorkers?: "allow" | "block" | null;
  acceptDownloads?: boolean;
  clientCertificates?: Array<{
    origin: string;
    certPath?: string;
    cert?: Buffer;
    keyPath?: string;
    key?: Buffer;
    pfxPath?: string;
    pfx?: Buffer;
    passphrase?: string;
  }>;
  contrast?: "no-preference" | "more" | null;
  deviceScaleFactor?: number;
  hasTouch?: boolean;
  isMobile?: boolean;
  logger?: any;
  proxy?: {
    server: string;
    bypass?: string;
    username?: string;
    password?: string;
  };
  screen?: { width: number; height: number };
  videoSize?: { width: number; height: number };
  videosPath?: string;
}

export interface PageOptions {
  viewport?: { width: number; height: number } | null;
  bypassCSP?: boolean;
  ignoreHTTPSErrors?: boolean;
  javaScriptEnabled?: boolean;
}

export interface NavigateOptions {
  waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit";
  timeout?: number;
  referer?: string;
}

export interface ScreenshotOptions {
  path?: string;
  type?: "png" | "jpeg";
  quality?: number;
  fullPage?: boolean;
  clip?: { x: number; y: number; width: number; height: number };
  omitBackground?: boolean;
  animations?: "allow" | "disabled";
  caret?: "hide" | "initial";
  scale?: "css" | "device";
  timeout?: number;
  mask?: Locator[];
}

export interface LocatorOptions {
  hasText?: string;
  hasNotText?: string;
  has?: Locator;
  hasNot?: Locator;
}

export interface ClickOptions {
  button?: "left" | "right" | "middle";
  clickCount?: number;
  delay?: number;
  force?: boolean;
  modifiers?: ("Alt" | "Control" | "Meta" | "Shift")[];
  noWaitAfter?: boolean;
  position?: { x: number; y: number };
  timeout?: number;
  trial?: boolean;
}

export interface FillOptions {
  force?: boolean;
  noWaitAfter?: boolean;
  timeout?: number;
}

export interface SelectOptionOptions {
  force?: boolean;
  noWaitAfter?: boolean;
  timeout?: number;
}

export interface FocusOptions {
  timeout?: number;
}

export interface WaitForSelectorOptions {
  state?: "attached" | "detached" | "visible" | "hidden";
  timeout?: number;
  strict?: boolean;
}

export interface EvaluateOptions {
  timeout?: number;
}

export interface KeyboardOptions {
  delay?: number;
}

export interface MouseOptions {
  button?: "left" | "right" | "middle";
  clickCount?: number;
  delay?: number;
}

export interface TracingOptions {
  screenshots?: boolean;
  snapshots?: boolean;
  sources?: boolean;
  name?: string;
  title?: string;
}

export interface RouteOptions {
  url?: string | RegExp | ((url: string) => boolean);
  handler?: (route: Route) => Promise<void>;
}

export interface RouteContinueOptions {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  postData?: string;
}

export interface RouteFulfillOptions {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  contentType?: string;
  path?: string;
}

export interface RouteAbortOptions {
  errorCode?: string;
}

// Core CDP Types
export interface CDPMessage {
  id: number;
  method: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface CDPResponse {
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export interface CDPEvent {
  method: string;
  params: Record<string, unknown>;
  sessionId?: string;
}

// DOM Types
export interface BoxModel {
  model: {
    content: number[];
    border?: number[];
    padding?: number[];
    margin?: number[];
    width: number;
    height: number;
    shapeOutside?: number[];
    marginShape?: number[];
  };
}

export interface ComputedStyleProperty {
  name: string;
  value: string;
}

// Browser/Context/Page Types
export interface Browser {
  version(): string;
  newContext(options?: BrowserContextOptions): Promise<BrowserContext>;
  close(): Promise<void>;
  on(event: "disconnected", listener: () => void): this;
  off(event: "disconnected", listener: () => void): this;
  isConnected(): boolean;
  contexts(): BrowserContext[];
  getConnection(): any;
  // Additional methods for Playwright compatibility
  on(event: string, listener: Function): this;
  off(event: string, listener: Function): this;
  once(event: string, listener: Function): this;
  addListener(event: string, listener: Function): this;
  removeAllListeners(event?: string): this;
  removeListener(event: string, listener: Function): this;
  prependListener(event: string, listener: Function): this;
  prependOnceListener(event: string, listener: Function): this;
  eventNames(): string[];
  listenerCount(event: string): number;
  listeners(event: string): Function[];
  rawListeners(event: string): Function[];
  newPage(options?: PageOptions): Promise<Page>;
  newCDPSession(): Promise<any>;
  startTracing(page: Page, options?: TracingOptions): Promise<void>;
  stopTracing(): Promise<Buffer>;
}

export interface BrowserContext {
  newPage(options?: PageOptions): Promise<Page>;
  pages(): Page[];
  close(): Promise<void>;
  route(url: string | RegExp | ((url: string) => boolean), handler: (route: Route) => Promise<void>): Promise<void>;
  unroute(url: string | RegExp | ((url: string) => boolean), handler?: (route: Route) => Promise<void>): Promise<void>;
  routeWebSocket(url: string | RegExp | ((url: string) => boolean), handler: (route: WebSocketRoute) => Promise<void>): Promise<void>;
  addInitScript(script: string, arg?: unknown): Promise<void>;
  tracing: Tracing;
  on(event: "page", listener: (page: Page) => void): this;
  off(event: "page", listener: (page: Page) => void): this;
  on(event: string, listener: Function): this;
  off(event: string, listener: Function): this;
  once(event: string, listener: Function): this;
  addListener(event: string, listener: Function): this;
  removeAllListeners(event?: string): this;
  emit(event: string, ...args: any[]): boolean;
  cookies(urls?: string | string[]): Promise<Cookie[]>;
  addCookies(cookies: Cookie[]): Promise<void>;
  clearCookies(): Promise<void>;
  grantPermissions(permissions: string[], options?: { origin?: string }): Promise<void>;
  clearPermissions(): Promise<void>;
  setExtraHTTPHeaders(headers: Record<string, string>): Promise<void>;
  setOffline(offline: boolean): Promise<void>;
  setGeolocation(geolocation: { latitude: number; longitude: number }): Promise<void>;
  storageState(options?: { path?: string }): Promise<object>;
  // Additional methods for Playwright compatibility
  newCDPSession(page: Page): Promise<any>;
  routeFromHAR(har: string | object, options?: { url?: string; urlFilter?: string | RegExp; update?: boolean; updateContent?: "policy" }): Promise<void>;
  serviceWorkers(): any[];
  setDefaultNavigationTimeout(timeout: number): void;
  setDefaultTimeout(timeout: number): void;
  exposeFunction(name: string, callbackFunction: Function): Promise<void>;
  removeListener(event: string, listener: Function): this;
  prependListener(event: string, listener: Function): this;
  backgroundPages(): Page[];
  exposeBinding(name: string, bindingFunction: Function, options?: { needsHandle?: boolean }): void;
}

export interface Page {
  url(): string;
  goto(url: string, options?: NavigateOptions): Promise<Response | null>;
  waitForLoadState(state: "load" | "domcontentloaded" | "networkidle", options?: { timeout?: number }): Promise<void>;
  waitForTimeout(timeout: number): Promise<void>;
  close(options?: { runBeforeUnload?: boolean }): Promise<void>;
  isClosed(): boolean;
  mainFrame(): Frame;
  locator(selector: string, options?: LocatorOptions): Locator;
  getByTestId(testId: string): Locator;
  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean; level?: number; includeHidden?: boolean }): Locator;
  getByLabel(text: string, options?: { exact?: boolean }): Locator;
  getByText(text: string, options?: { exact?: boolean }): Locator;
  getByPlaceholder(text: string, options?: { exact?: boolean }): Locator;
  getByAltText(text: string, options?: { exact?: boolean }): Locator;
  getByTitle(text: string, options?: { exact?: boolean }): Locator;
  evaluate<T = unknown>(expression: string, arg?: unknown, options?: EvaluateOptions): Promise<T>;
  evaluateHandle(expression: string, arg?: unknown): Promise<JSHandle>;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
  viewportSize(): { width: number; height: number } | null;
  setViewportSize(viewportSize: { width: number; height: number }): Promise<void>;
  addInitScript(script: string, arg?: unknown): Promise<void>;
  on(event: "pageerror", listener: (error: Error) => void): this;
  on(event: "console", listener: (msg: ConsoleMessage) => void): this;
  on(event: "response", listener: (response: Response) => void): this;
  on(event: "requestfailed", listener: (request: Request) => void): this;
  on(event: "dialog", listener: (dialog: Dialog) => void): this;
  on(event: "popup", listener: (page: Page) => void): this;
  on(event: "framenavigated", listener: (frame: Frame) => void): this;
  on(event: "load", listener: () => void): this;
  on(event: "domcontentloaded", listener: () => void): this;
  off(event: string, listener: (...args: unknown[]) => void): this;
  waitForEvent(event: "load" | "domcontentloaded" | "console" | "response" | "requestfailed" | "dialog" | "popup" | "close", options?: { timeout?: number; predicate?: (arg: unknown) => boolean }): Promise<unknown>;
  context(): BrowserContext;
  frames(): Frame[];
  opener(): Page | null;
  bringToFront(): Promise<void>;
  getInFlightRequestCount?(): number;
  keyboard: Keyboard;
  mouse: Mouse;
  touchscreen: Touchscreen;
  accessibility: Accessibility;
  cover: Coverage;
  // Additional methods for Playwright compatibility
  waitForFunction(expression: string, arg?: unknown, options?: { timeout?: number; polling?: number | "raf" }): Promise<JSHandle>;
  waitForSelector(selector: string, options?: { timeout?: number; state?: "attached" | "detached" | "visible" | "hidden" }): Promise<ElementHandle | null>;
  exposeBinding(name: string, bindingFunction: Function, options?: { needsHandle?: boolean }): Promise<void>;
  removeAllListeners(event?: string): this;
  $eval<R>(selector: string, pageFunction: (element: Element, ...args: unknown[]) => R, ...args: unknown[]): Promise<R>;
  $$eval<R>(selector: string, pageFunction: (elements: Element[], ...args: unknown[]) => R, ...args: unknown[]): Promise<R>;
  $(selector: string): Promise<ElementHandle | null>;
  $$(selector: string): Promise<ElementHandle[]>;
  dragAndDrop(source: string, target: string, options?: { timeout?: number; force?: boolean }): Promise<void>;
  tap(selector: string, options?: { timeout?: number; force?: boolean }): Promise<void>;
  waitForNavigation(options?: { timeout?: number; waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit" }): Promise<Response | null>;
  waitForURL(url: string | RegExp | ((url: string) => boolean), options?: { timeout?: number; waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit" }): Promise<void>;
  // Context-level methods that can be called on page in CDP
  setExtraHTTPHeaders(headers: Record<string, string>): Promise<void>;
  setOffline(offline: boolean): Promise<void>;
  setGeolocation(geolocation: { latitude: number; longitude: number }): Promise<void>;
  getCookies(urls?: string | string[]): Promise<Cookie[]>;
  addCookies(cookies: Cookie[]): Promise<void>;
  clearCookies(): Promise<void>;
  grantPermissions(permissions: string[], options?: { origin?: string }): Promise<void>;
  clearPermissions(): Promise<void>;
  route(url: string | RegExp | ((url: string) => boolean), handler: (route: Route) => Promise<void>): Promise<void>;
  unroute(url: string | RegExp | ((url: string) => boolean), handler?: (route: Route) => Promise<void>): Promise<void>;
  routeWebSocket(url: string | RegExp | ((url: string) => boolean), handler: (route: WebSocketRoute) => Promise<void>): Promise<void>;
  storageState(options?: { path?: string }): Promise<object>;
}

export interface Frame {
  url(): string;
  name(): string;
  parentFrame(): Frame | null;
  childFrames(): Frame[];
  evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T>;
  waitForLoadState(state: "load" | "domcontentloaded" | "networkidle", options?: { timeout?: number }): Promise<void>;
  locator(selector: string, options?: LocatorOptions): Locator;
  getByTestId(testId: string): Locator;
  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean }): Locator;
}

export interface Locator {
  count(): Promise<number>;
  click(options?: ClickOptions): Promise<void>;
  fill(value: string, options?: FillOptions): Promise<void>;
  selectOption(values: string | string[], options?: SelectOptionOptions): Promise<void>;
  focus(options?: FocusOptions): Promise<void>;
  hover(options?: { force?: boolean; timeout?: number }): Promise<void>;
  isVisible(): Promise<boolean>;
  isEnabled(): Promise<boolean>;
  isChecked(): Promise<boolean>;
  isDisabled(): Promise<boolean>;
  isEditable(): Promise<boolean>;
  isHidden(): Promise<boolean>;
  scrollIntoViewIfNeeded(options?: { timeout?: number }): Promise<void>;
  evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T>;
  evaluateAll<T = unknown>(expression: string, arg?: unknown): Promise<T>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  waitFor(options?: WaitForSelectorOptions): Promise<void>;
  first(): Locator;
  last(): Locator;
  nth(index: number): Locator;
  filter(options: { hasText?: string; hasNotText?: string; has?: Locator; hasNot?: Locator }): Locator;
  locator(selector: string, options?: LocatorOptions): Locator;
  getByTestId(testId: string): Locator;
  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean }): Locator;
  getByLabel(text: string, options?: { exact?: boolean }): Locator;
  getByText(text: string, options?: { exact?: boolean }): Locator;
  getByPlaceholder(text: string, options?: { exact?: boolean }): Locator;
  getByAltText(text: string, options?: { exact?: boolean }): Locator;
  getByTitle(text: string, options?: { exact?: boolean }): Locator;
  frameLocator(selector: string): FrameLocator;
  elementHandle(): Promise<ElementHandle | null>;
  elementHandles(): Promise<ElementHandle[]>;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
  press(key: string, options?: { delay?: number; timeout?: number }): Promise<void>;
  type(text: string, options?: { delay?: number; timeout?: number }): Promise<void>;
  clear(options?: { timeout?: number }): Promise<void>;
  check(options?: { force?: boolean; timeout?: number }): Promise<void>;
  uncheck(options?: { force?: boolean; timeout?: number }): Promise<void>;
  selectOption(values: string | string[], options?: SelectOptionOptions): Promise<void>;
  dragTo(target: Locator, options?: { force?: boolean; timeout?: number }): Promise<void>;
}

export interface FrameLocator {
  locator(selector: string, options?: LocatorOptions): Locator;
  getByTestId(testId: string): Locator;
  getByRole(role: AriaRole, options?: { name?: string; exact?: boolean }): Locator;
  getByLabel(text: string, options?: { exact?: boolean }): Locator;
  getByText(text: string, options?: { exact?: boolean }): Locator;
  getByPlaceholder(text: string, options?: { exact?: boolean }): Locator;
  getByAltText(text: string, options?: { exact?: boolean }): Locator;
  getByTitle(text: string, options?: { exact?: boolean }): Locator;
}

export interface ElementHandle {
  evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T>;
  click(options?: ClickOptions): Promise<void>;
  fill(value: string, options?: FillOptions): Promise<void>;
  selectOption(values: string | string[], options?: SelectOptionOptions): Promise<void>;
  focus(options?: FocusOptions): Promise<void>;
  hover(options?: { force?: boolean; timeout?: number }): Promise<void>;
  isVisible(): Promise<boolean>;
  isEnabled(): Promise<boolean>;
  boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null>;
  screenshot(options?: ScreenshotOptions): Promise<Buffer>;
  getAttribute(name: string): Promise<string | null>;
  getProperty(name: string): Promise<JSHandle>;
  asElement(): ElementHandle | null;
  dispose(): Promise<void>;
}

export interface JSHandle {
  evaluate<T = unknown>(expression: string, arg?: unknown): Promise<T>;
  getProperty(name: string): Promise<JSHandle>;
  asElement(): ElementHandle | null;
  dispose(): Promise<void>;
  jsonValue<T = unknown>(): Promise<T>;
}

export interface Response {
  url(): string;
  status(): number;
  statusText(): string;
  headers(): Record<string, string>;
  request(): Request;
  body(): Promise<Buffer>;
  text(): Promise<string>;
  json(): Promise<unknown>;
  ok(): boolean;
  fromCache?(): boolean;
  fromServiceWorker?(): boolean;
  serverAddr?(): { ipAddress: string; port: number } | null;
  securityDetails?(): SecurityDetails | null;
  timing?(): ResponseTiming | null;
}

export interface Request {
  url(): string;
  method(): string;
  resourceType(): string;
  headers(): Record<string, string>;
  postData(): string | null;
  postDataBuffer(): Buffer | null;
  response(): Promise<Response | null>;
  failure(): { errorText: string } | null;
  isNavigationRequest(): boolean;
  redirectedFrom(): Request | null;
  redirectedTo(): Request | null;
  frame(): Frame;
  page?(): Page | null;
}

export interface ConsoleMessage {
  type(): "log" | "debug" | "info" | "error" | "warning" | "dir" | "dirxml" | "table" | "trace" | "clear" | "startGroup" | "startGroupCollapsed" | "endGroup" | "assert";
  text(): string;
  args(): JSHandle[];
  location(): { url: string; lineNumber: number; columnNumber: number } | null;
}

export interface Dialog {
  type(): "alert" | "beforeunload" | "confirm" | "prompt";
  message(): string;
  defaultValue(): string;
  accept(promptText?: string): Promise<void>;
  dismiss(): Promise<void>;
}

export interface BindingCall {
  name: string;
  args: unknown[];
  frame: Frame;
}

export interface Route {
  request(): Request;
  continue(options?: RouteContinueOptions): Promise<void>;
  fulfill(options?: RouteFulfillOptions): Promise<void>;
  abort(errorCode?: string): Promise<void>;
}

export interface WebSocketRoute {
  url(): string;
  connectToServer(): Promise<void>;
  close(options?: { code?: number; reason?: string }): Promise<void>;
}

export interface Keyboard {
  down(key: string, options?: { delay?: number }): Promise<void>;
  up(key: string): Promise<void>;
  press(key: string, options?: { delay?: number }): Promise<void>;
  type(text: string, options?: { delay?: number }): Promise<void>;
  insertText(text: string): Promise<void>;
}

export interface Mouse {
  click(x: number, y: number, options?: MouseOptions): Promise<void>;
  dblclick(x: number, y: number, options?: MouseOptions): Promise<void>;
  down(options?: MouseOptions): Promise<void>;
  up(options?: MouseOptions): Promise<void>;
  move(x: number, y: number, options?: { steps?: number }): Promise<void>;
  wheel(deltaX: number, deltaY: number): Promise<void>;
}

export interface Touchscreen {
  tap(x: number, y: number): Promise<void>;
}

export interface Accessibility {
  snapshot(options?: { root?: ElementHandle; interestingOnly?: boolean }): Promise<AccessibilityTree>;
}

export interface AccessibilityTree {
  children?: AccessibilityTree[];
  role?: { value: string };
  name?: { value: string };
  description?: string;
  value?: { value: string };
  properties?: { name: string; value: { value: string } }[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

export interface Coverage {
  startCSSCoverage(options?: { resetOnNavigation?: boolean }): Promise<void>;
  stopCSSCoverage(): Promise<CSSCoverage[]>;
  startJSCoverage(options?: { resetOnNavigation?: boolean }): Promise<void>;
  stopJSCoverage(): Promise<JSCoverage[]>;
}

export interface CSSCoverage {
  url: string;
  ranges: { start: number; end: number; text: string }[];
  text: string;
}

export interface JSCoverage {
  url: string;
  functions: { functionName: string; ranges: { startOffset: number; endOffset: number; count: number }[] }[];
}

export interface Tracing {
  start(options?: TracingOptions): Promise<void>;
  stop(options?: { path?: string }): Promise<void>;
  export(options?: { path?: string }): Promise<void>;
}

export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

export interface SecurityDetails {
  protocol(): string;
  subjectName(): string;
  issuer(): string;
  validFrom(): number;
  validTo(): number;
  sanList(): string[];
}

export interface ResponseTiming {
  requestTime: number;
  proxyStart?: number;
  proxyEnd?: number;
  dnsStart?: number;
  dnsEnd?: number;
  connectStart?: number;
  connectEnd?: number;
  sslStart?: number;
  sslEnd?: number;
  sendStart?: number;
  sendEnd?: number;
  receiveHeadersEnd?: number;
}

export type AriaRole =
  | "alert"
  | "alertdialog"
  | "application"
  | "article"
  | "banner"
  | "blockquote"
  | "button"
  | "caption"
  | "cell"
  | "checkbox"
  | "columnheader"
  | "combobox"
  | "complementary"
  | "contentinfo"
  | "definition"
  | "dialog"
  | "directory"
  | "document"
  | "feed"
  | "figure"
  | "form"
  | "grid"
  | "gridcell"
  | "group"
  | "heading"
  | "img"
  | "link"
  | "list"
  | "listbox"
  | "listitem"
  | "log"
  | "main"
  | "marquee"
  | "math"
  | "menu"
  | "menubar"
  | "menuitem"
  | "menuitemcheckbox"
  | "menuitemradio"
  | "navigation"
  | "none"
  | "note"
  | "option"
  | "presentation"
  | "progressbar"
  | "radio"
  | "radiogroup"
  | "region"
  | "row"
  | "rowgroup"
  | "rowheader"
  | "scrollbar"
  | "search"
  | "searchbox"
  | "separator"
  | "slider"
  | "spinbutton"
  | "status"
  | "switch"
  | "tab"
  | "table"
  | "tablist"
  | "tabpanel"
  | "term"
  | "textbox"
  | "timer"
  | "toolbar"
  | "tooltip"
  | "tree"
  | "treegrid"
  | "treeitem";

/**
 * Launch options for chromium
 */
export interface LaunchOptions {
  headless?: boolean;
  executablePath?: string;
  args?: string[];
  env?: Record<string, string>;
  timeout?: number;
  slowMo?: number;
  handleSIGINT?: boolean;
  handleSIGTERM?: boolean;
  handleSIGHUP?: boolean;
  dumpIO?: boolean;
  devtools?: boolean;
  chromiumSandbox?: boolean;
  proxy?: { server: string; username?: string; password?: string };
  downloadsPath?: string;
  tracesDir?: string;
}