const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE_PATH = path.resolve(__dirname, '..', 'content.js');

const SUPPORTED_CLASSIFICATIONS = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'blunder',
  'miss'
];

function createContentHarness({
  width = 800,
  height = 800,
  orientation = 'white',
  hasBoard = true
} = {}) {
  const handlers = {};
  const allElements = [];
  const resizeObservers = [];
  const mutationObservers = [];
  const rafQueue = [];

  let currentBoard = null;

  function makeClassList(classes) {
    const set = new Set(classes);

    return {
      contains: cls => set.has(cls),
      add: cls => set.add(cls),
      remove: cls => set.delete(cls),
      toggle(cls, force) {
        const on = force === undefined ? !set.has(cls) : Boolean(force);
        if (on) set.add(cls);
        else set.delete(cls);
        return on;
      }
    };
  }

  function makeWrap(initialOrientation) {
    return {
      classList: makeClassList([
        'cg-wrap',
        `orientation-${initialOrientation}`
      ])
    };
  }

  function makeStyle() {
    return {
      props: {},
      setProperty(name, value) {
        this.props[name] = String(value);

        const camel = name
          .replace(/^--/, '')
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this[camel] = String(value);
      },
      getPropertyValue(name) {
        return this.props[name] ?? '';
      }
    };
  }

  function makeElement(tag) {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      style: makeStyle(),
      isConnected: false,
      parentElement: null,
      remove() {
        const parent = this.parentElement;
        if (parent) {
          const index = parent.children.indexOf(this);
          if (index >= 0) parent.children.splice(index, 1);
        }

        const elementIndex = allElements.indexOf(this);
        if (elementIndex >= 0) allElements.splice(elementIndex, 1);

        this.parentElement = null;
        this.isConnected = false;
      }
    };

    if (tag === 'img') {
      el.src = '';
      el.alt = '';
      el.title = '';
      el.draggable = true;
    }

    return el;
  }

  function makeBoard(bw, bh, wrap) {
    const board = {
      width: bw,
      height: bh,
      isConnected: true,
      children: [],
      wrap,
      getBoundingClientRect() {
        return {
          width: this.width,
          height: this.height,
          left: 0,
          top: 0,
          right: this.width,
          bottom: this.height
        };
      },
      closest(selector) {
        return selector === '.cg-wrap' ? this.wrap : null;
      },
      appendChild(el) {
        this.children.push(el);
        el.parentElement = this;
        el.isConnected = true;
        allElements.push(el);
        return el;
      }
    };

    return board;
  }

  function wrapForBoard() {
    return currentBoard?.wrap ?? null;
  }

  if (hasBoard) {
    currentBoard = makeBoard(
      width,
      height,
      makeWrap(orientation)
    );
  }

  const documentMock = {
    body: {},
    querySelector(selector) {
      if (
        selector === '.analyse__board cg-board' ||
        selector === 'main.analyse cg-board' ||
        selector === 'cg-board'
      ) {
        return currentBoard;
      }

      return null;
    },
    querySelectorAll(selector) {
      if (selector === '.lgr-move-badge') {
        return allElements.filter(
          el => el.className === 'lgr-move-badge'
        );
      }

      if (selector === '.lgr-square-highlight') {
        return allElements.filter(
          el => el.className === 'lgr-square-highlight'
        );
      }

      return [];
    },
    createElement(tag) {
      return makeElement(tag);
    }
  };

  class MockResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = new Set();
      resizeObservers.push(this);
    }

    observe(el) {
      this.observed.add(el);
    }

    unobserve(el) {
      this.observed.delete(el);
    }

    disconnect() {
      this.observed.clear();
    }
  }

  class MockMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      mutationObservers.push(this);
    }

    observe(target, options) {
      this.targets.push({ target, options });
    }

    disconnect() {
      this.targets = [];
    }
  }

  const sandbox = {
    console,
    browser: {
      runtime: {
        getURL: p => `moz-extension://test/${p}`
      }
    },
    document: documentMock,
    ResizeObserver: MockResizeObserver,
    MutationObserver: MockMutationObserver,
    requestAnimationFrame(callback) {
      rafQueue.push(callback);
      return rafQueue.length;
    },
    addEventListener(type, callback) {
      (handlers[type] ??= []).push(callback);
    }
  };

  sandbox.window = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(
    'window = globalThis;',
    sandbox
  );

  const windowRef = vm.runInContext(
    'window',
    sandbox
  );

  vm.runInContext(
    fs.readFileSync(SOURCE_PATH, 'utf8'),
    sandbox,
    { filename: SOURCE_PATH }
  );

  function flushRaf() {
    while (rafQueue.length) {
      const callback = rafQueue.shift();
      callback(0);
    }
  }

  function dispatchMessage(data) {
    const event = {
      source: windowRef,
      data: {
        source: 'lichess-review-engine',
        ...data
      }
    };

    for (const callback of handlers.message ?? []) {
      callback(event);
    }
  }

  function triggerResize(el) {
    for (const observer of resizeObservers) {
      if (observer.observed.has(el)) {
        observer.callback([], observer);
      }
    }
  }

  function triggerMutation(target) {
    for (const observer of mutationObservers) {
      if (
        observer.targets.some(entry => entry.target === target)
      ) {
        observer.callback([], observer);
      }
    }
  }

  function dispatchWindowResize() {
    for (const callback of handlers.resize ?? []) {
      callback();
    }
  }

  function getBoard() {
    return currentBoard;
  }

  function setBoard(nextBoard) {
    if (currentBoard) currentBoard.isConnected = false;
    currentBoard = nextBoard;
  }

  function getWrap() {
    return wrapForBoard();
  }

  function badges() {
    return allElements.filter(
      el => el.className === 'lgr-move-badge'
    );
  }

  function highlights() {
    return allElements.filter(
      el => el.className === 'lgr-square-highlight'
    );
  }

  function elements() {
    return allElements.slice();
  }

  return {
    sandbox,
    document: documentMock,
    getBoard,
    setBoard,
    getWrap,
    badges,
    highlights,
    elements,
    makeBoard,
    makeWrap,
    flushRaf,
    dispatchMessage,
    dispatchWindowResize,
    triggerResize,
    triggerMutation
  };
}

