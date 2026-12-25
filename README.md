# Lichess Game Review

A browser extension prototype that adds move-review badges and destination-square highlights to Lichess analysis boards. It reads Lichess engine evaluations and applies the classification rules implemented in `page.js`.

> This is an independent, experimental project. It is not affiliated with or endorsed by Lichess or Chess.com. Its move labels are custom heuristics, not an official implementation of either site's review system.

## Features

- Move labels such as Book, Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Miss, and Blunder.
- Lichess-style winning-chance error thresholds for Inaccuracy, Mistake, and Blunder, with separate mate-created, mate-lost, and mate-delayed handling.
- Great requires the best move to lead the second MultiPV line by at least 2.00 pawns.
- Brilliant uses a piece-sacrifice heuristic based on legal captures, recaptures, and a static-exchange-style net material check.
- Destination-square tint in the classification's color at 35% opacity, rendered separately from the badge so pieces and the icon are not faded.
- Opening lookup using the included Lichess chess-openings data.
- Badge and square-highlight size and position follow the board square and are recalculated on resize, browser zoom, orientation flips, and board replacement.

## Install as an unpacked extension

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Select **Load Temporary Add-on**.
3. Choose this folder's `manifest.json` file.

### Chromium-based browsers

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose this folder.

The extension is configured to run on `https://lichess.org/*`.

## Move classification pipeline

Rules are evaluated in this order so a later rule cannot mask an earlier one:

1. **Book** — the played sequence is in the bundled opening book.
2. **Brilliant** — a genuine piece sacrifice that also meets the engine-quality conditions below.
3. **Great** — rank 1 with a second MultiPV line at least 2.00 pawns worse (`1.99` is Best; no second PV is Best).
4. **Best** — rank 1.
5. **Miss** — a genuinely winning opportunity was lost.
6. **Blunder / Mistake / Inaccuracy** — Lichess winning-chance thresholds or mate rules.
7. **Excellent** — rank 2 or 3 with at most 0.50 pawns of raw engine loss and no error above.
8. **Good** — everything else.

### Winning-chance error model

Error classification converts both evaluations to the mover's point of view and uses Lichess's winning-chances curve after clamping centipawns to `[-1000, 1000]`:

```text
rawWinningChances(cp) =
  2 / (1 + exp(-0.00368208 * clamp(cp, -1000, 1000))) - 1

winChanceLoss = max(0, bestMoveWinningChances - playedMoveWinningChances)
```

Thresholds are inclusive and applied from most to least severe:

| Classification | Winning-chance loss |
|---|---:|
| Blunder | `>= 0.30` |
| Mistake | `>= 0.20` |
| Inaccuracy | `>= 0.10` |

Because the model uses winning chances rather than fixed centipawn loss, dropping from `+10` to `+8` is not treated like collapsing from equal to `-2`.

### Mate handling

Scores retain whether they came from centipawns or a forced mate; mate evaluations do not pass through the centipawn winning-chance formula as arbitrary `±100000` values.

- **Mate Created** (the move allows an unavoidable mate against the player):
  - best score `< -999 cp` → Inaccuracy
  - best score `< -700 cp` → Mistake
  - otherwise → Blunder
- **Mate Lost** (the player had a forced mate and lost it):
  - resulting score `> +999 cp` → Inaccuracy
  - resulting score `> +700 cp` → Mistake
  - otherwise → Blunder
- **Mate Delayed** (the player still has a forced mate but it takes longer) does not add an error.

### Great

A played move is Great when it is rank 1 and:

```text
bestScore - secondScore >= 2.00 pawns
```

If MultiPV has no second line, the move remains Best. Brilliant takes priority over Great.

### Brilliant heuristic

The Brilliant rule follows a Chess.com/Mute-inspired piece-offer model. It is deliberately heuristic, not a claim to reproduce Chess.com's private, rating-dependent algorithm. A move qualifies when all of these hold:

