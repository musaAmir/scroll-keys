let settings = { ...DEFAULT_SETTINGS };

// Track the current smooth scroll animation so we can cancel it
let currentAnimation = null;
const INTERACTIVE_ROLES = new Set([
  'button',
  'checkbox',
  'combobox',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'textbox'
]);

// Load settings from storage
chrome.storage.sync.get(DEFAULT_SETTINGS, (result) => {
  if (chrome.runtime.lastError) {
    return;
  }

  settings = sanitizeSettings(result);
});

// Listen for settings updates
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'sync') {
    const updatedSettings = { ...settings };
    for (const key in changes) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
        updatedSettings[key] = changes[key].newValue;
      }
    }
    settings = sanitizeSettings(updatedSettings);
  }
});

// Easing function for smooth scrolling (ease-out quad)
function easeOutQuad(t) {
  return t * (2 - t);
}

function getElementFromNode(node) {
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) {
    return node;
  }

  return node.parentElement || null;
}

function getParentElement(element) {
  if (!element) return null;
  if (element.parentElement) {
    return element.parentElement;
  }

  const root = element.getRootNode ? element.getRootNode() : null;
  if (root instanceof ShadowRoot) {
    return root.host;
  }

  return null;
}

function getActiveElement(root = document) {
  let activeElement = root.activeElement || null;

  while (activeElement && activeElement.shadowRoot && activeElement.shadowRoot.activeElement) {
    activeElement = activeElement.shadowRoot.activeElement;
  }

  return activeElement;
}

function isScrollContainer(el) {
  const overflowY = window.getComputedStyle(el).overflowY;
  return (
    (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
    el.scrollHeight > el.clientHeight + 1
  );
}

// direction: 1 = down, -1 = up. scrollTop can be fractional on zoomed pages.
function canScrollInDirection(el, direction) {
  return direction > 0
    ? el.scrollTop + el.clientHeight < el.scrollHeight - 1
    : el.scrollTop > 0;
}

// Whether a panel asks the browser not to pass scrolling on to what is behind it.
function containsOverscroll(el) {
  const value = window.getComputedStyle(el).overscrollBehaviorY;
  return value === 'contain' || value === 'none';
}

// Many apps lock the page with overflow: hidden and scroll an inner panel instead.
// The window takes its overflow from <html>, or from <body> when <html> leaves it visible.
function isPageLocked() {
  const rootOverflow = window.getComputedStyle(document.documentElement).overflowY;
  const pageOverflow =
    rootOverflow === 'visible' && document.body
      ? window.getComputedStyle(document.body).overflowY
      : rootOverflow;
  return pageOverflow === 'hidden' || pageOverflow === 'clip';
}

// The scrollable panel in the middle of the window, looking inside open shadow roots too.
function getCentralScrollContainer() {
  const x = window.innerWidth / 2;
  const y = window.innerHeight / 2;
  let el = document.elementFromPoint(x, y);

  while (el && el.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }

  while (el && el !== document.body && el !== document.documentElement) {
    if (isScrollContainer(el)) return el;
    el = getParentElement(el);
  }

  // With overflow set on <html>, <body> can be a scrollable panel of its own.
  const { body, documentElement } = document;
  if (
    body &&
    body !== document.scrollingElement &&
    window.getComputedStyle(documentElement).overflowY !== 'visible' &&
    isScrollContainer(body)
  ) {
    return body;
  }

  return null;
}

// Find the appropriate element to scroll.
// Prefer the nearest scrollable ancestor of the event target that still has room in this
// direction, then the page, then the main panel of apps where the page itself never scrolls.
function getScrollTarget(startElement, direction) {
  let el = getElementFromNode(startElement);

  while (el && el !== document.body && el !== document.documentElement) {
    if (isScrollContainer(el) && (canScrollInDirection(el, direction) || containsOverscroll(el))) {
      return el;
    }

    el = getParentElement(el);
  }

  const scrollingElement = document.scrollingElement || document.documentElement || document.body;
  const pageOverflows =
    scrollingElement && scrollingElement.scrollHeight > scrollingElement.clientHeight + 1;
  if (pageOverflows && !isPageLocked()) {
    return scrollingElement;
  }

  const panel = getCentralScrollContainer();
  if (panel) {
    return panel;
  }

  // Fall back to window – some environments expose scroll only there.
  return pageOverflows ? scrollingElement : window;
}

// Jump straight to a position. 'instant' overrides scroll-behavior: smooth in the page's CSS,
// which would otherwise start a new browser animation on every frame of ours.
function setScrollPosition(target, top) {
  target.scrollTo({ top, behavior: 'instant' });
}

function getScrollPosition(target) {
  if (target !== window) return target.scrollTop;

  return (
    window.scrollY ||
    window.pageYOffset ||
    document.documentElement.scrollTop ||
    document.body.scrollTop ||
    0
  );
}

// Smoothly scroll a target by the given distance over the given duration.
// Works for both window and scrollable elements, and does not try to "guess"
// when we've hit the bottom – it just runs the animation for the duration.
function smoothScrollBy(target, distance, duration) {
  if (currentAnimation !== null) {
    cancelAnimationFrame(currentAnimation);
    currentAnimation = null;
  }

  const start = getScrollPosition(target);

  const startTime = performance.now();

  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = easeOutQuad(progress);
    const next = start + distance * eased;

    setScrollPosition(target, next);

    if (progress < 1) {
      currentAnimation = requestAnimationFrame(step);
    } else {
      currentAnimation = null;
    }
  }

  currentAnimation = requestAnimationFrame(step);
}