function badgeMetrics(badge) {
  return {
    size: parseFloat(
      badge.style.getPropertyValue('--lgr-badge-size')
    ),
    left: parseFloat(badge.style.left),
    top: parseFloat(badge.style.top)
  };
}

function highlightMetrics(highlight) {
  return {
    size: parseFloat(highlight.style.width),
    height: parseFloat(highlight.style.height),
    left: parseFloat(highlight.style.left),
    top: parseFloat(highlight.style.top),
    color: highlight.style.backgroundColor,
    colorVariable:
      highlight.style.getPropertyValue(
        '--lgr-highlight-color'
      ),
    opacity: String(highlight.style.opacity),
    pointerEvents: String(
      highlight.style.pointerEvents
    )
  };
}

test('badge size follows square size at 44% without min/max clamping', () => {
  for (const boardSize of [160, 320, 800, 1280]) {
    const harness = createContentHarness({
      width: boardSize,
      height: boardSize
    });

    harness.dispatchMessage({
      type: 'move-review',
      classification: 'best',
      uci: 'e2e4',
      orientation: 'white'
    });

    const badges = harness.badges();
    assert.equal(badges.length, 1);

    const square = boardSize / 8;
    const expectedSize = square * 0.44;
    const metrics = badgeMetrics(badges[0]);

    assert.ok(
      Math.abs(metrics.size - expectedSize) < 0.001,
      `board ${boardSize}: expected ${expectedSize}, got ${metrics.size}`
    );

    const file = 4;
    const rankRow = 7 - 3;
    const expectedLeft =
      file * square + square - expectedSize + square * 0.10;
    const expectedTop =
      rankRow * square - square * 0.10;

    assert.ok(Math.abs(metrics.left - expectedLeft) < 0.001);
    assert.ok(Math.abs(metrics.top - expectedTop) < 0.001);
  }
});

test('best highlights exactly the destination square in green at 35% opacity', () => {
  const harness = createContentHarness({
    width: 800,
    height: 800,
    orientation: 'white'
  });

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'best',
    uci: 'e2e4',
    orientation: 'white'
  });

  assert.equal(harness.highlights().length, 1);
  assert.equal(harness.badges().length, 1);

  const highlight = harness.highlights()[0];
  const metrics = highlightMetrics(highlight);

  // e4: file e (4), rank 4 (index 3) => white orientation col 4, row 4.
  assert.equal(metrics.size, 100);
  assert.equal(metrics.height, 100);
  assert.equal(metrics.left, 400);
  assert.equal(metrics.top, 400);
  assert.equal(metrics.color, '#81b64c');
  assert.equal(metrics.colorVariable, '#81b64c');
  assert.equal(metrics.opacity, '0.35');
  assert.equal(metrics.pointerEvents, 'none');
  assert.equal(highlight.style.position, 'absolute');
  assert.equal(highlight.style.zIndex, '1');

  // The badge is a separate element and is not faded.
  const badge = harness.badges()[0];
  assert.notEqual(badge, highlight);
  assert.equal(badge.style.opacity, undefined);

  // Highlight is rendered alongside (before) the badge.
  assert.equal(harness.elements().length, 2);
  assert.equal(harness.elements()[0], highlight);
  assert.equal(harness.elements()[1], badge);
});

