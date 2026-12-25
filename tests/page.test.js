const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE_PATH = path.resolve(__dirname, '..', 'page.js');
const CHESS_LIB_PATH = path.resolve(__dirname, '..', 'chess-lib.js');

require(CHESS_LIB_PATH);
const HostChess = globalThis.LGRChess;

const START_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_FEN =
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

function makeNodes({
  parentPly = 0,
  playedMove = 'e2e4',
  parentEval,
  ev,
  path = 'e2e4',
  parentFen = START_FEN,
  childFen = AFTER_E4_FEN
} = {}) {
  const parent = {
    fen: parentFen,
    ply: parentPly,
    ceval: parentEval
  };
  const node = {
    fen: childFen,
    ply: parentPly + 1,
    uci: playedMove,
    ceval: ev
  };

  return {
    path,
    parent,
    node,
    tree: {
      getNodeList: () => [parent, node]
    }
  };
}

function makeController({
  parentEval,
  ev,
  playedMove = 'e2e4',
  path = 'e2e4',
  orientation = 'white',
  parentPly = 0,
  parentFen = START_FEN,
  childFen = AFTER_E4_FEN
} = {}) {
  const data = makeNodes({
    parentEval,
    ev,
    playedMove,
    path,
    parentPly,
    parentFen,
    childFen
  });

  const ctrl = {
    path,
    node: data.node,
    tree: {
      getNodeList: p =>
        p === 'root'
          ? [data.parent]
          : [data.parent, data.node]
    },
    _threat: false,
    _orientation: orientation,
    onNewCeval() {},
    jump(nextPath) {
      ctrl.path = nextPath;
      ctrl.node =
        nextPath === 'root'
          ? { ...data.parent, uci: undefined }
          : data.node;
    },
    toggleThreatMode(value) {
      ctrl._threat = value === undefined ? !ctrl._threat : Boolean(value);
    },
    threatMode() {
      return ctrl._threat;
    },
    getOrientation() {
      return ctrl._orientation;
    }
  };

  return ctrl;
}

function loadPage({
  siteAnalysis,
  lichess,
  document
} = {}) {
  const messages = [];
  const warnings = [];

  const sandbox = {
    console: {
      debug() {},
      log() {},
      warn(...args) {
        warnings.push(args);
      },
      error(...args) {
        warnings.push(args);
      }
    },
    document:
      document ?? {
        readyState: 'complete',
        addEventListener() {},
        querySelector() {
          return null;
        }
      },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: cb => setTimeout(cb, 0),
    postMessage(data) {
      messages.push(data);
    },
    addEventListener() {}
  };

  sandbox.window = sandbox;

  if (siteAnalysis !== undefined) {
    sandbox.site = { analysis: siteAnalysis };
  }

  if (lichess !== undefined) {
    sandbox.lichess = lichess;
  }

  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(CHESS_LIB_PATH, 'utf8'),
    sandbox,
    { filename: CHESS_LIB_PATH }
  );
  vm.runInContext(
    fs.readFileSync(SOURCE_PATH, 'utf8'),
    sandbox,
    { filename: SOURCE_PATH }
  );

  return {
    sandbox,
    messages,
    warnings
  };
}

const PARENT_EVAL_MULTIPV3 = {
  cp: 50,
  depth: 20,
  fen: START_FEN,
  bestmove: 'e2e4',
  pvs: [
    { moves: ['e2e4'], cp: 50 },
    { moves: ['d2d4'], cp: 20 },
    { moves: ['g1f3'], cp: 0 }
  ]
};

const CHILD_EVAL_BEST = {
  cp: 50,
  depth: 20,
  fen: AFTER_E4_FEN,
  bestmove: 'e2e4',
  pvs: [{ moves: ['e2e4'], cp: 50 }]
};