1. Raw engine loss is at most `0.50` pawns.
2. The child-position winning-chance loss is at most `0.10` raw (`5` points on the 0-100 winning-chances scale).
3. The resulting position is not bad: child score `>= -1.00` pawns.
4. The position was not already completely winning: best score `< +5.00` pawns. A mating sacrifice that preserves a forced mate is exempt.
5. The move is clearly best unless it gives mate: best-minus-second gap `>= 0.20` pawns. If there is no second PV, the gap check passes.
6. After the move, the opponent has at least one legal capture of one of the mover's non-pawn, non-king pieces such that the static exchange gain on that square exceeds the mover's immediate material gain (capture plus promotion) by at least one pawn. Material values are pawn `90`, knight/bishop `300`, rook `500`, queen `1000`. The offered piece may be different from the moved piece, so pawn and quiet moves can qualify when they leave another piece offered.
7. No other evaluated root at or above `+6.00` pawns lacks such a piece offer (safe-alternative veto).
8. Corroboration guard: either the capture-only material search agrees that material was given up (`M(before) > -M(after) + 100`), or the resulting position is a forced win by mate for the mover.

This mirrors the public Mute v3 / En Croissant-inspired structure referenced by recent Chess.com research: a legal piece offer, engine-quality gates, a safe-alternative veto, and a broader material/mate guard. It is stricter than simply asking whether a piece is attacked, which prevents ordinary exchanges and attacked pieces from becoming false Brilliants.

Validation against a 100-move Chess.com Brilliant benchmark and 10,456 labeled Chess.com moves from `open-brilly-finder` showed the intended precision-first tradeoff: the rule improves both detection and false positives over the previous narrow rule while remaining conservative. Thresholds are named constants near the top of `page.js` for calibration against real games.

### Miss heuristic

Miss requires all three conditions:

1. The best alternative was genuinely winning: `bestScore >= +3.00` pawns (a positive forced mate counts as winning).
2. The played move left the player equal, only slightly better, or worse: `playedScore <= +1.00` pawns.
3. The move caused a meaningful winning-chance loss: `winChanceLoss >= 0.10`.

Losing a forced mate also qualifies when the resulting position is no longer winning. When Miss applies, it takes priority over generic Blunder/Mistake labels. Like Brilliant, Miss is a calibrated heuristic rather than a replica of Chess.com's private, rating-dependent thresholds.

## Square highlighting

For the destination square of the played move, `content.js` renders a separate non-interactive `.lgr-square-highlight` element alongside the `.lgr-move-badge` image. The highlight:

- Covers exactly one board square.
- Uses the classification color from the centralized `CLASSIFICATION_COLORS` map at `opacity: 0.35`.
- Sits above the board background (`z-index: 1`) but below pieces and the badge.
- Never captures pointer input.
- Follows the badge through resize, zoom, board orientation changes, board replacement, navigation clears, threat mode, and missing evaluations.

## Project files

- `manifest.json` — extension manifest.
- `page.js` — reads Lichess analysis state and classifies the current move.
- `content.js` — draws the destination-square highlight and classification badge on the board.
- `style.css` — highlight and badge styling.
- `chess-lib.js` — bundled chess.js runtime used by the Brilliant heuristic.
- `opening-book.js` / `opening-book.json` — generated opening lookup data.
- `openings/` — source opening data and its upstream documentation.
- `assets/chesscom/` — badge images carried over from the original project.

## Development notes

- Run the test suite with `node --test tests/page.test.js tests/content.test.js`.
- `chess-lib.js` is a bundled browser build of `chess.js` 1.4.0; the license notice is included in the bundle.
- The opening-name dataset in `openings/` documents its CC0 dedication in `openings/README.md`.
- Check the redistribution rights for the images in `assets/chesscom/` before publishing this repository publicly.
- The extension hooks into Lichess's frontend analysis controller. Lichess can change these internal APIs without notice, so compatibility needs to be retested when Lichess updates its frontend.

### Reference behavior

- [Lichess `Advice.scala`](https://github.com/lichess-org/lila/blob/master/modules/tree/src/main/Advice.scala)
- [Lichess `winningChances.ts`](https://github.com/lichess-org/lila/blob/master/ui/lib/src/ceval/winningChances.ts)
- [Chess.com move-classification documentation](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc)
