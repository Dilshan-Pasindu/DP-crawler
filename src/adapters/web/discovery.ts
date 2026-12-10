/// <reference lib="dom" />
import type { Page } from "./cdp/types.js";
import { fingerprintState } from "../../brain/discovery.js";
import { buildElementKey, normalizeName } from "../../brain/identity.js";
import {
  fetchAccessibilityTree,
  convertAXTreeToNodes,
  mergeAccessibilityWithDOM,
  checkAccessibilitySupport,
} from "./cdp-accessibility.js";
import type {
  Bounds,
  IdentityConfidence,
  ScrollDiscoveryState,
  StateSnapshot,
  UniversalNode,
} from "../../model/index.js";

interface RawDomElement {
  readonly tag: string;
  readonly role: string;
  readonly name: string;
  readonly context: string;
  readonly testId?: string;
  readonly elementId?: string;
  readonly title?: string;
  readonly tooltip?: string;
  readonly destination?: string;
  readonly value?: string;
  readonly stateMarkers?: readonly string[];
  readonly inputType?: string;
  readonly bounds?: Bounds;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly interactive: boolean;
  readonly supportedActions: string[];
  readonly weakIdentityHint: boolean;
  readonly driverSelector: string;
  // HTML name attribute for form fields (input, select, textarea)
  readonly htmlName?: string;
  // Form-specific fields
  readonly isForm?: boolean;
  readonly formFields?: readonly {
    name: string;
    label: string;
    type: string;
    tag: string;
    required: boolean;
    placeholder: string;
    autocomplete: string;
  }[];
  readonly formAction?: string;
  readonly formMethod?: string;
  readonly parentFormContext?: string;
  readonly gated?: boolean;
  readonly gateType?: "login" | "otp" | "captcha" | "consent" | "payment" | "custom";
  readonly gateContext?: Readonly<Record<string, unknown>>;
}