test('hooks current window.site.analysis controller and classifies best move', () => {
  const ctrl = makeController({
    parentEval: PARENT_EVAL_MULTIPV3,
    ev: CHILD_EVAL_BEST
  });

  const { messages, warnings } = loadPage({
    siteAnalysis: ctrl
  });

  assert.equal(ctrl.__lgrReviewHooked, true);
  assert.equal(warnings.length, 0);

  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', false);

  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'move-review');
  assert.equal(messages[0].classification, 'best');
  assert.equal(messages[0].uci, 'e2e4');
  assert.equal(messages[0].orientation, 'white');
});

test('falls back to legacy navigate.ctrl and ignores the public-only API', async () => {
  const ctrl = makeController({
    parentEval: PARENT_EVAL_MULTIPV3,
    ev: CHILD_EVAL_BEST
  });

  const publicApiOnly = {
    playUci() {},
    navigate: {
      prev() {},
      next() {},
      first() {},
      last() {},
      previousBranch() {},
      nextBranch() {}
    },
    data() {
      return {};
    }
  };

  const { messages } = loadPage({
    lichess: {
      analysis: {
        ...publicApiOnly,
        navigate: {
          ...publicApiOnly.navigate,
          ctrl
        }
      }
    }
  });

  assert.equal(ctrl.__lgrReviewHooked, true);

  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', false);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].classification, 'best');
});

test('retries until a late controller appears and hooks it only once', async () => {
  const ctrl = makeController({
    parentEval: PARENT_EVAL_MULTIPV3,
    ev: CHILD_EVAL_BEST
  });

  const { sandbox, messages } = loadPage({
    siteAnalysis: undefined
  });

  await new Promise(resolve => setTimeout(resolve, 30));
  sandbox.site = { analysis: ctrl };

  await new Promise(resolve => setTimeout(resolve, 200));

  assert.equal(ctrl.__lgrReviewHooked, true);

  const wrapped = ctrl.onNewCeval;
  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', false);
  assert.equal(ctrl.onNewCeval, wrapped);
  assert.equal(messages.length, 1);
});

test('clears badge on threat mode, jump to root/unevaluated node, and ignores stale paths', () => {
  const ctrl = makeController({
    parentEval: PARENT_EVAL_MULTIPV3,
    ev: CHILD_EVAL_BEST
  });

  const { messages } = loadPage({
    siteAnalysis: ctrl
  });

  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', false);
  assert.equal(messages.at(-1).type, 'move-review');

  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', true);
  assert.equal(messages.at(-1).type, 'clear');

  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', false);
  assert.equal(messages.at(-1).type, 'move-review');

  const countBeforeStale = messages.length;
  ctrl.onNewCeval(CHILD_EVAL_BEST, 'd2d4', false);
  assert.equal(messages.length, countBeforeStale);

  ctrl.jump('root');
  assert.equal(messages.at(-1).type, 'clear');
});

test('classifies MultiPV=3 second and third moves as excellent without changing rules', () => {
  for (const [playedMove, cp, expected] of [
    ['d2d4', 20, 'excellent'],
    ['g1f3', 0, 'excellent']
  ]) {
    const ev = {
      cp,
      depth: 20,
      fen: AFTER_E4_FEN,
      bestmove: 'e2e4',
      pvs: [{ moves: [playedMove], cp }]
    };

    const ctrl = makeController({
      parentEval: PARENT_EVAL_MULTIPV3,
      ev,
      playedMove
    });

    const { messages } = loadPage({
      siteAnalysis: ctrl
    });

    ctrl.onNewCeval(ev, 'e2e4', false);

    assert.equal(messages.length, 1);
    assert.equal(
      messages[0].classification,
      expected,
      playedMove
    );
  }
});

test('classifies MultiPV=1 off-book loss as blunder', () => {
  const parentEval = {
    cp: 50,
    depth: 20,
    fen: START_FEN,
    bestmove: 'e2e4',
    pvs: [{ moves: ['e2e4'], cp: 50 }]
  };

  const ev = {
    cp: -200,
    depth: 20,
    fen: AFTER_E4_FEN,
    bestmove: 'e2e4',
    pvs: [{ moves: ['e2e4'], cp: 50 }]
  };

  const ctrl = makeController({
    parentEval,
    ev,
    playedMove: 'd2d4'
  });

  const { messages } = loadPage({
    siteAnalysis: ctrl
  });

  ctrl.onNewCeval(ev, 'e2e4', false);

  assert.equal(messages.length, 1);
  assert.equal(messages[0].classification, 'blunder');
});

