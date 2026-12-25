(() => {
  'use strict';

  const SOURCE = 'lichess-review-engine';
  const DEBUG = false;
  const HOOK_FLAG = '__lgrReviewHooked';

  const reportedErrors = new Set();
  let lastSentKey = null;

  const WINNING_CHANCE_BLUNDER = 0.30;
  const WINNING_CHANCE_MISTAKE = 0.20;
  const WINNING_CHANCE_INACCURACY = 0.10;
  const WINNING_CHANCE_EPSILON = 1e-9;

  const GREAT_GAP_PAWNS = 2.00;
  const EXCELLENT_MAX_LOSS_PAWNS = 0.50;

  const BRILLIANT_MAX_LOSS_PAWNS = 0.50;
  const BRILLIANT_MIN_PLAYED_SCORE_PAWNS = -1.00;
  const BRILLIANT_MAX_BEST_SCORE_PAWNS = 5.00;

  const MISS_MIN_BEST_SCORE_PAWNS = 3.00;
  const MISS_MAX_PLAYED_SCORE_PAWNS = 1.00;
  const MISS_MIN_WIN_CHANCE_LOSS = 0.10;

  const MATE_NUMERIC_SCORE = 100000;
  const MATE_CREATED_INACCURACY_CP = -999;
  const MATE_CREATED_MISTAKE_CP = -700;
  const MATE_LOST_INACCURACY_CP = 999;
  const MATE_LOST_MISTAKE_CP = 700;

  const MAX_EXCHANGE_DEPTH = 20;

  function debug(...args) {
    if (DEBUG) {
      console.debug('[Lichess Game Review]', ...args);
    }
  }

  function reportError(context, error) {
    if (reportedErrors.has(context)) {
      return;
    }

    reportedErrors.add(context);
    console.warn(`[Lichess Game Review] ${context}`, error);
  }

  function send(data) {
    window.postMessage(
      {
        source: SOURCE,
        ...data
      },
      '*'
    );
  }

  function parseScore(value) {
    if (!value) return null;

    if (
      typeof value.cp === 'number' &&
      Number.isFinite(value.cp)
    ) {
      return {
        type: 'cp',
        value: value.cp
      };
    }

    if (
      typeof value.mate === 'number' &&
      Number.isFinite(value.mate)
    ) {
      return {
        type: 'mate',
        value: value.mate
      };
    }

    return null;
  }

  function scoreForMover(score, moverIsWhite) {
    if (!score) return null;

    return {
      type: score.type,
      value: moverIsWhite
        ? score.value
        : -score.value
    };
  }

  function numericScore(score) {
    if (!score) return null;

    if (score.type === 'mate') {
      return score.value > 0
        ? MATE_NUMERIC_SCORE
        : -MATE_NUMERIC_SCORE;
    }

    return score.value;
  }

  function rawWinningChances(cp) {
    const clamped = Math.max(
      -1000,
      Math.min(1000, cp)
    );

    return (
      2 /
        (1 +
          Math.exp(
            -0.00368208 * clamped
          )) -
      1
    );
  }

  function mateWinningChances(mate) {
    const cp =
      (21 - Math.min(10, Math.abs(mate))) *
      100;
    const signed =
      cp * (mate > 0 ? 1 : -1);

    return rawWinningChances(signed);
  }

  function winningChances(score) {
    if (!score) return null;

    if (score.type === 'mate') {
      return mateWinningChances(score.value);
    }

    return rawWinningChances(score.value);
  }

  function mateSequence(bestScore, playedScore) {
    if (!bestScore || !playedScore) {
      return null;
    }

    if (
      bestScore.type === 'cp' &&
      playedScore.type === 'mate' &&
      playedScore.value <= 0
    ) {
      return 'created';
    }

    if (
      bestScore.type === 'mate' &&
      bestScore.value > 0
    ) {
      if (
        playedScore.type === 'mate' &&
        playedScore.value > 0
      ) {
        return 'delayed';
      }

      return 'lost';
    }

    return null;
  }

  function mateJudgment(bestScore, playedScore) {
    const sequence =
      mateSequence(bestScore, playedScore);

    if (sequence === 'created') {
      const prevCp =
        bestScore.type === 'cp'
          ? bestScore.value
          : 0;

      if (
        prevCp <
        MATE_CREATED_INACCURACY_CP
      ) {
        return 'inaccuracy';
      }

      if (
        prevCp <
        MATE_CREATED_MISTAKE_CP
      ) {
        return 'mistake';
      }

      return 'blunder';
    }

    if (sequence === 'lost') {
      const nextCp =
        playedScore.type === 'cp'
          ? playedScore.value
          : 0;

      if (
        nextCp >
        MATE_LOST_INACCURACY_CP
      ) {
        return 'inaccuracy';
      }

      if (
        nextCp >
        MATE_LOST_MISTAKE_CP
      ) {
        return 'mistake';
      }

      return 'blunder';
    }

    return null;
  }

  function classifyError(
    bestScore,
    playedScore,
    winChanceLoss
  ) {
    const sequence =
      mateSequence(bestScore, playedScore);

    if (
      sequence === 'created' ||
      sequence === 'lost'
    ) {
      return mateJudgment(
        bestScore,
        playedScore
      );
    }

    if (sequence === 'delayed') {
      return null;
    }

    if (
      bestScore.type !== 'cp' ||
      playedScore.type !== 'cp'
    ) {
      return null;
    }

    if (
      winChanceLoss +
        WINNING_CHANCE_EPSILON >=
      WINNING_CHANCE_BLUNDER
    ) {
      return 'blunder';
    }

    if (
      winChanceLoss +
        WINNING_CHANCE_EPSILON >=
      WINNING_CHANCE_MISTAKE
    ) {
      return 'mistake';
    }

    if (
      winChanceLoss +
        WINNING_CHANCE_EPSILON >=
      WINNING_CHANCE_INACCURACY
    ) {
      return 'inaccuracy';
    }

    return null;
  }

  function parseFen(fen) {
    if (!fen) return null;

    const board = [];

    for (const row of fen.split(' ')[0].split('/')) {
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') {
          for (let i = 0; i < Number(ch); i++) {
            board.push(null);
          }
        } else {
          board.push(ch);
        }
      }
    }

    return board.length === 64 ? board : null;
  }

  function squareIndex(square) {
    if (!square || square.length !== 2) return -1;

    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]);

    if (
      file < 0 ||
      file > 7 ||
      rank < 1 ||
      rank > 8
    ) {
      return -1;
    }

    return (8 - rank) * 8 + file;
  }

  function pieceValue(piece) {
    if (!piece) return 0;

    const type =
      typeof piece === 'string'
        ? piece.toLowerCase()
        : String(piece.type).toLowerCase();

    switch (type) {
      case 'p': return 1;
      case 'n': return 3;
      case 'b': return 3;
      case 'r': return 5;
      case 'q': return 9;
      case 'k': return 100;
      default: return 0;
    }
  }

  function chessWithTurn(fen, color) {
    if (!fen) return null;

    const parts =
      String(fen).trim().split(/\s+/);

    if (parts.length < 6) {
      return null;
    }

    parts[1] = color;
    parts[3] = '-';

    try {
      return new globalThis.LGRChess(
        parts.join(' '),
        { skipValidation: true }
      );
    } catch {
      return null;
    }
  }

  function hasLegalCaptureOn(
    fen,
    color,
    square
  ) {
    const position =
      chessWithTurn(fen, color);

    if (!position) {
      return false;
    }

    try {
      return position
        .moves({ verbose: true })
        .some(
          move =>
            move.to === square &&
            Boolean(move.captured)
        );
    } catch {
      return false;
    }
  }

  /*
   * Chess.com-style piece-offer and material-sacrifice helpers.
   * Material values follow the research convention used by the
   * Mute / En Croissant reference implementations:
   * pawn 90, knight 300, bishop 300, rook 500, queen 1000.
   */
  const PIECE_MATERIAL_CP = {
    p: 90,
    n: 300,
    b: 300,
    r: 500,
    q: 1000,
    k: 0
  };

  const NAIVE_MATERIAL_CACHE_LIMIT = 512;
  const naiveMaterialCache = new Map();

  const BRILLIANT_MAX_WIN_CHANCE_LOSS = 0.10;
  const BRILLIANT_ROUTINE_WIN_CP = 600;
  const BRILLIANT_MIN_MATERIAL_LOSS_CP = 100;
  const BRILLIANT_MIN_BEST_GAP_PAWNS = 0.20;

  function pieceMaterialCp(piece) {
    if (!piece) return 0;

    const type =
      typeof piece === 'string'
        ? piece.toLowerCase()
        : String(piece.type).toLowerCase();

    return PIECE_MATERIAL_CP[type] ?? 0;
  }

  function rawLegalMoves(board) {
    try {
      if (
        typeof board._moves === 'function'
      ) {
        return board._moves({ legal: true });
      }
    } catch {
      /* fall through */
    }

    return [];
  }

  function pieceMaterialFromCell(cell) {
    if (!cell) return 0;
    return PIECE_MATERIAL_CP[cell.type] ?? 0;
  }

  function boardMaterialCp(board) {
    if (!board) return 0;

    try {
      if (
        typeof board.isCheck === 'function' &&
        board.isCheck() &&
        rawLegalMoves(board).length === 0
      ) {
        return -10000;
      }

      const turn = board.turn();
      const cells = board._board;
      let score = 0;

      if (cells) {
        for (let i = 0; i < 128; i++) {
          if (i & 136) continue;

          const cell = cells[i];

          if (!cell) continue;

          const value =
            pieceMaterialFromCell(cell);

          score +=
            cell.color === turn
              ? value
              : -value;
        }
      } else {
        for (const row of board.board()) {
          for (const cell of row) {
            if (!cell) continue;

            const value =
              pieceMaterialFromCell(cell);

            score +=
              cell.color === turn
                ? value
                : -value;
          }
        }
      }

      return score;
    } catch {
      return 0;
    }
  }

  function capturedValueCp(board, move) {
    try {
      const target = board._board?.[move.to];

      if (
        target &&
        target.color !== board.turn()
      ) {
        return pieceMaterialFromCell(target);
      }

      if (
        move.piece === 'p' &&
        (move.flags & 8)
      ) {
        return 90;
      }
    } catch {
      /* ignore malformed positions */
    }

    return 0;
  }

  function applyRawMove(board, move) {
    try {
      board._makeMove(move);
      return true;
    } catch {
      return false;
    }
  }

  function undoRawMove(board) {
    try {
      board._undoMove();
    } catch {
      /* ignore undo failures */
    }
  }

  function exchangeGainCp(
    board,
    target,
    depth
  ) {
    if (depth <= 0) return 0;

    const moves = rawLegalMoves(board);
    let best = 0;

    for (const move of moves) {
      if (move.to !== target) continue;

      const captured = capturedValueCp(board, move);

      if (!captured) continue;

      const promotionBonus =
        move.promotion
          ? pieceMaterialCp(move.promotion) - 90
          : 0;
      const gain =
        captured + promotionBonus;

      if (gain <= best) continue;

      if (!applyRawMove(board, move)) {
        continue;
      }

      let reply = 0;

      try {
        reply = exchangeGainCp(
          board,
          target,
          depth - 1
        );
      } catch {
        reply = 0;
      }

      undoRawMove(board);

      const net = gain - reply;

      if (net > best) {
        best = net;
      }
    }

    return best;
  }

  function hasPieceOfferBoards(
    beforeBoard,
    afterBoard
  ) {
    if (!beforeBoard || !afterBoard) {
      return false;
    }

    try {
      if (
        afterBoard.isCheckmate() ||
        afterBoard.isStalemate()
      ) {
        return false;
      }
    } catch {
      return false;
    }

    const credit = Math.max(
      0,
      -boardMaterialCp(afterBoard) -
        boardMaterialCp(beforeBoard)
    );
    const moverColor = beforeBoard.turn();
    const seen = new Set();
    const targets = [];

    try {
      for (const move of rawLegalMoves(afterBoard)) {
        if (!move.captured) continue;

        const target =
          afterBoard._board?.[move.to];

        if (
          !target ||
          target.color !== moverColor ||
          target.type === 'p' ||
          target.type === 'k'
        ) {
          continue;
        }

        if (seen.has(move.to)) continue;

        seen.add(move.to);
        targets.push(move.to);
      }
    } catch {
      return false;
    }

    for (const square of targets) {
      if (
        exchangeGainCp(
          afterBoard,
          square,
          MAX_EXCHANGE_DEPTH
        ) >
        credit +
          BRILLIANT_MIN_MATERIAL_LOSS_CP
      ) {
        return true;
      }
    }

    return false;
  }

  function hasPieceOfferFens(
    beforeFen,
    afterFen
  ) {
    try {
      const Chess = globalThis.LGRChess;

      if (typeof Chess !== 'function') {
        return false;
      }

      return hasPieceOfferBoards(
        new Chess(beforeFen),
        new Chess(afterFen)
      );
    } catch {
      return false;
    }
  }

  function qsearchMaterialCp(
    board,
    alpha,
    beta
  ) {
    const stand = boardMaterialCp(board);

    if (stand >= beta) return beta;

    alpha = Math.max(alpha, stand);

    const moves = rawLegalMoves(board);
    const captures = [];

    for (const move of moves) {
      const value = capturedValueCp(board, move);

      if (value > 0) {
        captures.push({ move, value });
      }
    }

    captures.sort((a, b) => b.value - a.value);

    for (const entry of captures) {
      if (!applyRawMove(board, entry.move)) {
        continue;
      }

      let score;

      try {
        score = -qsearchMaterialCp(
          board,
          -beta,
          -alpha
        );
      } catch {
        score = alpha;
      }

      undoRawMove(board);

      if (score >= beta) return beta;

      if (score > alpha) alpha = score;
    }

    return alpha;
  }

  function naiveMaterial(fen) {
    if (!fen) return 0;

    if (naiveMaterialCache.has(fen)) {
      return naiveMaterialCache.get(fen);
    }

    let result = 0;

    try {
      const Chess = globalThis.LGRChess;

      if (typeof Chess !== 'function') {
        return 0;
      }

      const board = new Chess(fen);
      const moves = rawLegalMoves(board);

      if (!moves.length) {
        result = board.isCheck()
          ? -10000
          : 0;
      } else {
        let best = -10000;

        for (const move of moves) {
          if (!applyRawMove(board, move)) {
            continue;
          }

          let value;

          try {
            value = -qsearchMaterialCp(
              board,
              -10000,
              10000
            );
          } catch {
            value = 0;
          }

          undoRawMove(board);

          if (value > best) {
            best = value;
          }
        }

        result = best || 0;
      }
    } catch {
      result = 0;
    }

    if (
      naiveMaterialCache.size >=
      NAIVE_MATERIAL_CACHE_LIMIT
    ) {
      const firstKey =
        naiveMaterialCache
          .keys()
          .next().value;

      naiveMaterialCache.delete(firstKey);
    }

    naiveMaterialCache.set(fen, result);
    return result;
  }

  function isMaterialSacrifice(
    beforeFen,
    afterFen
  ) {
    try {
      const Chess = globalThis.LGRChess;

      if (typeof Chess !== 'function') {
        return false;
      }

      const afterBoard = new Chess(afterFen);

      if (
        afterBoard.isCheckmate() ||
        afterBoard.isStalemate() ||
        afterBoard.isInsufficientMaterial()
      ) {
        return false;
      }

      return (
        naiveMaterial(beforeFen) >
        -naiveMaterial(afterFen) + 100
      );
    } catch {
      return false;
    }
  }

  function normalizedCp(score) {
    if (!score) return null;

    if (score.type === 'mate') {
      return score.value > 0
        ? 1000
        : -1000;
    }

    return Math.max(
      -1000,
      Math.min(1000, score.value)
    );
  }

  function square88(square) {
    if (
      typeof square !== 'string' ||
      square.length < 2
    ) {
      return -1;
    }

    const file =
      square.charCodeAt(0) - 97;
    const rank = Number(square[1]);

    if (
      file < 0 || file > 7 ||
      rank < 1 || rank > 8
    ) {
      return -1;
    }

    return (8 - rank) * 16 + file;
  }

  function applyUciToBoard(board, uci) {
    if (
      !board ||
      typeof uci !== 'string' ||
      uci.length < 4
    ) {
      return false;
    }

    try {
      const from = square88(uci.slice(0, 2));
      const to = square88(uci.slice(2, 4));
      const promotion =
        uci.length > 4
          ? uci[4].toLowerCase()
          : undefined;

      for (const move of rawLegalMoves(board)) {
        if (
          move.from !== from ||
          move.to !== to
        ) {
          continue;
        }

        if (
          promotion &&
          move.promotion !== promotion
        ) {
          continue;
        }

        board._makeMove(move);
        return true;
      }
    } catch {
      /* ignore invalid UCI */
    }

    return false;
  }

  function isBrilliant(
    parentEval,
    ev,
    parent,
    node,
    playedMove,
    loss,
    bestScore,
    playedScore,
    childScore,
    secondScore
  ) {
    try {
      /*
       * ================================================
       * BRILLIANT - CHESS.COM-INSPIRED OFFER HEURISTIC
       * ================================================
       *
       * 1. Engine quality:
       *    - raw pawn loss <= 0.50
       *    - child win-chance loss <= 5 points (0.10 raw)
       *    - resulting score >= -1.00 pawns
       *    - best score < +5.00 unless a forced mate is
       *      preserved
       *    - move is clearly best unless it gives mate
       *      (best-minus-second >= 0.20 pawns)
       *
       * 2. Sacrifice:
       *    - after the move the opponent has a legal
       *      capture of a non-pawn/piece where the static
       *      exchange gain exceeds the mover's immediate
       *      material gain by at least one pawn. The
       *      offered piece may be different from the moved
       *      piece.
       *
       * 3. Safe-alternative veto:
       *    - no other evaluated root at least +6.00 that
       *      lacks such a piece offer.
       *
       * 4. Corroboration:
       *    - the broader capture material check says the
       *      mover gave up material, or the resulting
       *      position is a forced mate for the mover.
       */
      if (
        !Number.isFinite(loss) ||
        loss > BRILLIANT_MAX_LOSS_PAWNS
      ) {
        return false;
      }

      if (!bestScore || !childScore) {
        return false;
      }

      const bestNumeric =
        numericScore(bestScore);
      const childNumeric =
        numericScore(childScore);

      if (
        bestNumeric === null ||
        childNumeric === null
      ) {
        return false;
      }

      if (
        childNumeric <
        BRILLIANT_MIN_PLAYED_SCORE_PAWNS * 100
      ) {
        return false;
      }

      const bestWinning =
        winningChances(bestScore);
      const childWinning =
        winningChances(childScore);

      if (
        bestWinning === null ||
        childWinning === null
      ) {
        return false;
      }

      const childWinChanceLoss =
        Math.max(
          0,
          bestWinning - childWinning
        );

      if (
        childWinChanceLoss >
        BRILLIANT_MAX_WIN_CHANCE_LOSS +
          WINNING_CHANCE_EPSILON
      ) {
        return false;
      }

      const winningMateAfter =
        childScore.type === 'mate' &&
        childScore.value > 0;
      const preservesForcedMate =
        bestScore.type === 'mate' &&
        bestScore.value > 0 &&
        winningMateAfter;

      if (
        bestNumeric >=
          BRILLIANT_MAX_BEST_SCORE_PAWNS * 100 &&
        !preservesForcedMate
      ) {
        return false;
      }

      if (!winningMateAfter) {
        const secondNumeric =
          numericScore(secondScore);
        const gap =
          secondNumeric === null
            ? Infinity
            : (bestNumeric - secondNumeric) /
              100;

        if (
          gap <
          BRILLIANT_MIN_BEST_GAP_PAWNS
        ) {
          return false;
        }
      }

      const Chess =
        globalThis.LGRChess;

      if (
        typeof Chess !== 'function'
      ) {
        return false;
      }

      const parentFen =
        parent?.fen ??
        parentEval?.fen ??
        null;

      const childFen =
        node?.fen ??
        ev?.fen ??
        null;

      if (
        !parentFen ||
        !childFen
      ) {
        return false;
      }

      let before;
      let after;

      try {
        before = new Chess(parentFen);
        after = new Chess(childFen);
      } catch {
        return false;
      }

      if (
        !hasPieceOfferBoards(
          before,
          after
        )
      ) {
        return false;
      }

      /*
       * Safe-alternative veto: if another evaluated root
       * is already clearly winning (+6.00) but does not
       * contain a piece offer, do not award Brilliant.
       */
      const pvs =
        Array.isArray(parentEval?.pvs)
          ? parentEval.pvs
          : [];
      const moverIsWhite =
        before.turn() === 'w';

      for (const pv of pvs) {
        const altUci =
          pv?.moves?.[0];

        if (
          !altUci ||
          altUci === playedMove
        ) {
          continue;
        }

        const altScore =
          scoreForMover(
            parseScore(pv),
            moverIsWhite
          );
        const altNorm =
          normalizedCp(altScore);

        if (
          altNorm === null ||
          altNorm <
            BRILLIANT_ROUTINE_WIN_CP
        ) {
          continue;
        }

        let altAfter;

        try {
          altAfter = new Chess(parentFen);
        } catch {
          continue;
        }

        if (
          !applyUciToBoard(
            altAfter,
            altUci
          )
        ) {
          continue;
        }

        if (
          !hasPieceOfferBoards(
            before,
            altAfter
          )
        ) {
          return false;
        }
      }

      /*
       * Corroboration guard: the broader capture-only
       * material check must agree, or the resulting
       * position must be a forced mate for the mover.
       */
      if (
        !winningMateAfter &&
        !isMaterialSacrifice(
          parentFen,
          childFen
        )
      ) {
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }


  function classify(ctrl, ev, path, threatMode) {
    try {
      if (
        threatMode ||
        !ev ||
        !ctrl
      ) {
        return null;
      }

      const nodes =
        ctrl.tree.getNodeList(path);

      if (
        !nodes ||
        nodes.length < 2
      ) {
        return null;
      }

      const node =
        nodes[nodes.length - 1];

      const parent =
        nodes[nodes.length - 2];

      const parentEval =
        parent?.ceval;

      if (
        !node?.uci ||
        !parentEval
      ) {
        return null;
      }

      const playedMove =
        node.uci;

      const pvs =
        Array.isArray(parentEval.pvs)
          ? parentEval.pvs
          : [];

      if (!pvs.length) {
        return null;
      }

      /*
       * Lichess ceval scores are WHITE POV.
       * Convert exactly once to the mover's POV while
       * preserving whether each score is CP or mate.
       */
      const parentPly =
        Number.isFinite(parent?.ply)
          ? parent.ply
          : Math.max(0, nodes.length - 2);

      const moverIsWhite =
        parentPly % 2 === 0;

      const moverScore = value =>
        scoreForMover(
          parseScore(value),
          moverIsWhite
        );

      const bestPv =
        pvs[0] ?? null;

      const secondPv =
        pvs[1] ?? null;

      const bestMove =
        bestPv?.moves?.[0] ??
        parentEval.bestmove ??
        null;

      if (!bestMove) {
        return null;
      }

      const bestScore =
        moverScore(bestPv) ??
        moverScore(parentEval);

      const secondScore =
        moverScore(secondPv);

      if (!bestScore) {
        return null;
      }

      /*
       * Determine actual rank inside MultiPV.
       */
      let rank = null;

      for (let i = 0; i < pvs.length; i++) {
        if (
          pvs[i]?.moves?.[0] ===
          playedMove
        ) {
          rank = i + 1;
          break;
        }
      }

      /*
       * If it is engine bestmove but was omitted from
       * the MultiPV array, it is still Best.
       */
      if (
        rank === null &&
        playedMove === bestMove
      ) {
        rank = 1;
      }

      /*
       * Evaluation of the resulting position (always the
       * child node evaluation), plus the played-move score.
       */
      const afterWhite =
        parseScore(ev);
      const childScore =
        afterWhite
          ? scoreForMover(
              afterWhite,
              moverIsWhite
            )
          : null;

      /*
       * Played move evaluation.
       */
      let playedScore = null;

      for (const pv of pvs) {
        if (
          pv?.moves?.[0] ===
          playedMove
        ) {
          const score =
            moverScore(pv);

          if (score) {
            playedScore = score;
            break;
          }
        }
      }

      /*
       * If absent from MultiPV, evaluate the resulting node.
       */
      if (!playedScore) {
        playedScore = childScore;
      }

      if (!playedScore) {
        return null;
      }

      const bestNumeric =
        numericScore(bestScore);

      const playedNumeric =
        numericScore(playedScore);

      if (
        bestNumeric === null ||
        playedNumeric === null
      ) {
        return null;
      }

      const secondNumeric =
        numericScore(secondScore);

      /*
       * Raw pawn loss is still used for the Great gap,
       * Brilliant quality gate, and Excellent rule.
       */
      const loss =
        Math.max(
          0,
          (bestNumeric - playedNumeric) /
            100
        );

      const bestWinningChances =
        winningChances(bestScore);

      const playedWinningChances =
        winningChances(playedScore);

      if (
        bestWinningChances === null ||
        playedWinningChances === null
      ) {
        return null;
      }

      const winChanceLoss =
        Math.max(
          0,
          bestWinningChances -
            playedWinningChances
        );

      const error =
        classifyError(
          bestScore,
          playedScore,
          winChanceLoss
        );

      /*
       * ------------------------------------------------------
       * BOOK
       * ------------------------------------------------------
       */
      const moveSequence =
        nodes
          .slice(1)
          .map(n => n.uci)
          .filter(Boolean)
          .join(' ');

      if (
        globalThis.LGR_OPENING_BOOK?.[
          moveSequence
        ]
      ) {
        return {
          classification: 'book',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * BRILLIANT
       * Genuine piece sacrifice plus quality conditions.
       * Higher priority than Great.
       * ------------------------------------------------------
       */
      if (
        isBrilliant(
          parentEval,
          ev,
          parent,
          node,
          playedMove,
          loss,
          bestScore,
          playedScore,
          childScore,
          secondScore
        )
      ) {
        return {
          classification: 'brilliant',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * GREAT
       * Best move AND second PV is at least 2.00 worse.
       * ------------------------------------------------------
       */
      if (
        rank === 1 &&
        secondNumeric !== null &&
        (bestNumeric - secondNumeric) /
          100 >=
          GREAT_GAP_PAWNS
      ) {
        return {
          classification: 'great',
          uci: playedMove,
          bestMove,
          loss: 0,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * BEST
       * ------------------------------------------------------
       */
      if (rank === 1) {
        return {
          classification: 'best',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * MISS
       * The player had a genuinely winning best move and
       * played a move that is no longer winning, losing
       * meaningful winning chances.
       * ------------------------------------------------------
       */
      if (
        bestNumeric >=
          MISS_MIN_BEST_SCORE_PAWNS * 100 &&
        playedNumeric <=
          MISS_MAX_PLAYED_SCORE_PAWNS * 100 &&
        winChanceLoss +
          WINNING_CHANCE_EPSILON >=
          MISS_MIN_WIN_CHANCE_LOSS
      ) {
        return {
          classification: 'miss',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * BLUNDER / MISTAKE / INACCURACY
       * Lichess winning-chance thresholds, or mate rules.
       * Checked before Excellent.
       * ------------------------------------------------------
       */
      if (error === 'blunder') {
        return {
          classification: 'blunder',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      if (error === 'mistake') {
        return {
          classification: 'mistake',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      if (error === 'inaccuracy') {
        return {
          classification: 'inaccuracy',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * EXCELLENT
       * Second or third best AND <= 0.50 pawns lost,
       * with no generic error above.
       * ------------------------------------------------------
       */
      if (
        (rank === 2 || rank === 3) &&
        loss <= EXCELLENT_MAX_LOSS_PAWNS
      ) {
        return {
          classification: 'excellent',
          uci: playedMove,
          bestMove,
          loss,
          depth: ev.depth ?? 0
        };
      }

      /*
       * ------------------------------------------------------
       * GOOD
       * ------------------------------------------------------
       */
      return {
        classification: 'good',
        uci: playedMove,
        bestMove,
        loss,
        depth: ev.depth ?? 0
      };

    } catch {
      return null;
    }
  }


  function currentOrientation(ctrl) {
    try {
      const orientation =
        ctrl.getOrientation?.();

      if (
        orientation === 'white' ||
        orientation === 'black'
      ) {
        return orientation;
      }
    } catch (error) {
      reportError(
        'could not read board orientation',
        error
      );
    }

    try {
      const orientation =
        ctrl.chessground?.state
          ?.orientation;

      if (
        orientation === 'white' ||
        orientation === 'black'
      ) {
        return orientation;
      }
    } catch (error) {
      reportError(
        'could not read chessground orientation',
        error
      );
    }

    return 'white';
  }

  function clearReview() {
    if (lastSentKey === null) {
      return;
    }

    lastSentKey = null;
    send({ type: 'clear' });
  }

  function emitReview(ctrl, review) {
    if (!review) {
      clearReview();
      return;
    }

    const payload = {
      type: 'move-review',
      ...review,
      orientation:
        currentOrientation(ctrl)
    };

    const key =
      `${payload.uci}:${payload.classification}:${payload.orientation}`;

    if (key === lastSentKey) {
      return;
    }

    lastSentKey = key;
    send(payload);
  }

  function evaluateAndEmit(
    ctrl,
    ev,
    path,
    threatMode
  ) {
    try {
      /*
       * Ignore evaluations for a position that is no
       * longer the active analysis path.
       */
      if (path !== ctrl.path) {
        return;
      }

      if (threatMode || !ev) {
        clearReview();
        return;
      }

      const review =
        classify(
          ctrl,
          ev,
          path,
          threatMode
        );

      emitReview(ctrl, review);
    } catch (error) {
      reportError(
        'move review evaluation failed',
        error
      );
      clearReview();
    }
  }

  function emitFromCurrentNode(ctrl) {
    try {
      const threatMode =
        typeof ctrl.threatMode ===
        'function'
          ? Boolean(ctrl.threatMode())
          : false;

      if (threatMode) {
        clearReview();
        return;
      }

      const ev = ctrl.node?.ceval;

      if (!ev) {
        clearReview();
        return;
      }

      const review =
        classify(
          ctrl,
          ev,
          ctrl.path,
          false
        );

      emitReview(ctrl, review);
    } catch (error) {
      reportError(
        'could not update badge after navigation',
        error
      );
      clearReview();
    }
  }

  function hook(ctrl) {
    if (
      !ctrl ||
      typeof ctrl !== 'object'
    ) {
      return false;
    }

    /*
     * Already hooked (for example after a retry or
     * a controller check): report success so the
     * retry loop stops instead of installing a
     * second set of wrappers.
     */
    if (ctrl[HOOK_FLAG]) {
      return true;
    }

    if (!isController(ctrl)) {
      return false;
    }

    const originalOnNewCeval =
      ctrl.onNewCeval;

    const originalJump =
      typeof ctrl.jump === 'function'
        ? ctrl.jump
        : null;

    const originalToggleThreatMode =
      typeof ctrl.toggleThreatMode ===
      'function'
        ? ctrl.toggleThreatMode
        : null;

    try {
      ctrl.onNewCeval =
        function (
          ev,
          path,
          threatMode
        ) {
          const result =
            originalOnNewCeval.call(
              this,
              ev,
              path,
              threatMode
            );

          evaluateAndEmit(
            this,
            ev,
            path,
            threatMode
          );

          return result;
        };
    } catch (error) {
      reportError(
        'could not hook onNewCeval',
        error
      );
      return false;
    }

    if (originalJump) {
      try {
        ctrl.jump = function (path) {
          const result =
            originalJump.call(
              this,
              path
            );

          emitFromCurrentNode(this);

          return result;
        };
      } catch (error) {
        reportError(
          'could not hook jump',
          error
        );
      }
    }

    if (originalToggleThreatMode) {
      try {
        ctrl.toggleThreatMode =
          function (value) {
            const result =
              originalToggleThreatMode.call(
                this,
                value
              );

            emitFromCurrentNode(this);

            return result;
          };
      } catch (error) {
        reportError(
          'could not hook toggleThreatMode',
          error
        );
      }
    }

    ctrl[HOOK_FLAG] = true;
    debug('analysis controller hooked');
    return true;
  }

  function isController(value) {
    return Boolean(
      value &&
      typeof value === 'object' &&
      typeof value.onNewCeval ===
        'function' &&
      value.tree &&
      typeof value.tree.getNodeList ===
        'function'
    );
  }

  function getController() {
    /*
     * Current Lichess assigns the analysis controller to
     * window.site.analysis, while window.lichess.analysis
     * is only the small public API (playUci, navigate,
     * data). Older builds exposed the controller through
     * window.lichess.analysis.navigate.ctrl.
     */
    const candidates = [
      window.site?.analysis,
      window.lichess?.analysis
        ?.navigate?.ctrl,
      window.lichess?.analysis?.ctrl,
      window.lichess?.analysis
    ];

    for (const candidate of candidates) {
      if (isController(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  let retryTimer = null;
  let attempts = 0;
  const MAX_ATTEMPTS = 60;

  function tryHook() {
    const ctrl = getController();

    if (ctrl && hook(ctrl)) {
      debug('controller ready');
      return true;
    }

    return false;
  }

  function scheduleRetry() {
    if (retryTimer !== null) {
      return;
    }

    if (attempts >= MAX_ATTEMPTS) {
      debug(
        'analysis controller not found after retries'
      );

      if (
        document.querySelector(
          'main.analyse'
        )
      ) {
        console.warn(
          '[Lichess Game Review] Analysis controller was not found; badges are inactive on this page.'
        );
      }

      return;
    }

    const delay = Math.min(
      1000,
      100 *
        Math.pow(
          2,
          Math.min(attempts, 4)
        )
    );

    attempts++;
    retryTimer = setTimeout(() => {
      retryTimer = null;

      if (!tryHook()) {
        scheduleRetry();
      }
    }, delay);
  }

  function start() {
    if (tryHook()) {
      return;
    }

    if (retryTimer === null) {
      attempts = 0;
      scheduleRetry();
    }
  }

  window.addEventListener(
    'pagehide',
    () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    },
    { once: true }
  );

  if (
    document.readyState ===
    'loading'
  ) {
    document.addEventListener(
      'DOMContentLoaded',
      start,
      { once: true }
    );
  } else {
    start();
  }
})();
