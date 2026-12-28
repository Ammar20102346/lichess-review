# Lichess Game Review

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Ammar20102346/lichess-review?label=release)](https://github.com/Ammar20102346/lichess-review/releases)
[![Manifest V3](https://img.shields.io/badge/manifest-v3-blue)](manifest.json)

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

The Brilliant rule is intentionally simple: a good move that leaves a real piece sacrifice. A move qualifies when both of these hold:

1. **Move quality:** raw engine loss is at most `0.50` pawns and the resulting position is not worse than `-1.00` pawns (a forced mate against the player fails). Close top-engine alternatives and near-best moves are allowed; the move does not have to be uniquely best, and sacrifices in already-winning positions are allowed.
2. **Sacrifice:** after the move the opponent has at least one legal capture of one of the mover's non-pawn, non-king pieces such that the static exchange gain on that square exceeds the mover's immediate material gain (capture plus promotion) by at least one pawn. Material values are pawn `90`, knight/bishop `300`, rook `500`, queen `1000`. The offered piece may be different from the moved piece, so pawn moves and quiet moves can qualify when they leave another piece offered.

The exchange search honors legal replies and recaptures, so protected sacrifices with a net material loss count, pinned attackers that cannot legally capture do not count, and ordinary equal exchanges are rejected. This is a heuristic, not a claim to reproduce Chess.com's private, rating-dependent algorithm. Thresholds are named constants near the top of `page.js`.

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
- The images in `assets/chesscom/` originate from the original project; check their redistribution rights before reusing them elsewhere.
- The extension hooks into Lichess's frontend analysis controller. Lichess can change these internal APIs without notice, so compatibility needs to be retested when Lichess updates its frontend.

### Reference behavior

- [Lichess `Advice.scala`](https://github.com/lichess-org/lila/blob/master/modules/tree/src/main/Advice.scala)
- [Lichess `winningChances.ts`](https://github.com/lichess-org/lila/blob/master/ui/lib/src/ceval/winningChances.ts)
- [Chess.com move-classification documentation](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc)

## License

MIT — see [`LICENSE`](LICENSE). The badge images under `assets/chesscom/` originate from the original project; see the redistribution note above before reusing them elsewhere.

## Related projects

- **[Aster Shell](https://github.com/Ammar20102346/aster-shell)** — Rust + GTK4 Wayland desktop shell for Hyprland.
- **[clipvault](https://github.com/Ammar20102346/clipvault)** — Wayland clipboard history manager in Rust.
- **[GRUB Carousel](https://github.com/Ammar20102346/grub-carousel)** — turns HTML pages and images into a graphical GRUB UEFI boot menu.
- **[n](https://github.com/Ammar20102346/n-notes)** — terminal notes and tasks with SQLite FTS5 search and static HTML export.