test('reports orientation for black board', () => {
  const ctrl = makeController({
    parentEval: PARENT_EVAL_MULTIPV3,
    ev: CHILD_EVAL_BEST,
    orientation: 'black'
  });

  const { messages } = loadPage({
    siteAnalysis: ctrl
  });

  ctrl.onNewCeval(CHILD_EVAL_BEST, 'e2e4', false);

  assert.equal(messages[0].orientation, 'black');
});

function childFenFor(parentFen, playedMove) {
  const chess = new HostChess(parentFen);
  const move = {
    from: playedMove.slice(0, 2),
    to: playedMove.slice(2, 4)
  };

  if (playedMove.length > 4) {
    move.promotion = playedMove[4];
  }

  chess.move(move);
  return chess.fen();
}

function classifyFixture({
  parentPvs,
  playedMove = 'd2d4',
  childScore,
  parentPly = 0,
  parentFen = START_FEN,
  childFen = AFTER_E4_FEN,
  orientation = 'white'
}) {
  const parentEval = {
    depth: 20,
    fen: parentFen,
    bestmove: parentPvs[0]?.moves?.[0] ?? playedMove,
    pvs: parentPvs
  };

  const ev = {
    ...childScore,
    depth: 20,
    fen: childFen,
    pvs: [
      {
        moves: [playedMove],
        ...childScore
      }
    ]
  };

  const ctrl = makeController({
    parentEval,
    ev,
    playedMove,
    path: 'main',
    orientation,
    parentPly,
    parentFen,
    childFen
  });

  const { messages, warnings } = loadPage({
    siteAnalysis: ctrl
  });

  ctrl.onNewCeval(ev, ctrl.path, false);

  assert.equal(
    warnings.length,
    0,
    warnings.length ? String(warnings[0]) : ''
  );

  return messages.at(-1);
}

function classifyBrilliantFixture({
  fen,
  uci,
  parentScore = { cp: 0 },
  childScore = { cp: 0 }
}) {
  const childFen = childFenFor(fen, uci);

  return classifyFixture({
    parentPvs: [
      {
        moves: ['a1a2'],
        ...parentScore
      }
    ],
    playedMove: uci,
    childScore,
    parentFen: fen,
    childFen
  });
}

test('large +10 to +8 advantage change is not a blunder or miss', () => {
  const result = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 1000 },
      { moves: ['d2d4'], cp: 800 }
    ],
    playedMove: 'd2d4',
    childScore: { cp: 800 }
  });

  assert.equal(result.classification, 'good');
  assert.notEqual(result.classification, 'blunder');
  assert.notEqual(result.classification, 'miss');
});

test('equal-position collapses still produce severe errors', () => {
  const result = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 0 },
      { moves: ['d2d4'], cp: -300 }
    ],
    playedMove: 'd2d4',
    childScore: { cp: -300 }
  });

  assert.equal(result.classification, 'blunder');
});

test('winning-chance 0.10, 0.20, and 0.30 boundaries are inclusive', () => {
  for (const [playedCp, expected] of [
    [-54, 'good'],
    [-55, 'inaccuracy'],
    [-110, 'inaccuracy'],
    [-111, 'mistake'],
    [-168, 'mistake'],
    [-169, 'blunder']
  ]) {
    const result = classifyFixture({
      parentPvs: [
        { moves: ['e2e4'], cp: 0 },
        { moves: ['d2d4'], cp: playedCp }
      ],
      playedMove: 'd2d4',
      childScore: { cp: playedCp }
    });

    assert.equal(
      result.classification,
      expected,
      `0 -> ${playedCp} centipawns`
    );
  }
});

