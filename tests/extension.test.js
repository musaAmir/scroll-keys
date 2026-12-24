const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const defaultsSource = fs.readFileSync(path.join(root, 'defaults.js'), 'utf8');
const context = vm.createContext({ Set });

vm.runInContext(
  `${defaultsSource}\nthis.api = { DEFAULT_SETTINGS, normalizeKey, isSupportedScrollKey, sanitizeSettings };`,
  context
);

const { DEFAULT_SETTINGS, normalizeKey, isSupportedScrollKey, sanitizeSettings } = context.api;

assert.equal(normalizeKey('↑'), 'arrowup');
assert.equal(normalizeKey('Spacebar'), 'space');
assert.equal(normalizeKey('J'), 'j');
assert.equal(isSupportedScrollKey('j'), true);
assert.equal(isSupportedScrollKey('ArrowDown'), true);
assert.equal(isSupportedScrollKey('Enter'), false);

const valid = sanitizeSettings({
  scrollDownKey: 's',
  scrollUpKey: 'w',
  scrollAmount: 250,
  smoothScroll: false,
  scrollDuration: 300,
  enableAcceleration: false,
  accelerationModifier: 'alt',
  accelerationMultiplier: 4
});
assert.deepEqual(JSON.parse(JSON.stringify(valid)), {
  scrollDownKey: 's',
  scrollUpKey: 'w',
  scrollAmount: 250,
  smoothScroll: false,
  scrollDuration: 300,
  enableAcceleration: false,
  accelerationModifier: 'alt',
  accelerationMultiplier: 4
});

const invalid = sanitizeSettings({
  scrollDownKey: 'j',
  scrollUpKey: 'J',
  scrollAmount: Infinity,
  smoothScroll: 'yes',
  scrollDuration: 0,
  accelerationModifier: 'super',
  accelerationMultiplier: 100
});
assert.deepEqual(JSON.parse(JSON.stringify(invalid)), JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));

let keydownHandler;
function scrollTo({ top, behavior }) {
  // Anything but 'instant' lets the page's scroll-behavior: smooth fight our own animation.
  assert.equal(behavior, 'instant');
  this.scrollTop = Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight));
}
const scrollingElement = {
  nodeType: 1,
  tagName: 'HTML',
  parentElement: null,
  scrollHeight: 2000,
  clientHeight: 800,
  scrollTop: 0,
  scrollTo,
  overflowY: 'visible',
  getAttribute: () => null,
  getRootNode: () => null
};
const pageBody = {
  nodeType: 1,
  tagName: 'BODY',
  parentElement: scrollingElement,
  isContentEditable: false,
  overflowY: 'visible',
  scrollTop: 0,
  scrollHeight: 800,
  clientHeight: 800,
  scrollTo,
  getAttribute: () => null,
  getRootNode: () => null
};
let elementInTheMiddle = null;
const pageDocument = {
  activeElement: null,
  body: pageBody,
  elementFromPoint: () => elementInTheMiddle,
  documentElement: scrollingElement,
  scrollingElement,
  designMode: 'off',
  addEventListener(type, handler) {
    if (type === 'keydown') keydownHandler = handler;
  }
};
const contentContext = vm.createContext({
  Set,
  Node: { ELEMENT_NODE: 1 },
  ShadowRoot: class ShadowRoot {},
  document: pageDocument,
  window: {
    innerWidth: 1200,
    innerHeight: 800,
    getComputedStyle: (element) => ({
      overflowY: element.overflowY || 'visible',
      overscrollBehaviorY: element.overscrollBehaviorY || 'auto'
    }),
    scrollTo: () => {}
  },
  chrome: {
    runtime: { lastError: null },
    storage: {
      sync: {
        get(defaults, callback) {
          callback({ ...defaults, smoothScroll: false });
        }
      },
      onChanged: { addListener: () => {} }
    }
  },
  performance: { now: () => 0 },
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {}
});
vm.runInContext(`${defaultsSource}\n${fs.readFileSync(path.join(root, 'content.js'), 'utf8')}`, contentContext);

function createKeyEvent(target) {
  return {
    key: 'j',
    target,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    prevented: false,
    stopped: false,
    composedPath: () => [target],
    preventDefault() {
      this.prevented = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    }
  };
}

const button = {
  nodeType: 1,
  tagName: 'BUTTON',
  parentElement: null,
  isContentEditable: false,
  getAttribute: () => null,
  getRootNode: () => null
};
const buttonEvent = createKeyEvent(button);
keydownHandler(buttonEvent);
assert.equal(buttonEvent.prevented, false);

pageDocument.activeElement = pageBody;
const pageEvent = createKeyEvent(pageBody);
keydownHandler(pageEvent);
assert.equal(pageEvent.prevented, true);
assert.equal(pageEvent.stopped, true);
assert.equal(scrollingElement.scrollTop, 100);