const EXTRACT_ELEMENTS_SCRIPT = `(() => {
  const selector = [
    'button',
    'a[href]',
    'input:not([type="hidden"])',
    'select',
    'textarea',
    '[role="button"]',
    '[role="link"]',
    '[role="menuitem"]',
    '[role="tab"]',
    '[role="checkbox"]',
    '[role="switch"]',
    '[aria-expanded]',
    '[data-testid]',
    'form'
  ].join(',');

  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const getContext = (el) => {
    const landmark = el.closest('main, nav, header, footer, form, dialog, [role="dialog"], [role="menu"], section');
    const path = window.location.protocol === 'data:' ? 'data:document' : (window.location.pathname || '/');
    if (!landmark) return path;
    const lmId = landmark.getAttribute('data-testid') || landmark.id || landmark.getAttribute('aria-label') || landmark.tagName.toLowerCase();
    return path + '#' + lmId;
  };

  const getLabelledBy = (el) => {
    const ids = el.getAttribute('aria-labelledby');
    if (!ids) return '';
    return ids.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
  };

  const getAccessibleName = (el) => {
    const aria = el.getAttribute('aria-label') || getLabelledBy(el);
    if (aria && aria.trim()) return aria.trim();
    if (el.id) {
      const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (label && label.textContent?.trim()) return label.textContent.trim();
    }
    const implicitLabel = el.closest('label');
    if (implicitLabel?.textContent?.trim()) return implicitLabel.textContent.trim();
    const text = (el.textContent || '').trim();
    if (text) return text;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      // A mutable (possibly secret) input value must never become its identity.
      return (el.placeholder || el.getAttribute('name') || '').trim();
    }
    return (el.getAttribute('title') || '').trim();
  };

  const inferRole = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a') return 'link';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
      return 'textbox';
    }
    if (tag === 'form') return 'form';
    return tag;
  };

  const getFormFields = (form) => {
    const fields = form.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="textbox"], [role="combobox"], [role="checkbox"], [role="switch"]');
    return Array.from(fields).map(field => {
      const tag = field.tagName.toLowerCase();
      let fieldType = 'text';
      if (tag === 'input') {
        fieldType = (field.getAttribute('type') || 'text').toLowerCase();
      } else if (tag === 'select') {
        fieldType = 'select';
      } else if (tag === 'textarea') {
        fieldType = 'textarea';
      }
      // Human-friendly label
      let labelText = '';
      if (field.id) {
        const label = document.querySelector('label[for="' + CSS.escape(field.id) + '"]');
        if (label && label.textContent?.trim()) labelText = label.textContent.trim();
      }
      if (!labelText) {
        const aria = field.getAttribute('aria-label');
        if (aria && aria.trim()) labelText = aria.trim();
      }
      if (!labelText) {
        const labelledBy = field.getAttribute('aria-labelledby');
        if (labelledBy) {
          const t = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
          if (t) labelText = t;
        }
      }
      if (!labelText) {
        labelText = (field.placeholder || field.getAttribute('name') || field.id || fieldType).trim();
      }

      // Priority for form field name: HTML name attr > id > label text > placeholder
      const htmlName = field.getAttribute('name') || '';
      const name = htmlName || field.id || labelText;
      return {
        name,
        label: labelText || name,
        type: fieldType,
        tag,
        required: field.required || field.getAttribute('aria-required') === 'true',
        placeholder: field.placeholder || '',
        autocomplete: field.getAttribute('autocomplete') || '',
      };
    });
  };

  const classifyGateFromFields = (fields, textHint, containerEl) => {
    const fieldTypes = fields.map((f) => (f.type || '').toLowerCase());
    const fieldText = fields
      .map((f) => [f.name, f.label, f.placeholder, f.autocomplete].join(' '))
      .join(' ')
      .toLowerCase();
    const combined = (fieldText + ' ' + (textHint || '')).toLowerCase();

    const hasCaptchaDom = Boolean(
      containerEl?.querySelector?.('[class*="captcha" i], [id*="captcha" i], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]')
    );
    if (hasCaptchaDom || /\\b(captcha|recaptcha|hcaptcha|turnstile)\\b/i.test(combined)) {
      return 'captcha';
    }
    if (
      fields.some((f) => (f.autocomplete || '').toLowerCase() === 'one-time-code') ||
      /\\b(otp|2fa|mfa|verification[\\s_-]*code|passcode)\\b/i.test(combined)
    ) {
      return 'otp';
    }
    if (
      fields.some((f) => (f.autocomplete || '').toLowerCase().startsWith('cc-')) ||
      /\\b(card[\\s_-]*number|cvv|cvc|credit[\\s_-]*card|cardholder)\\b/i.test(combined)
    ) {
      return 'payment';
    }
    if (
      fieldTypes.includes('password') ||
      (/\\b(sign\\s*in|log\\s*in|login|authenticate)\\b/i.test(combined) &&
        !/\\b(sign\\s*out|logout)\\b/i.test(combined) &&
        fields.length > 0)
    ) {
      return 'login';
    }
    if (
      fields.some((f) => f.type === 'checkbox' && f.required) &&
      /\\b(consent|terms|privacy|agree)\\b/i.test(combined)
    ) {
      return 'consent';
    }
    return null;
  };

  const buildFallbackSelector = (el) => {
    if (el.getAttribute('data-testid')) {
      return '[data-testid="' + CSS.escape(el.getAttribute('data-testid')) + '"]';
    }
    if (el.id) {
      return '#' + CSS.escape(el.id);
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === Node.ELEMENT_NODE && parts.length < 4) {
      const tag = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const sameTagSiblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
      const index = sameTagSiblings.indexOf(cur) + 1;
      parts.unshift(sameTagSiblings.length > 1 ? tag + ':nth-of-type(' + index + ')' : tag);
      cur = parent;
    }
    return parts.join(' > ');
  };

  const pageStandaloneAuthInputs = Array.from(
    document.querySelectorAll('input:not([type="hidden"]), select, textarea')
  ).filter((inp) => !inp.closest('form'));
  const hasPagePasswordInput = pageStandaloneAuthInputs.some(
    (inp) => (inp.getAttribute('type') || '').toLowerCase() === 'password'
  );
  const standaloneFields = pageStandaloneAuthInputs.map((field) => {
    const tag = field.tagName.toLowerCase();
    const fieldType = tag === 'input' ? (field.getAttribute('type') || 'text').toLowerCase() : tag;
    let labelText = '';
    if (field.id) {
      const label = document.querySelector('label[for="' + CSS.escape(field.id) + '"]');
      if (label && label.textContent?.trim()) labelText = label.textContent.trim();
    }
    if (!labelText) labelText = (field.getAttribute('aria-label') || field.placeholder || field.getAttribute('name') || field.id || fieldType).trim();
    const name = field.getAttribute('name') || field.id || labelText;
    return {
      name,
      label: labelText || name,
      type: fieldType,
      tag,
      required: field.required || field.getAttribute('aria-required') === 'true',
      placeholder: field.placeholder || '',
      autocomplete: field.getAttribute('autocomplete') || '',
    };
  });

  const elements = Array.from(document.querySelectorAll(selector));
  return elements.map((el) => {
    const tag = el.tagName.toLowerCase();
    const role = inferRole(el);
    const name = getAccessibleName(el);
    const testId = el.getAttribute('data-testid') || undefined;
    const elementId = el.id || undefined;
    const title = el.getAttribute('title') || undefined;
    const tooltip = el.getAttribute('aria-description') || el.getAttribute('data-tooltip') || title;
    const destination = el.getAttribute('href') || el.getAttribute('formaction') || undefined;
    const rect = el.getBoundingClientRect();
    const visible = isVisible(el);
    const enabled = !(el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true');
    const stateMarkers = ['selected', 'expanded', 'checked', 'pressed'].flatMap((state) => {
      const value = el.getAttribute('aria-' + state);
      return value === 'true' || value === 'false' ? [state + ':' + value] : [];
    });
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio') && !el.hasAttribute('aria-checked')) {
      stateMarkers.push('checked:' + String(Boolean(el.checked)));
    }
    const supportedActions = ['focus'];
    if (role === 'textbox' && tag !== 'button') {
      supportedActions.unshift('setValue');
    } else if (role === 'combobox') {
      supportedActions.unshift('select');
    } else if (role === 'checkbox' || role === 'switch') {
      supportedActions.unshift('toggle');
    } else if (el.hasAttribute('aria-expanded')) {
      supportedActions.unshift(el.getAttribute('aria-expanded') === 'true' ? 'collapse' : 'expand', 'invoke');
    } else {
      supportedActions.unshift('invoke');
    }

    const parentForm = tag !== 'form' ? el.closest('form') : null;
    const parentFormContext = parentForm ? getContext(parentForm) : undefined;

    const weakIdentityHint =
      tag === 'form'
        ? false
        : el.hasAttribute('data-low-confidence') ||
          (!testId && !elementId && (!name || name.length <= 1 || /^item\\s*\\d+$/i.test(name)));

    const base = {
      tag,
      role,
      name,
      context: getContext(el),
      testId,
      elementId,
      title,
      tooltip,
      destination,
      value: 'value' in el && typeof el.value === 'string' ? el.value : undefined,
      stateMarkers,
      inputType: tag === 'input' ? (el.getAttribute('type') || 'text') : undefined,
      bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      visible,
      enabled,
      interactive: true,
      supportedActions,
      weakIdentityHint,
      driverSelector: buildFallbackSelector(el),
      // HTML name attribute for form fields
      htmlName: (tag === 'input' || tag === 'select' || tag === 'textarea') ? (el.getAttribute('name') || undefined) : undefined,
      parentFormContext,
    };

    // Add form-specific data for form elements
    if (tag === 'form') {
      const formFields = getFormFields(el);
      const authGate = classifyGateFromFields(formFields, name, el);
      const hasSubmitCtrl = Boolean(el.querySelector('button[type="submit"], button:not([type]), input[type="submit"]'));
      const isSearchOnly =
        el.getAttribute('role') === 'search' ||
        (formFields.length === 1 && formFields[0]?.type === 'search');
      const shouldGate = Boolean(authGate) || (!isSearchOnly && formFields.length > 0 && hasSubmitCtrl);
      const gateType = authGate ?? (shouldGate ? 'custom' : undefined);
      return {
        ...base,
        isForm: true,
        formFields,
        formAction: el.getAttribute('action') || '',
        formMethod: el.getAttribute('method') || 'get',
        supportedActions: [...base.supportedActions, 'fillForm'],
        ...(shouldGate && gateType
          ? {
              gated: true,
              gateType,
              gateContext: {
                fields: formFields.map((f) => ({
                  name: f.name,
                  label: f.label,
                  type: f.type === 'textarea' || f.type === 'search' || f.type === 'url' ? 'text' : (['text', 'password', 'email', 'tel', 'select', 'checkbox', 'hidden'].includes(f.type) ? f.type : 'text'),
                  required: f.required,
                  placeholder: f.placeholder || undefined,
                  sensitive: f.type === 'password',
                  autocomplete: f.autocomplete || undefined,
                })),
              },
            }
          : {}),
      };
    }

    // Standalone login/auth button outside <form> (e.g. React SPA div-based login form)
    if (!parentForm && (role === 'button' || tag === 'button') && hasPagePasswordInput) {
      const isAuthBtn = /\\b(sign\\s*in|log\\s*in|login|submit|continue)\\b/i.test(name) && !/\\b(sign\\s*out|logout)\\b/i.test(name);
      if (isAuthBtn && standaloneFields.length > 0) {
        return {
          ...base,
          gated: true,
          gateType: 'login',
          gateContext: {
            fields: standaloneFields.map((f) => ({
              name: f.name,
              label: f.label,
              type: ['text', 'password', 'email', 'tel', 'select', 'checkbox', 'hidden'].includes(f.type) ? f.type : 'text',
              required: f.required,
              placeholder: f.placeholder || undefined,
              sensitive: f.type === 'password',
              autocomplete: f.autocomplete || undefined,
            })),
          },
        };
      }
    }

    return base;
  });
})()`;