test('winning-chance classification uses black mover perspective', () => {
  const blackToMoveFen =
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const afterBlackMoveFen =
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

  // White-POV scores: -1000 is +10 for Black, -800 is +8 for Black.
  const largeAdvantage = classifyFixture({
    parentPvs: [
      { moves: ['d7d5'], cp: -1000 },
      { moves: ['e7e5'], cp: -800 }
    ],
    playedMove: 'e7e5',
    childScore: { cp: -800 },
    parentPly: 1,
    parentFen: blackToMoveFen,
    childFen: afterBlackMoveFen
  });

  assert.equal(largeAdvantage.classification, 'good');

  // White-POV +300 is -3 for Black, a collapse from equality.
  const collapse = classifyFixture({
    parentPvs: [
      { moves: ['d7d5'], cp: 0 },
      { moves: ['e7e5'], cp: 300 }
    ],
    playedMove: 'e7e5',
    childScore: { cp: 300 },
    parentPly: 1,
    parentFen: blackToMoveFen,
    childFen: afterBlackMoveFen
  });

  assert.equal(collapse.classification, 'blunder');
});

test('mate created follows Lichess -999/-700 boundaries', () => {
  for (const [bestCp, expected] of [
    [-1000, 'inaccuracy'],
    [-999, 'mistake'],
    [-701, 'mistake'],
    [-700, 'blunder'],
    [0, 'blunder']
  ]) {
    const result = classifyFixture({
      parentPvs: [{ moves: ['e2e4'], cp: bestCp }],
      playedMove: 'd2d4',
      childScore: { mate: -2 }
    });

    assert.equal(
      result.classification,
      expected,
      `best cp ${bestCp}, mate against after move`
    );
  }
});

test('mate lost follows Lichess +999/+700 boundaries', () => {
  for (const [playedCp, expected] of [
    [1000, 'inaccuracy'],
    [999, 'mistake'],
    [701, 'mistake'],
    [700, 'blunder'],
    [500, 'blunder']
  ]) {
    const result = classifyFixture({
      parentPvs: [{ moves: ['e2e4'], mate: 3 }],
      playedMove: 'd2d4',
      childScore: { cp: playedCp }
    });

    assert.equal(
      result.classification,
      expected,
      `forced mate lost leaving cp ${playedCp}`
    );
  }
});

test('losing a forced mate to a non-winning position is a miss', () => {
  for (const childScore of [{ cp: 50 }, { mate: -2 }]) {
    const result = classifyFixture({
      parentPvs: [{ moves: ['e2e4'], mate: 3 }],
      playedMove: 'd2d4',
      childScore
    });

    assert.equal(result.classification, 'miss');
  }
});

test('mate delayed is not an error', () => {
  const result = classifyFixture({
    parentPvs: [{ moves: ['e2e4'], mate: 3 }],
    playedMove: 'd2d4',
    childScore: { mate: 5 }
  });

  assert.equal(result.classification, 'good');
  assert.notEqual(result.classification, 'blunder');
  assert.notEqual(result.classification, 'mistake');
  assert.notEqual(result.classification, 'inaccuracy');
});

test('great requires a 2.00 pawn second-PV gap and 1.99 is best', () => {
  const at199 = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 1000 },
      { moves: ['d2d4'], cp: 801 }
    ],
    playedMove: 'e2e4',
    childScore: { cp: 1000 }
  });

  assert.equal(at199.classification, 'best');

  const at200 = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 1000 },
      { moves: ['d2d4'], cp: 800 }
    ],
    playedMove: 'e2e4',
    childScore: { cp: 1000 }
  });

  assert.equal(at200.classification, 'great');
});

test('great requires a second PV; MultiPV 1 falls back to best', () => {
  const result = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 1000 }
    ],
    playedMove: 'e2e4',
    childScore: { cp: 1000 }
  });

  assert.equal(result.classification, 'best');
});