function createPanel(properties = {}) {
  return {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: pageBody,
    isContentEditable: false,
    overflowY: 'auto',
    scrollTop: 0,
    scrollHeight: 500,
    clientHeight: 300,
    scrollTo,
    getAttribute: () => null,
    getRootNode: () => null,
    ...properties
  };
}

// A focused panel scrolls until its end, then the page takes over.
const panel = createPanel({ scrollTop: 150 });
keydownHandler(createKeyEvent(panel));
assert.equal(panel.scrollTop, 200);
assert.equal(scrollingElement.scrollTop, 100);
keydownHandler(createKeyEvent(panel));
assert.equal(panel.scrollTop, 200);
assert.equal(scrollingElement.scrollTop, 200);

// ...unless the panel asks to keep scrolling to itself, as many dialogs do.
const dialog = createPanel({ scrollTop: 200, overscrollBehaviorY: 'contain' });
keydownHandler(createKeyEvent(dialog));
assert.equal(scrollingElement.scrollTop, 200);

// Apps whose page never scrolls: use the panel in the middle of the window.
const mainPanel = createPanel({ scrollHeight: 5000 });
elementInTheMiddle = createPanel({ parentElement: mainPanel, overflowY: 'visible' });
keydownHandler(createKeyEvent(pageBody));
assert.equal(mainPanel.scrollTop, 0, 'a page that scrolls normally keeps priority');
assert.equal(scrollingElement.scrollTop, 300);

pageBody.overflowY = 'hidden';
keydownHandler(createKeyEvent(pageBody));
assert.equal(mainPanel.scrollTop, 100);
assert.equal(scrollingElement.scrollTop, 300, 'the locked page behind must not move');

pageBody.overflowY = 'visible';
scrollingElement.scrollHeight = 800;
keydownHandler(createKeyEvent(pageBody));
assert.equal(mainPanel.scrollTop, 200);

// <html> with overflow: hidden and a scrolling <body>
scrollingElement.overflowY = 'hidden';
pageBody.overflowY = 'auto';
pageBody.scrollHeight = 3000;
elementInTheMiddle = pageBody;
keydownHandler(createKeyEvent(pageBody));
assert.equal(pageBody.scrollTop, 100);

class MockElement {
  constructor() {
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.textContent = '';
    this.className = '';
    this.attributes = {};
    this.listeners = {};
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name)
    };
  }

  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }
}

const elementIds = [
  'scrollDownKey',
  'scrollUpKey',
  'scrollAmount',
  'smoothScroll',
  'scrollDuration',
  'scrollDurationSetting',
  'enableAcceleration',
  'accelerationModifier',
  'accelerationMultiplier',
  'accelerationSettings',
  'saveBtn',
  'resetBtn',
  'status'
];
const elements = Object.fromEntries(elementIds.map((id) => [id, new MockElement()]));
let savedSettings;
const optionsDocumentListeners = {};
const optionsContext = vm.createContext({
  Set,
  setTimeout: (callback) => callback(),
  clearTimeout: () => {},
  document: {
    activeElement: null,
    getElementById: (id) => elements[id],
    addEventListener: (type, handler) => {
      optionsDocumentListeners[type] = handler;
    }
  },
  chrome: {
    runtime: { lastError: null },
    storage: {
      sync: {
        get(defaults, callback) {
          callback(defaults);
        },
        set(values, callback) {
          savedSettings = { ...values };
          callback();
        }
      }
    }
  }
});
vm.runInContext(
  `${defaultsSource}\n${fs.readFileSync(path.join(root, 'options.js'), 'utf8')}`,
  optionsContext
);

assert.equal(elements.scrollDownKey.value, 'j');
assert.equal(elements.scrollUpKey.value, 'k');
assert.equal(elements.accelerationModifier.disabled, false);
assert.equal(elements.scrollDuration.disabled, false);

elements.smoothScroll.checked = false;
elements.smoothScroll.listeners.change();
elements.scrollDuration.value = '';
elements.enableAcceleration.checked = false;
elements.enableAcceleration.listeners.change();
elements.accelerationMultiplier.value = '';
elements.saveBtn.listeners.click();
assert.equal(savedSettings.scrollDuration, DEFAULT_SETTINGS.scrollDuration);
assert.equal(savedSettings.accelerationMultiplier, DEFAULT_SETTINGS.accelerationMultiplier);

const saveBeforeInvalidKey = savedSettings;
elements.scrollDownKey.value = 'Enter';
elements.saveBtn.listeners.click();
assert.equal(savedSettings, saveBeforeInvalidKey);
assert.match(elements.status.textContent, /single character/i);

// Enter on Reset must not save the form first.
elements.scrollDownKey.value = 's';
optionsContext.document.activeElement = elements.resetBtn;
optionsDocumentListeners.keydown({ key: 'Enter' });
assert.equal(savedSettings, saveBeforeInvalidKey);
optionsContext.document.activeElement = elements.scrollAmount;
optionsDocumentListeners.keydown({ key: 'Enter' });
assert.equal(savedSettings.scrollDownKey, 's');

console.log('All extension tests passed.');