function mapRawElementsToNodes(rawElements: readonly RawDomElement[]): UniversalNode[] {
  const duplicateTracker = new Map<string, number>();

  // First pass: collect forms to associate fields with submit buttons & owned keys
  const formKeyByContext = new Map<string, string>();
  const formPreCountTracker = new Map<string, number>();
  for (const raw of rawElements) {
    const baseSig = `${normalizeName(raw.role)}|${normalizeName(raw.name)}|${normalizeName(raw.context)}`;
    const hasUniqueId =
      (raw.testId !== undefined && raw.testId.length > 0) ||
      (raw.elementId !== undefined && raw.elementId.length > 0);
    const count = (formPreCountTracker.get(baseSig) ?? 0) + 1;
    formPreCountTracker.set(baseSig, count);
    if (raw.isForm === true) {
      const ordinal = !hasUniqueId && count > 1 ? count : undefined;
      const fKey = buildElementKey({
        role: raw.role,
        name: raw.name,
        context: raw.context,
        ...(raw.testId !== undefined ? { testId: raw.testId } : {}),
        ...(raw.elementId !== undefined ? { elementId: raw.elementId } : {}),
        ...(ordinal !== undefined ? { ordinal } : {}),
      });
      formKeyByContext.set(raw.context, fKey);
    }
  }

  return rawElements.map((raw) => {
    const baseSig = `${normalizeName(raw.role)}|${normalizeName(raw.name)}|${normalizeName(raw.context)}`;
    const hasUniqueId =
      (raw.testId !== undefined && raw.testId.length > 0) ||
      (raw.elementId !== undefined && raw.elementId.length > 0);
    const count = (duplicateTracker.get(baseSig) ?? 0) + 1;
    duplicateTracker.set(baseSig, count);

    const ordinal = !hasUniqueId && count > 1 ? count : undefined;
    const key = buildElementKey({
      role: raw.role,
      name: raw.name,
      context: raw.context,
      ...(raw.testId !== undefined ? { testId: raw.testId } : {}),
      ...(raw.elementId !== undefined ? { elementId: raw.elementId } : {}),
      ...(ordinal !== undefined ? { ordinal } : {}),
    });

    const identityConfidence: IdentityConfidence =
      raw.weakIdentityHint
        ? "LOW"
        : hasUniqueId
          ? "HIGH"
          : raw.name.trim().length > 0
            ? "MEDIUM"
            : "LOW";

    // Build form metadata for form elements
    let formMetadata: UniversalNode["formMetadata"] = undefined;
    if (raw.isForm && raw.formFields) {
      // Find submit button owned by THIS form first; fallback to same base context
      const formBaseContext = raw.context.split('#')[0];
      const isSubmitButton = (r: RawDomElement) => {
        const isSubmitLike =
          r.inputType === 'submit' ||
          /\b(submit|sign\s*in|log\s*in|login|register|create|launch|continue|save|verify)\b/i.test(r.name);
        return (r.role === 'button' || r.tag === 'button') && isSubmitLike;
      };
      const submitButton =
        rawElements.find((r) => r.parentFormContext === raw.context && isSubmitButton(r)) ??
        rawElements.find((r) => r.parentFormContext === raw.context && (r.role === 'button' || r.tag === 'button')) ??
        rawElements.find((r) => r.context.split('#')[0] === formBaseContext && isSubmitButton(r));
      const submitButtonKey = submitButton
        ? buildElementKey({
            role: submitButton.role,
            name: submitButton.name,
            context: submitButton.context,
            ...(submitButton.testId !== undefined ? { testId: submitButton.testId } : {}),
            ...(submitButton.elementId !== undefined ? { elementId: submitButton.elementId } : {}),
          })
        : undefined;
      formMetadata = {
        action: raw.formAction ?? '',
        method: raw.formMethod ?? 'get',
        fields: raw.formFields.map(f => ({
          name: f.name,
          type: f.type,
          tag: f.tag,
          required: f.required,
          placeholder: f.placeholder,
          autocomplete: f.autocomplete,
        })),
        ...(submitButtonKey !== undefined ? { submitButtonKey } : {}),
      };
    }

    return {
      key,
      role: raw.role,
      name: raw.name,
      context: raw.context,
      ...(raw.testId !== undefined ? { testId: raw.testId } : {}),
      ...(raw.elementId !== undefined ? { elementId: raw.elementId } : {}),
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      ...(raw.tooltip !== undefined ? { tooltip: raw.tooltip } : {}),
      ...(raw.destination !== undefined ? { destination: raw.destination } : {}),
      ...(raw.value !== undefined ? { value: raw.value } : {}),
      ...(raw.stateMarkers !== undefined ? { stateMarkers: raw.stateMarkers } : {}),
      ...(ordinal !== undefined ? { ordinal } : {}),
      ...(raw.bounds !== undefined ? { bounds: raw.bounds } : {}),
      ...(raw.htmlName !== undefined ? { htmlName: raw.htmlName } : {}),
      ...(raw.inputType !== undefined ? { inputType: raw.inputType } : {}),
      ...(raw.parentFormContext !== undefined && formKeyByContext.get(raw.parentFormContext) !== undefined
        ? { ownedByFormKey: formKeyByContext.get(raw.parentFormContext) }
        : {}),
      visible: raw.visible,
      enabled: raw.enabled,
      interactive: raw.interactive,
      supportedActions: raw.supportedActions,
      identityConfidence,
      discoverySources: ["dom"],
      ...(raw.weakIdentityHint ? { weakIdentityHint: true } : {}),
      ...(raw.gated ? { gated: true } : {}),
      ...(raw.gateType !== undefined ? { gateType: raw.gateType } : {}),
      ...(raw.gateContext !== undefined ? { gateContext: raw.gateContext } : {}),
      ...(formMetadata !== undefined ? { formMetadata } : {}),
      children: [],
      ref: {
        key,
        driverRef: raw.driverSelector,
      },
    };
  });
}