test('brilliant takes priority over great for a qualifying sacrifice', () => {
  const result = classifyBrilliantFixture({
    fen: '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6',
    parentScore: { cp: 0 },
    childScore: { cp: 0 }
  });

  // A gap of 3 pawns would otherwise satisfy Great, but the played
  // move is also rank 1 with a large gap only when listed that way.
  const withGreatGap = classifyFixture({
    parentPvs: [
      { moves: ['e4f6'], cp: 0 },
      { moves: ['g1f3'], cp: -300 }
    ],
    playedMove: 'e4f6',
    childScore: { cp: 0 },
    parentFen: '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1',
    childFen: childFenFor(
      '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1',
      'e4f6'
    )
  });

  assert.equal(result.classification, 'brilliant');
  assert.equal(withGreatGap.classification, 'brilliant');
});

test('brilliant accepts a genuine unprotected piece sacrifice', () => {
  const result = classifyBrilliantFixture({
    fen: '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6'
  });

  assert.equal(result.classification, 'brilliant');
});

test('brilliant accepts protected sacrifices with a net material loss', () => {
  const protectedKnight = classifyBrilliantFixture({
    fen: '6k1/6p1/5p2/6P1/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6'
  });

  const protectedQueen = classifyBrilliantFixture({
    fen: '6k1/8/6p1/8/8/8/8/3Q2KR w - - 0 1',
    uci: 'd1h5'
  });

  assert.equal(protectedKnight.classification, 'brilliant');
  assert.equal(protectedQueen.classification, 'brilliant');
});

test('brilliant rejects ordinary equal exchanges', () => {
  const result = classifyBrilliantFixture({
    fen: '6k1/6p1/5b2/8/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6'
  });

  assert.equal(result.classification, 'good');
  assert.notEqual(result.classification, 'brilliant');
});

test('brilliant rejects attacked pieces without a legal enemy capture', () => {
  const result = classifyBrilliantFixture({
    fen: '7k/8/4NP2/8/8/8/8/6K1 w - - 0 1',
    uci: 'e6g7'
  });

  assert.equal(result.classification, 'good');
  assert.notEqual(result.classification, 'brilliant');
});

test('brilliant rejects a pinned enemy attacker that cannot legally capture', () => {
  const result = classifyBrilliantFixture({
    fen: '4k3/4n3/8/8/5N2/8/8/4R1K1 w - - 0 1',
    uci: 'f4d5'
  });

  assert.equal(result.classification, 'good');
  assert.notEqual(result.classification, 'brilliant');
});

test('brilliant rejects pawn sacrifices', () => {
  const result = classifyBrilliantFixture({
    fen: '6k1/8/4p3/8/3P4/8/8/6K1 w - - 0 1',
    uci: 'd4d5'
  });

  assert.equal(result.classification, 'good');
  assert.notEqual(result.classification, 'brilliant');
});

test('brilliant allows a piece that was already capturable before moving', () => {
  const result = classifyBrilliantFixture({
    fen: '6k1/6p1/8/3p4/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6'
  });

  assert.equal(result.classification, 'brilliant');
});

test('brilliant allows pawn moves and quiet moves that offer another piece', () => {
  const pawnMove = classifyFixture({
    parentPvs: [{ moves: ['h5g6'], cp: 0 }],
    playedMove: 'h5g6',
    childScore: { cp: 0 },
    parentFen: '2r3k1/pb1r2bp/1p1q2p1/n2Pp1NP/2P2p2/1P1BB2Q/P4P2/2R1K1R1 w - - 0 23',
    childFen: childFenFor(
      '2r3k1/pb1r2bp/1p1q2p1/n2Pp1NP/2P2p2/1P1BB2Q/P4P2/2R1K1R1 w - - 0 23',
      'h5g6'
    ),
    parentPly: 44
  });

  const quietOffer = classifyFixture({
    parentPvs: [{ moves: ['f4h6'], cp: 0 }],
    playedMove: 'f4h6',
    childScore: { cp: 0 },
    parentFen: 'r4rk1/pp1nbppp/2p5/2Pp4/3P1q2/N7/PPB1QPR1/R3K3 b Q - 1 19',
    childFen: childFenFor(
      'r4rk1/pp1nbppp/2p5/2Pp4/3P1q2/N7/PPB1QPR1/R3K3 b Q - 1 19',
      'f4h6'
    ),
    parentPly: 37
  });

  assert.equal(pawnMove.classification, 'brilliant');
  assert.equal(quietOffer.classification, 'brilliant');
});