// Check whether keyboard input should remain under the page's control.
function isInteractiveElement(element) {
  if (document.designMode === 'on') {
    return true;
  }

  let currentElement = getElementFromNode(element);

  while (currentElement) {
    const tagName = currentElement.tagName ? currentElement.tagName.toLowerCase() : '';

    if (tagName === 'textarea' || tagName === 'select' || tagName === 'button' || tagName === 'summary') {
      return true;
    }

    if (tagName === 'input') {
      const inputType = (currentElement.type || 'text').toLowerCase();
      if (inputType !== 'hidden') {
        return true;
      }
    }

    if (currentElement.isContentEditable) {
      return true;
    }

    const roleAttribute = currentElement.getAttribute ? currentElement.getAttribute('role') : '';
    const role = roleAttribute ? roleAttribute.trim().split(/\s+/)[0].toLowerCase() : '';
    if (INTERACTIVE_ROLES.has(role)) {
      return true;
    }

    currentElement = getParentElement(currentElement);
  }

  return false;
}

// Handle keyboard events
document.addEventListener(
  'keydown',
  (event) => {
    const eventOrigin = event.composedPath ? event.composedPath()[0] : event.target;

    // Don't trigger while the user is interacting with a form control or editor.
    // Check both event.target and the currently focused element (activeElement)
    // because some sites wrap inputs in containers that receive the event first
    if (isInteractiveElement(eventOrigin) || isInteractiveElement(getActiveElement())) {
      return;
    }

    const pressedKey = normalizeKey(event.key);
    const scrollDownKey = normalizeKey(settings.scrollDownKey);
    const scrollUpKey = normalizeKey(settings.scrollUpKey);

    // Check if this is a scroll key
    const isScrollDown = pressedKey === scrollDownKey;
    const isScrollUp = pressedKey === scrollUpKey;

    if (!isScrollDown && !isScrollUp) {
      return;
    }

    const modifierState = {
      shift: event.shiftKey,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      meta: event.metaKey
    };
    const accelerationModifier = settings.enableAcceleration ? settings.accelerationModifier : null;
    const isAccelerationActive = accelerationModifier ? Boolean(modifierState[accelerationModifier]) : false;
    const hasOtherModifiers = Object.entries(modifierState).some(
      ([modifier, isPressed]) => isPressed && modifier !== accelerationModifier
    );

    // Don't trigger if other modifier keys are pressed (to avoid conflicts with browser shortcuts)
    if (hasOtherModifiers) {
      return;
    }

    // Prevent default behavior and stop all event propagation immediately
    event.preventDefault();
    event.stopImmediatePropagation();

    // Calculate scroll amount with acceleration if active
    const scrollMultiplier = isAccelerationActive ? settings.accelerationMultiplier : 1;
    const scrollDistance = settings.scrollAmount * scrollMultiplier;

    // Determine scroll direction
    const direction = isScrollDown ? 1 : -1;
    const finalDistance = scrollDistance * direction;

    const target = getScrollTarget(eventOrigin, direction);

    // Use custom smooth scroll or instant scroll based on settings
    if (settings.smoothScroll) {
      smoothScrollBy(target, finalDistance, settings.scrollDuration);
    } else {
      setScrollPosition(target, getScrollPosition(target) + finalDistance);
    }
  },
  true
); // Use capture phase to ensure we get the event first