export async function extractCurrentNodes(page: Page): Promise<UniversalNode[]> {
  const raw = (await page.evaluate(EXTRACT_ELEMENTS_SCRIPT)) as RawDomElement[];
  return mapRawElementsToNodes(raw);
}

/**
 * Discovers DOM/ARIA nodes on the current page and performs bounded scrolling
 * when scrollable overflow exists, recording ScrollDiscoveryState accurately.
 * Also fetches and merges CDP Accessibility tree for enhanced semantic discovery.
 */
export async function discoverWebSnapshot(
  page: Page,
  options?: { readonly maxScrollAttempts?: number; readonly maxNoNewStreak?: number },
): Promise<StateSnapshot> {
  const maxScrollAttempts = options?.maxScrollAttempts ?? 4;
  const maxNoNewStreak = options?.maxNoNewStreak ?? 2;
  const location = page.url();

  // 1. Extract DOM nodes (wait briefly if page is still hydrating and has 0 nodes)
  let initialNodes = await extractCurrentNodes(page);
  if (initialNodes.length === 0) {
    const settleDeadline = Date.now() + 600;
    while (Date.now() < settleDeadline) {
      await page.waitForTimeout(100);
      initialNodes = await extractCurrentNodes(page);
      if (initialNodes.length > 0) break;
    }
  }

  // 2. Fetch and merge Accessibility tree (if supported)
  const hasAccessibility = await checkAccessibilitySupport(page);
  let mergedNodes = initialNodes;
  if (hasAccessibility) {
    const axTree = await fetchAccessibilityTree(page);
    if (axTree) {
      const axNodes = convertAXTreeToNodes(axTree, initialNodes);
      mergedNodes = mergeAccessibilityWithDOM(initialNodes, axNodes);
    }
  }

  const byKey = new Map<string, UniversalNode>();
  for (const node of mergedNodes) {
    byKey.set(node.key, node);
  }

  const canScroll = await page.evaluate(
    "document.documentElement.scrollHeight > window.innerHeight + 20",
  );

  let scrollState: ScrollDiscoveryState = {
    containerId: "window",
    scrollAttempts: 0,
    newNodeCount: 0,
    lastStateFingerprint: fingerprintState(location, [...byKey.values()]),
    scrollLimitReached: false,
    noNewNodesStreak: 0,
  };

  if (canScroll) {
    let attempts = 0;
    let streak = 0;
    let totalNew = 0;
    let lastFp = scrollState.lastStateFingerprint;
    let limitReached = false;

    while (attempts < maxScrollAttempts) {
      attempts += 1;
      await page.evaluate("window.scrollBy(0, Math.max(300, window.innerHeight * 0.8))");
      await page.waitForTimeout(80);

      const stepNodes = await extractCurrentNodes(page);

      // Also fetch accessibility for scrolled content
      let stepMerged = stepNodes;
      if (hasAccessibility) {
        const axTree = await fetchAccessibilityTree(page);
        if (axTree) {
          const axNodes = convertAXTreeToNodes(axTree, stepNodes);
          stepMerged = mergeAccessibilityWithDOM(stepNodes, axNodes);
        }
      }

      let newlyAdded = 0;
      for (const n of stepMerged) {
        if (!byKey.has(n.key)) {
          byKey.set(n.key, n);
          newlyAdded += 1;
        }
      }
      totalNew += newlyAdded;
      const fp = fingerprintState(location, [...byKey.values()]);

      if (newlyAdded === 0 || fp === lastFp) {
        streak += 1;
      } else {
        streak = 0;
      }
      lastFp = fp;

      if (streak >= maxNoNewStreak) {
        break;
      }
      if (attempts === maxScrollAttempts && newlyAdded > 0) {
        limitReached = true;
      }
    }

    await page.evaluate("window.scrollTo(0, 0)").catch(() => {});
    scrollState = {
      containerId: "window",
      scrollAttempts: attempts,
      newNodeCount: totalNew,
      lastStateFingerprint: lastFp,
      scrollLimitReached: limitReached,
      noNewNodesStreak: streak,
    };
  }

  const nodes = [...byKey.values()];
  return {
    location,
    stateHash: fingerprintState(location, nodes),
    nodes,
    scrollLimitReached: scrollState.scrollLimitReached,
    scrollStates: [scrollState],
  };
}