test('brilliant allows close engine alternatives and non-best near-optimal moves', () => {
  const fen = '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1';

  const closeGap = classifyFixture({
    parentPvs: [
      { moves: ['e4f6'], cp: 10 },
      { moves: ['g1f1'], cp: 0 }
    ],
    playedMove: 'e4f6',
    childScore: { cp: 10 },
    parentFen: fen,
    childFen: childFenFor(fen, 'e4f6'),
    parentPly: 0
  });

  const nonBestFen =
    'r1bqk1nr/pppp1ppp/2n5/1Bb1p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';

  const nonBest = classifyFixture({
    parentPvs: [
      { moves: ['c2c3'], cp: 43 },
      { moves: ['e1h1'], cp: 33 },
      { moves: ['f3e5'], cp: 7 }
    ],
    playedMove: 'f3e5',
    childScore: { cp: 8 },
    parentFen: nonBestFen,
    childFen: childFenFor(nonBestFen, 'f3e5'),
    parentPly: 6
  });

  assert.equal(closeGap.classification, 'brilliant');
  assert.equal(nonBest.classification, 'brilliant');
});

test('brilliant recognises a poisoned bishop offer in a winning endgame', () => {
  const fen =
    '4r1k1/1p3ppp/p7/8/4B3/8/PP3PPP/4R1K1 w - - 0 1';

  const result = classifyFixture({
    parentPvs: [
      { moves: ['e1d1'], cp: 300 },
      { moves: ['h2h3'], cp: 290 }
    ],
    playedMove: 'e1d1',
    childScore: { cp: 300 },
    parentFen: fen,
    childFen: childFenFor(fen, 'e1d1'),
    parentPly: 0
  });

  assert.equal(result.classification, 'brilliant');
});

test('brilliant relies on the piece-offer check without a separate material search', () => {
  const fen =
    '3r1rk1/1pp1qpp1/p1n2n1p/4pb2/2P5/3PB2P/P1PQBPPN/3RR1K1 b - - 4 15';
  const result = classifyFixture({
    parentPvs: [{ moves: ['f6e4'], cp: 0 }],
    playedMove: 'f6e4',
    childScore: { cp: 0 },
    parentFen: fen,
    childFen: childFenFor(fen, 'f6e4'),
    parentPly: 29
  });

  assert.equal(result.classification, 'brilliant');
});

test('brilliant accepts exactly 0.50 pawn loss and rejects above it', () => {
  const atThreshold = classifyBrilliantFixture({
    fen: '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6',
    parentScore: { cp: 0 },
    childScore: { cp: -50 }
  });

  const aboveThreshold = classifyBrilliantFixture({
    fen: '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1',
    uci: 'e4f6',
    parentScore: { cp: 0 },
    childScore: { cp: -51 }
  });

  assert.equal(atThreshold.classification, 'brilliant');
  assert.equal(aboveThreshold.classification, 'good');
  assert.notEqual(aboveThreshold.classification, 'brilliant');
});

test('brilliant allows sacrifices even when already completely winning', () => {
  const fen = '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1';

  const atCutoff = classifyBrilliantFixture({
    fen,
    uci: 'e4f6',
    parentScore: { cp: 499 },
    childScore: { cp: 499 }
  });

  const atFivePawns = classifyBrilliantFixture({
    fen,
    uci: 'e4f6',
    parentScore: { cp: 500 },
    childScore: { cp: 500 }
  });

  assert.equal(atCutoff.classification, 'brilliant');
  assert.equal(atFivePawns.classification, 'brilliant');
});