test('every supported classification has a defined highlight color', () => {
  const harness = createContentHarness({
    width: 800,
    height: 800
  });

  for (const classification of SUPPORTED_CLASSIFICATIONS) {
    harness.dispatchMessage({
      type: 'move-review',
      classification,
      uci: 'e2e4',
      orientation: 'white'
    });

    assert.equal(harness.highlights().length, 1);
    assert.equal(harness.badges().length, 1);

    const highlight = harness.highlights()[0];
    const metrics = highlightMetrics(highlight);

    assert.match(
      metrics.color,
      /^#[0-9a-f]{6}$/i,
      `${classification} should have a defined color`
    );
    assert.equal(metrics.color, metrics.colorVariable);
  }

  assert.equal(harness.elements().length, 2);
});

test('badge and highlight sit in the top-right and square in both orientations', () => {
  const harness = createContentHarness({
    width: 320,
    height: 320,
    orientation: 'white'
  });

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'excellent',
    uci: 'e2e4',
    orientation: 'white'
  });

  let badge = harness.badges()[0];
  let metrics = badgeMetrics(badge);
  let highlight = highlightMetrics(
    harness.highlights()[0]
  );
  let square = 40;

  assert.ok(
    Math.abs(
      metrics.left + metrics.size - (5 * square + square * 0.10)
    ) < 0.001
  );
  assert.ok(
    Math.abs(metrics.top - (4 * square - square * 0.10)) < 0.001
  );

  // White orientation: e4 is col 4, row 4.
  assert.equal(highlight.left, 4 * square);
  assert.equal(highlight.top, 4 * square);
  assert.equal(highlight.size, square);
  assert.equal(highlight.height, square);

  const wrap = harness.getWrap();
  wrap.classList.remove('orientation-white');
  wrap.classList.add('orientation-black');
  harness.triggerMutation(wrap);
  harness.flushRaf();

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
  badge = harness.badges()[0];
  metrics = badgeMetrics(badge);
  highlight = highlightMetrics(
    harness.highlights()[0]
  );

  // Black orientation: e4 is col 3, row 3.
  assert.ok(
    Math.abs(
      metrics.left + metrics.size - (4 * square + square * 0.10)
    ) < 0.001
  );
  assert.ok(
    Math.abs(metrics.top - (3 * square - square * 0.10)) < 0.001
  );
  assert.equal(highlight.left, 3 * square);
  assert.equal(highlight.top, 3 * square);
  assert.equal(highlight.size, square);
});

test('resize and zoom recalculate badge and highlight without accumulating elements', () => {
  const harness = createContentHarness({
    width: 800,
    height: 800
  });

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'best',
    uci: 'e2e4',
    orientation: 'white'
  });

  const board = harness.getBoard();

  board.width = 400;
  board.height = 400;
  harness.triggerResize(board);
  harness.flushRaf();

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
  let metrics = badgeMetrics(harness.badges()[0]);
  assert.ok(Math.abs(metrics.size - 50 * 0.44) < 0.001);
  let highlight = highlightMetrics(
    harness.highlights()[0]
  );
  assert.equal(highlight.size, 50);
  assert.equal(highlight.height, 50);
  assert.equal(highlight.left, 200);
  assert.equal(highlight.top, 200);

  board.width = 600;
  board.height = 600;
  harness.dispatchWindowResize();
  harness.flushRaf();

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
  metrics = badgeMetrics(harness.badges()[0]);
  assert.ok(Math.abs(metrics.size - 75 * 0.44) < 0.001);
  highlight = highlightMetrics(
    harness.highlights()[0]
  );
  assert.equal(highlight.size, 75);
  assert.equal(highlight.left, 300);
  assert.equal(highlight.top, 300);

  // Browser zoom changing the wrap/board CSS size also triggers ResizeObserver.
  board.width = 240;
  board.height = 240;
  harness.triggerResize(harness.getWrap());
  harness.flushRaf();

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
  metrics = badgeMetrics(harness.badges()[0]);
  assert.ok(Math.abs(metrics.size - 30 * 0.44) < 0.001);
  highlight = highlightMetrics(
    harness.highlights()[0]
  );
  assert.equal(highlight.size, 30);
  assert.equal(highlight.left, 120);
  assert.equal(highlight.top, 120);
});

