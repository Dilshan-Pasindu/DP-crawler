/**
 * Screen-space or viewport-space bounding box for a UI element.
 */
export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Discrete confidence tier for element identity stability.
 */
export type IdentityConfidence = "HIGH" | "MEDIUM" | "LOW";

/**
 * Discovery layer that observed an element.
 */
export type DiscoverySource = "dom" | "uia" | "accessibility" | "ocr" | "visual";

/**
 * Session-scoped opaque reference to a live UI element.
 * Must never be persisted as a permanent cross-session identity.
 */
export interface NodeRef {
  readonly key: string;
  readonly driverRef: string;
}

/**
 * Type of gate blocking automated interaction.
 */
export type GateType =
  | "login"
  | "otp"
  | "captcha"
  | "consent"
  | "payment"
  | "custom";

/**
 * Form field metadata for automated form filling.
 */
export interface FormField {
  readonly name: string;
  readonly type: string; // text, email, password, tel, select, checkbox, radio, textarea, etc.
  readonly tag: string;
  readonly required: boolean;
  readonly placeholder?: string;
  readonly autocomplete?: string;
  readonly options?: readonly { value: string; label: string }[]; // for select
}

/**
 * Form metadata for automated form submission.
 */
export interface FormMetadata {
  readonly action: string;
  readonly method: string;
  readonly fields: readonly FormField[];
  readonly submitButtonKey?: string; // key of the submit button within the form
}

/**
 * Platform-neutral UI element contract shared between adapters and the brain.
 * Intentionally excludes unrestricted driver-specific property bags.
 */
export interface UniversalNode {
  readonly key: string;
  readonly role: string;
  readonly name: string;
  readonly context: string;

  readonly testId?: string;
  readonly elementId?: string;
  readonly title?: string;
  readonly tooltip?: string;
  readonly destination?: string;
  readonly value?: string;
  /** Closed-set UI state flags, never arbitrary attribute values. */
  readonly stateMarkers?: readonly string[];
  readonly ordinal?: number;

  /**
   * HTML `name` attribute for form fields (input, select, textarea).
   * Used to correlate form fields with form metadata for automated filling.
   */
  readonly htmlName?: string;

  /**
   * HTML `<input type="...">` when applicable (e.g. "email", "password", "submit").
   */
  readonly inputType?: string;

  /**
   * Key of the parent form when this control belongs to a discovered `<form>`.
   */
  readonly ownedByFormKey?: string;

  readonly bounds?: Bounds;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly interactive: boolean;

  readonly supportedActions: readonly string[];
  readonly identityConfidence: IdentityConfidence;
  readonly discoverySources: readonly DiscoverySource[];

  /**
   * True if the original discovery layer indicated weak identity (e.g., missing stable ID/name).
   * Used to prevent confidence upgrades from other discovery sources.
   */
  readonly weakIdentityHint?: boolean;

  /**
   * Whether this element is gated (requires human input to proceed).
   * When true, the crawler will pause and request user input via dashboard.
   */
  readonly gated?: boolean;

  /**
   * Type of gate, used for UI presentation and safety policy.
   */
  readonly gateType?: GateType;

  /**
   * Additional context about the gate (e.g., form field labels, OTP length, captcha provider).
   * Used to generate appropriate input fields in the dashboard.
   */
  readonly gateContext?: Readonly<Record<string, unknown>>;

  // Form-specific metadata (for form elements)
  readonly formMetadata?: FormMetadata;

  readonly children: readonly UniversalNode[];
  readonly ref: NodeRef;
}