test('brilliant accepts mating queen sacrifices that preserve forced mate', () => {
  const qb7 = classifyBrilliantFixture({
    fen: '2q3k1/7p/6pP/5pN1/8/3pR3/P1P3P1/1Q3K2 w - - 0 35',
    uci: 'b1b7',
    parentScore: { mate: 3 },
    childScore: { mate: 2 }
  });

  const qc7 = classifyBrilliantFixture({
    fen: '3q2k1/1Q5p/6pP/5pN1/8/3pR3/P1P3P1/5K2 w - - 2 36',
    uci: 'b7c7',
    parentScore: { mate: 2 },
    childScore: { mate: 1 }
  });

  assert.equal(qb7.classification, 'brilliant');
  assert.equal(qc7.classification, 'brilliant');
});

test('brilliant rejects positions that are bad or mated against after the move', () => {
  const fen = '6k1/6p1/8/8/4N3/8/8/6K1 w - - 0 1';

  const badAfterMove = classifyBrilliantFixture({
    fen,
    uci: 'e4f6',
    parentScore: { cp: -51 },
    childScore: { cp: -101 }
  });

  const matedAgainstAfterMove = classifyBrilliantFixture({
    fen,
    uci: 'e4f6',
    parentScore: { mate: -2 },
    childScore: { mate: -1 }
  });

  assert.notEqual(badAfterMove.classification, 'brilliant');
  assert.notEqual(
    matedAgainstAfterMove.classification,
    'brilliant'
  );
  assert.equal(badAfterMove.classification, 'good');
  assert.equal(matedAgainstAfterMove.classification, 'good');
});

test('miss requires a genuinely winning best move', () => {
  const atBoundary = classifyFixture({
    parentPvs: [{ moves: ['e2e4'], cp: 300 }],
    playedMove: 'd2d4',
    childScore: { cp: 100 }
  });

  const belowBoundary = classifyFixture({
    parentPvs: [{ moves: ['e2e4'], cp: 299 }],
    playedMove: 'd2d4',
    childScore: { cp: 50 }
  });

  const slightAdvantage = classifyFixture({
    parentPvs: [{ moves: ['e2e4'], cp: 200 }],
    playedMove: 'd2d4',
    childScore: { cp: 100 }
  });

  assert.equal(atBoundary.classification, 'miss');
  assert.notEqual(belowBoundary.classification, 'miss');
  assert.equal(belowBoundary.classification, 'blunder');
  assert.notEqual(slightAdvantage.classification, 'miss');
  assert.equal(slightAdvantage.classification, 'inaccuracy');
});

test('miss is not produced when the played move keeps a winning position', () => {
  for (const playedCp of [800, 500, 101]) {
    const result = classifyFixture({
      parentPvs: [{ moves: ['e2e4'], cp: 1000 }],
      playedMove: 'd2d4',
      childScore: { cp: playedCp }
    });

    assert.notEqual(result.classification, 'miss');
  }
});

test('miss takes priority over generic blunder and mistake labels', () => {
  const result = classifyFixture({
    parentPvs: [{ moves: ['e2e4'], cp: 300 }],
    playedMove: 'd2d4',
    childScore: { cp: 100 }
  });

  assert.equal(result.classification, 'miss');
});

test('miss and error checks run before excellent near equality', () => {
  // Rank 2 with a 0.55 pawn loss crosses the 0.10 winning-chance
  // boundary, so it must be an inaccuracy rather than excellent.
  const result = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 0 },
      { moves: ['d2d4'], cp: -55 }
    ],
    playedMove: 'd2d4',
    childScore: { cp: -55 }
  });

  assert.equal(result.classification, 'inaccuracy');
  assert.notEqual(result.classification, 'excellent');
});

test('MultiPV second and third moves remain excellent when below error thresholds', () => {
  const result = classifyFixture({
    parentPvs: [
      { moves: ['e2e4'], cp: 20 },
      { moves: ['d2d4'], cp: 10 },
      { moves: ['g1f3'], cp: 0 }
    ],
    playedMove: 'd2d4',
    childScore: { cp: 10 }
  });

  assert.equal(result.classification, 'excellent');
});
