(() => {
  'use strict';

  const api =
    globalThis.browser ??
    globalThis.chrome;

  const ICONS = {
    brilliant: 'assets/chesscom/brilliant.png',
    great: 'assets/chesscom/great.png',
    best: 'assets/chesscom/best.png',
    excellent: 'assets/chesscom/excellent.png',
    good: 'assets/chesscom/good.png',
    book: 'assets/chesscom/book.png',
    inaccuracy: 'assets/chesscom/inaccuracy.png',
    mistake: 'assets/chesscom/mistake.png',
    blunder: 'assets/chesscom/blunder.png',
    miss: 'assets/chesscom/miss.png'
  };

  /*
   * Centralized destination-square tint colors. Each color
   * matches the dominant color of the corresponding icon.
   */
  const CLASSIFICATION_COLORS = {
    brilliant: '#26c2a3',
    great: '#749bbf',
    best: '#81b64c',
    excellent: '#81b64c',
    good: '#77915f',
    book: '#d5a47d',
    inaccuracy: '#f7c631',
    mistake: '#ffa459',
    blunder: '#fa412d',
    miss: '#ff7769'
  };

  /*
   * Badge occupies 44% of the square, sits near its top-right
   * corner, and stays close to the piece without covering its center.
   * A negative inset pulls it slightly outward toward the corner.
   */
  const BADGE_RATIO = 0.44;
  const INSET_RATIO = -0.1;

  let lastBadge = null;
  let renderedKey = null;
  let currentBadge = null;
  let currentHighlight = null;

  let trackedBoard = null;
  let trackedWrap = null;
  let renderScheduled = false;

  let bodyObserver = null;
  let bodyObserved = false;
  let wrapObserver = null;

  const boardResizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(scheduleRender)
      : null;

  window.addEventListener(
    'resize',
    scheduleRender
  );

  function getBoard() {
    return (
      document.querySelector(
        '.analyse__board cg-board'
      ) ||
      document.querySelector(
        'main.analyse cg-board'
      ) ||
      document.querySelector('cg-board')
    );
  }

  function findWrap(board) {
    if (!board) {
      return null;
    }

    return (
      board.closest?.('.cg-wrap') ??
      null
    );
  }

  function removeElements(selector) {
    const nodes =
      document.querySelectorAll(selector);

    if (!nodes) {
      return;
    }

    nodes.forEach(el => el.remove());
  }

  function removeBadgeDom() {
    removeElements('.lgr-move-badge');
    removeElements('.lgr-square-highlight');

    if (
      currentBadge &&
      typeof currentBadge.remove === 'function'
    ) {
      currentBadge.remove();
    }

    if (
      currentHighlight &&
      typeof currentHighlight.remove === 'function'
    ) {
      currentHighlight.remove();
    }

    currentBadge = null;
    currentHighlight = null;
  }

  function removeBadge(clearLast = true) {
    removeBadgeDom();
    renderedKey = null;

    if (clearLast) {
      lastBadge = null;
      stopTracking();
    }
  }

  function observeBody() {
    if (!bodyObserver) {
      bodyObserver =
        new MutationObserver(
          onBodyMutations
        );
    }

    if (
      !bodyObserved &&
      document.body
    ) {
      bodyObserver.observe(
        document.body,
        {
          childList: true,
          subtree: true
        }
      );
      bodyObserved = true;
    }
  }

  function stopTracking() {
    if (boardResizeObserver) {
      if (trackedBoard) {
        boardResizeObserver.unobserve(
          trackedBoard
        );
      }

      if (trackedWrap) {
        boardResizeObserver.unobserve(
          trackedWrap
        );
      }
    }

    trackedBoard = null;
    trackedWrap = null;

    if (wrapObserver) {
      wrapObserver.disconnect();
    }

    if (bodyObserver) {
      bodyObserver.disconnect();
    }

    bodyObserved = false;
  }

  function detachTrackedElements() {
    if (boardResizeObserver) {
      if (trackedBoard) {
        boardResizeObserver.unobserve(
          trackedBoard
        );
      }

      if (trackedWrap) {
        boardResizeObserver.unobserve(
          trackedWrap
        );
      }
    }

    trackedBoard = null;
    trackedWrap = null;

    if (wrapObserver) {
      wrapObserver.disconnect();
    }
  }

  function onBodyMutations() {
    if (!lastBadge) {
      return;
    }

    const board = getBoard();

    if (
      !board ||
      board !== trackedBoard ||
      !board.isConnected
    ) {
      scheduleRender();
    }
  }

  function ensureTracking(board) {
    const wrap = findWrap(board);

    if (board !== trackedBoard) {
      if (
        trackedBoard &&
        boardResizeObserver
      ) {
        boardResizeObserver.unobserve(
          trackedBoard
        );
      }

      trackedBoard = board;

      if (
        board &&
        boardResizeObserver
      ) {
        boardResizeObserver.observe(
          board
        );
      }
    }

    if (wrap !== trackedWrap) {
      if (trackedWrap) {
        if (boardResizeObserver) {
          boardResizeObserver.unobserve(
            trackedWrap
          );
        }

        if (wrapObserver) {
          wrapObserver.disconnect();
        }
      }

      trackedWrap = wrap;

      if (wrap) {
        if (boardResizeObserver) {
          boardResizeObserver.observe(
            wrap
          );
        }

        if (!wrapObserver) {
          wrapObserver =
            new MutationObserver(
              scheduleRender
            );
        }

        wrapObserver.observe(wrap, {
          attributes: true,
          attributeFilter: ['class']
        });
      }
    }
  }

  function positionForSquare(
    board,
    uci,
    orientation
  ) {
    if (
      !board ||
      typeof uci !== 'string' ||
      uci.length < 4
    ) {
      return null;
    }

    const square = uci.slice(2, 4);
    const file =
      square.charCodeAt(0) - 97;
    const rank =
      Number(square[1]) - 1;

    if (
      file < 0 ||
      file > 7 ||
      rank < 0 ||
      rank > 7
    ) {
      return null;
    }

    const rect =
      board.getBoundingClientRect();

    if (
      !rect ||
      !(rect.width > 0) ||
      !(rect.height > 0)
    ) {
      return null;
    }

    const size =
      Math.min(
        rect.width,
        rect.height
      ) / 8;

    const col =
      orientation === 'black'
        ? 7 - file
        : file;

    const row =
      orientation === 'black'
        ? rank
        : 7 - rank;

    const squareLeft = col * size;
    const squareTop = row * size;
    const badgeSize = size * BADGE_RATIO;
    const inset = size * INSET_RATIO;

    return {
      size,
      square: {
        size,
        left: squareLeft,
        top: squareTop
      },
      badge: {
        size: badgeSize,
        left:
          squareLeft +
          size -
          badgeSize -
          inset,
        top: squareTop + inset
      }
    };
  }

  function getOrientation(wrap, fallback) {
    if (wrap?.classList) {
      if (
        wrap.classList.contains(
          'orientation-black'
        )
      ) {
        return 'black';
      }

      if (
        wrap.classList.contains(
          'orientation-white'
        )
      ) {
        return 'white';
      }
    }

    return fallback === 'black'
      ? 'black'
      : 'white';
  }

  function badgeKey(data) {
    return `${data.uci}:${data.classification}:${data.orientation}`;
  }

  function renderBadge(data) {
    removeBadgeDom();
    renderedKey = null;

    if (!data || !data.uci) {
      return;
    }

    const icon =
      ICONS[data.classification];

    const color =
      CLASSIFICATION_COLORS[
        data.classification
      ];

    if (!icon || !color) {
      return;
    }

    observeBody();

    const board = getBoard();

    if (!board) {
      detachTrackedElements();
      return;
    }

    ensureTracking(board);

    const orientation =
      getOrientation(
        trackedWrap,
        data.orientation
      );

    const pos =
      positionForSquare(
        board,
        data.uci,
        orientation
      );

    if (!pos) {
      return;
    }

    const highlight =
      document.createElement('div');

    highlight.className =
      'lgr-square-highlight';

    if (highlight.style) {
      if (
        typeof highlight.style.setProperty ===
        'function'
      ) {
        highlight.style.setProperty(
          '--lgr-square-size',
          `${pos.square.size}px`
        );
        highlight.style.setProperty(
          '--lgr-highlight-color',
          color
        );
        highlight.style.setProperty(
          'background-color',
          color
        );
        highlight.style.setProperty(
          'opacity',
          '0.35'
        );
        highlight.style.setProperty(
          'pointer-events',
          'none'
        );
        highlight.style.setProperty(
          'position',
          'absolute'
        );
        highlight.style.setProperty(
          'z-index',
          '1'
        );
        highlight.style.setProperty(
          'width',
          `${pos.square.size}px`
        );
        highlight.style.setProperty(
          'height',
          `${pos.square.size}px`
        );
        highlight.style.setProperty(
          'left',
          `${pos.square.left}px`
        );
        highlight.style.setProperty(
          'top',
          `${pos.square.top}px`
        );
      }

      highlight.style.position =
        'absolute';
      highlight.style.zIndex = '1';
      highlight.style.backgroundColor =
        color;
      highlight.style.width =
        `${pos.square.size}px`;
      highlight.style.height =
        `${pos.square.size}px`;
      highlight.style.left =
        `${pos.square.left}px`;
      highlight.style.top =
        `${pos.square.top}px`;
      highlight.style.opacity = '0.35';
      highlight.style.pointerEvents =
        'none';
    }

    board.appendChild(highlight);
    currentHighlight = highlight;

    const img =
      document.createElement('img');

    img.className =
      'lgr-move-badge';

    img.src =
      api.runtime.getURL(icon);

    img.alt =
      data.classification;

    img.title =
      data.classification;

    img.draggable = false;

    if (img.style) {
      if (
        typeof img.style.setProperty ===
        'function'
      ) {
        img.style.setProperty(
          '--lgr-badge-size',
          `${pos.badge.size}px`
        );
      }

      img.style.left =
        `${pos.badge.left}px`;

      img.style.top =
        `${pos.badge.top}px`;
    }

    board.appendChild(img);

    currentBadge = img;
    renderedKey = badgeKey(data);
  }

  function scheduleRender() {
    if (renderScheduled) {
      return;
    }

    renderScheduled = true;

    requestAnimationFrame(() => {
      renderScheduled = false;

      if (!lastBadge) {
        return;
      }

      renderBadge(lastBadge);
    });
  }

  function showBadge(data) {
    lastBadge = data;
    renderBadge(lastBadge);
  }

  window.addEventListener(
    'message',
    event => {
      if (event.source !== window) {
        return;
      }

      const data =
        event.data;

      if (
        !data ||
        data.source !==
          'lichess-review-engine'
      ) {
        return;
      }

      if (data.type === 'clear') {
        removeBadge();
        return;
      }

      if (
        data.type !== 'move-review'
      ) {
        return;
      }

      if (
        !data.classification ||
        !data.uci
      ) {
        return;
      }

      const next = {
        classification:
          data.classification,
        uci: data.uci,
        orientation:
          data.orientation === 'black'
            ? 'black'
            : 'white'
      };

      const key =
        badgeKey(next);

      const board = getBoard();

      if (
        key === renderedKey &&
        currentBadge &&
        currentBadge.isConnected &&
        currentBadge.parentElement ===
          board &&
        currentHighlight &&
        currentHighlight.isConnected &&
        currentHighlight.parentElement ===
          board
      ) {
        lastBadge = next;
        observeBody();
        return;
      }

      showBadge(next);
    }
  );
})();