test('board replacement and flip retarget the single badge and highlight to the new board', () => {
  const harness = createContentHarness({
    width: 800,
    height: 800,
    orientation: 'white'
  });

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'good',
    uci: 'e2e4',
    orientation: 'white'
  });

  const oldBoard = harness.getBoard();
  assert.equal(oldBoard.children.length, 2);

  const newBoard = harness.makeBoard(
    640,
    640,
    harness.makeWrap('black')
  );
  harness.setBoard(newBoard);

  harness.triggerMutation(harness.document.body);
  harness.flushRaf();

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
  assert.equal(oldBoard.children.length, 0);
  assert.equal(newBoard.children.length, 2);
  assert.equal(
    newBoard.children.includes(harness.badges()[0]),
    true
  );
  assert.equal(
    newBoard.children.includes(harness.highlights()[0]),
    true
  );

  const square = 80;
  const expectedSize = square * 0.44;
  const metrics = badgeMetrics(harness.badges()[0]);
  assert.ok(Math.abs(metrics.size - expectedSize) < 0.001);
  assert.ok(
    Math.abs(
      metrics.left + metrics.size - (4 * square + square * 0.10)
    ) < 0.001
  );
  assert.ok(
    Math.abs(metrics.top - (3 * square - square * 0.10)) < 0.001
  );

  // Black orientation: e4 is col 3, row 3.
  const highlight = highlightMetrics(
    harness.highlights()[0]
  );
  assert.equal(highlight.size, square);
  assert.equal(highlight.height, square);
  assert.equal(highlight.left, 3 * square);
  assert.equal(highlight.top, 3 * square);
});

test('duplicate messages keep one badge and one highlight and clear removes both', () => {
  const harness = createContentHarness({
    width: 800,
    height: 800
  });

  const message = {
    type: 'move-review',
    classification: 'best',
    uci: 'e2e4',
    orientation: 'white'
  };

  harness.dispatchMessage(message);
  harness.dispatchMessage(message);

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);

  const board = harness.getBoard();
  harness.dispatchMessage({ type: 'clear' });
  assert.equal(harness.badges().length, 0);
  assert.equal(harness.highlights().length, 0);

  board.width = 400;
  board.height = 400;
  harness.triggerResize(board);
  harness.flushRaf();

  assert.equal(harness.badges().length, 0);
  assert.equal(harness.highlights().length, 0);

  harness.dispatchMessage(message);
  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
});

test('changing the reviewed move replaces the highlight and tint', () => {
  const harness = createContentHarness({
    width: 800,
    height: 800
  });

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'best',
    uci: 'e2e4',
    orientation: 'white'
  });

  assert.equal(harness.highlights().length, 1);
  const first = highlightMetrics(
    harness.highlights()[0]
  );
  assert.equal(first.left, 400);
  assert.equal(first.top, 400);
  assert.equal(first.color, '#81b64c');

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'blunder',
    uci: 'd2d4',
    orientation: 'white'
  });

  assert.equal(harness.highlights().length, 1);
  assert.equal(harness.badges().length, 1);

  const second = highlightMetrics(
    harness.highlights()[0]
  );

  // d4: file d (3), rank 4 (index 3) => col 3, row 4.
  assert.equal(second.left, 300);
  assert.equal(second.top, 400);
  assert.equal(second.color, '#fa412d');
});

test('waits for a late board element and then renders the pending badge and highlight', () => {
  const harness = createContentHarness({
    hasBoard: false
  });

  harness.dispatchMessage({
    type: 'move-review',
    classification: 'best',
    uci: 'e2e4',
    orientation: 'white'
  });

  assert.equal(harness.badges().length, 0);
  assert.equal(harness.highlights().length, 0);

  const lateBoard = harness.makeBoard(
    480,
    480,
    harness.makeWrap('white')
  );
  harness.setBoard(lateBoard);

  harness.triggerMutation(harness.document.body);
  harness.flushRaf();

  assert.equal(harness.badges().length, 1);
  assert.equal(harness.highlights().length, 1);
  assert.equal(lateBoard.children.length, 2);
  assert.ok(
    Math.abs(
      badgeMetrics(harness.badges()[0]).size - 60 * 0.44
    ) < 0.001
  );

  const highlight = highlightMetrics(
    harness.highlights()[0]
  );
  assert.equal(highlight.size, 60);
  assert.equal(highlight.height, 60);
  assert.equal(highlight.left, 240);
  assert.equal(highlight.top, 240);
});
