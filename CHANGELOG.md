# Changelog

## 0.2.9

- Simplified the Brilliant heuristic so it still requires a real sacrifice without being nearly impossible:
  - removed the best-versus-second `0.20`-pawn gap requirement, safe-alternative veto, win-chance sub-gate, and separate capture-only material corroboration search;
  - removed the already-completely-winning cutoff;
  - Brilliant now qualifies when the move loses at most `0.50` pawns, leaves a position not worse than `-1.00` pawns, and leaves the opponent a legal piece capture whose exchange gain exceeds the mover's immediate material gain by at least one pawn;
  - non-best near-optimal moves, close engine alternatives, poisoned-piece offers, and sacrifices in already-winning positions can now qualify.
- Added regression tests for the simplified rule, including the `Nxe5` opening sacrifice and the `Re1-d1` poisoned-bishop endgame offer.


## 0.2.8

- Reworked the Brilliant heuristic toward Chess.com/Mute v3-style offer rules:
  - any legal offer of a non-pawn piece now counts, including offers of a piece other than the moved piece;
  - the offer must beat the mover's immediate material gain by at least one pawn using Mute/En Croissant material values (`90/300/300/500/1000`);
  - added the safe-alternative veto for other evaluated roots `>= +6.00` without a piece offer;
  - added the capture-only material / winning-mate corroboration guard;
  - added a conservative `0.20`-pawn best-versus-second gap requirement (exempt for mating sacrifices);
  - retained the `0.50` pawn loss, `-1.00` resulting-score, and `< +5.00` already-winning gates; alpha-beta material search uses the bundled chess.js fast raw move APIs.
- Updated tests and documentation for the broader offer model (quiet moves and pawn moves that leave a piece offered can now be Brilliant).

## 0.2.7

- Added an exception to Brilliant for mating sacrifices that preserve a forced mate for the mover, so decisive queen sacrifices such as `35.Qb7` and `36.Qc7` are recognised even when the position was already winning by mate.
- Reduced the destination-square highlight opacity from 50% to 35%.

## 0.2.6

- Replaced fixed centipawn error thresholds with Lichess-style winning-chance thresholds: Inaccuracy `>= 0.10`, Mistake `>= 0.20`, Blunder `>= 0.30`.
- Preserved raw CP/mate score types and added mate-created, mate-lost, and mate-delayed handling using the `-999/-700` and `+999/+700` boundaries instead of passing mates through the centipawn formula.
- Raised the Great gap from `0.50` to `2.00` pawns; `1.99` is Best and a missing second PV is Best.
- Rebuilt Brilliant around legal captures and recaptures:
  - moved piece must be N/B/R/Q and not already legally capturable on its source square;
  - opponent must have a legal capture on the destination square (pinned attackers do not count);
  - a destination-square static-exchange-style calculation must show a genuine net material loss, allowing protected sacrifices while rejecting equal exchanges;
  - added `loss <= 0.50`, `playedScore >= -1.00`, and `bestScore < +5.00` quality conditions.
- Reworked Miss to require a winning best alternative (`>= +3.00`), a non-winning played result (`<= +1.00`), and `winChanceLoss >= 0.10`, with priority over generic Blunder/Mistake labels; losing a forced mate to a non-winning position can be Miss.
- Made the classification pipeline explicit: Book → Brilliant → Great → Best → Miss → Blunder/Mistake/Inaccuracy → Excellent → Good, so generic error checks run before Excellent.
- Added a destination-square highlight rendered as a separate non-interactive element at 50% opacity with centralized classification colors; it tracks resize, zoom, orientation flips, board replacement, and clearing without affecting pieces or the badge.
- Expanded page and content tests for winning-chance boundaries, mate handling, Great gaps, Brilliant sacrifice geometry, Miss conditions, highlight colors, positioning, lifecycle, and de-duplication.
- Updated README documentation for the Lichess-based error model and heuristic classification rules.

## 0.2.5

- Reduced move badge size from 56% to 44% of the square and placed it near the top-right corner with a negative inset (-10% of the square) so it stays close to the piece without covering its center.

## 0.2.4

- Added explicit `host_permissions` for `https://lichess.org/*` so Firefox/Zen reliably grants the site permission required to inject the content scripts after installation from AMO.
- Declared `browser_specific_settings.gecko.data_collection_permissions` as `["none"]` to satisfy AMO validation.

## 0.2.2

- Restored activation on current Lichess analysis pages by resolving the controller from `window.site.analysis`, with fallback to older `window.lichess.analysis.navigate.ctrl` versions.
- Added bounded retries for late controller loading and prevented duplicate hooks/listeners.
- Cleared stale badges on navigation, missing evaluations, and threat mode.
- Removed the 18px/48px badge size clamp so badges scale proportionally with the current board square.
- Re-rendered badges on window resize, zoom/resize, board replacement, and orientation flips while keeping a single badge.

## 0.2.1

- Fixed Brilliant's pre-move capture check: chess.js `moves()` does not support a `color` option, so the check now creates a temporary position with the opponent to move.
- Made move badges scale with the board square size.
- Re-rendered the active badge when the board is resized.
