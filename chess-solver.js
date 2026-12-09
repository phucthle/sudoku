(function (root) {
    'use strict';

    const PIECE_META = {
        wK: { symbol: '♔', name: 'Vua trắng', letter: 'K', color: 'w', type: 'K' },
        wQ: { symbol: '♕', name: 'Hậu trắng', letter: 'Q', color: 'w', type: 'Q' },
        wR: { symbol: '♖', name: 'Xe trắng', letter: 'R', color: 'w', type: 'R' },
        wB: { symbol: '♗', name: 'Tượng trắng', letter: 'B', color: 'w', type: 'B' },
        wN: { symbol: '♘', name: 'Mã trắng', letter: 'N', color: 'w', type: 'N' },
        wP: { symbol: '♙', name: 'Tốt trắng', letter: '', color: 'w', type: 'P' },
        bK: { symbol: '♚', name: 'Vua đen', letter: 'K', color: 'b', type: 'K' },
        bQ: { symbol: '♛', name: 'Hậu đen', letter: 'Q', color: 'b', type: 'Q' },
        bR: { symbol: '♜', name: 'Xe đen', letter: 'R', color: 'b', type: 'R' },
        bB: { symbol: '♝', name: 'Tượng đen', letter: 'B', color: 'b', type: 'B' },
        bN: { symbol: '♞', name: 'Mã đen', letter: 'N', color: 'b', type: 'N' },
        bP: { symbol: '♟', name: 'Tốt đen', letter: '', color: 'b', type: 'P' }
    };

    const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    const ALL_DIRS = ORTHO_DIRS.concat(DIAG_DIRS);
    const KNIGHT_DIRS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];

    function oppColor(color) {
        return color === 'w' ? 'b' : 'w';
    }

    function coordName(idx, rows, cols) {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        return String.fromCharCode(97 + c) + String(rows - r);
    }

    /** Create an immutable-friendly board state object. */
    function createState(rows, cols, pieces, blocked, bottomColor, fixedBottomColor) {
        const total = rows * cols;
        const board = new Array(total).fill(null);
        const blockedArr = new Uint8Array(total);
        if (blocked && typeof blocked.length === 'number') {
            for (let i = 0; i < total; i++) blockedArr[i] = blocked[i] ? 1 : 0;
        }
        if (pieces && typeof pieces.length === 'number') {
            for (let i = 0; i < total; i++) {
                if (pieces[i] && !blockedArr[i]) board[i] = pieces[i];
            }
        }
        return {
            rows: rows,
            cols: cols,
            board: board,
            blocked: blockedArr,
            bottomColor: bottomColor || 'w',
            fixedBottomColor: fixedBottomColor || null
        };
    }

    function cloneState(state) {
        return {
            rows: state.rows,
            cols: state.cols,
            board: state.board.slice(),
            blocked: state.blocked.slice(),
            bottomColor: state.bottomColor || 'w',
            fixedBottomColor: state.fixedBottomColor || null
        };
    }

    function findKing(state, color) {
        const target = color + 'K';
        for (let i = 0; i < state.board.length; i++) {
            if (state.board[i] === target) return i;
        }
        return -1;
    }

    function inBounds(r, c, rows, cols) {
        return r >= 0 && r < rows && c >= 0 && c < cols;
    }

    /** Check whether square idx is attacked by `byColor`, respecting blocked walls. */
    function isSquareAttacked(state, idx, byColor, bottomColor) {
        const rows = state.rows, cols = state.cols;
        if (state.blocked[idx]) return false;
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const bot = bottomColor || state.bottomColor || 'w';

        // Pawn attacks: bottomColor moves up (dr = -1), so its pawn at (r + 1, c ± 1) attacks (r, c).
        const pawnRow = r + (byColor === bot ? 1 : -1);
        const pawnCode = byColor + 'P';
        if (pawnRow >= 0 && pawnRow < rows) {
            if (c - 1 >= 0) {
                const pIdx = pawnRow * cols + (c - 1);
                if (!state.blocked[pIdx] && state.board[pIdx] === pawnCode) return true;
            }
            if (c + 1 < cols) {
                const pIdx = pawnRow * cols + (c + 1);
                if (!state.blocked[pIdx] && state.board[pIdx] === pawnCode) return true;
            }
        }

        // Knight attacks: jumps over any intermediate square.
        const knightCode = byColor + 'N';
        for (let i = 0; i < KNIGHT_DIRS.length; i++) {
            const nr = r + KNIGHT_DIRS[i][0], nc = c + KNIGHT_DIRS[i][1];
            if (!inBounds(nr, nc, rows, cols)) continue;
            const nIdx = nr * cols + nc;
            if (!state.blocked[nIdx] && state.board[nIdx] === knightCode) return true;
        }

        // King attacks.
        const kingCode = byColor + 'K';
        for (let i = 0; i < ALL_DIRS.length; i++) {
            const kr = r + ALL_DIRS[i][0], kc = c + ALL_DIRS[i][1];
            if (!inBounds(kr, kc, rows, cols)) continue;
            const kIdx = kr * cols + kc;
            if (!state.blocked[kIdx] && state.board[kIdx] === kingCode) return true;
        }

        // Sliding rays: blocked squares stop rays just like obstacles.
        if (rayAttacked(state, r, c, ORTHO_DIRS, byColor + 'R', byColor + 'Q')) return true;
        if (rayAttacked(state, r, c, DIAG_DIRS, byColor + 'B', byColor + 'Q')) return true;

        return false;
    }

    function rayAttacked(state, r, c, dirs, pieceA, pieceB) {
        const rows = state.rows, cols = state.cols;
        for (let d = 0; d < dirs.length; d++) {
            const dr = dirs[d][0], dc = dirs[d][1];
            let nr = r + dr, nc = c + dc;
            while (inBounds(nr, nc, rows, cols)) {
                const nIdx = nr * cols + nc;
                if (state.blocked[nIdx]) break;
                const p = state.board[nIdx];
                if (p) {
                    if (p === pieceA || p === pieceB) return true;
                    break;
                }
                nr += dr;
                nc += dc;
            }
        }
        return false;
    }

    function isInCheck(state, color, bottomColor) {
        const kIdx = findKing(state, color);
        if (kIdx < 0) return false;
        return isSquareAttacked(state, kIdx, oppColor(color), bottomColor);
    }

    function validatePosition(state, sideToMove, bottomColor) {
        let wKings = 0, bKings = 0;
        for (let i = 0; i < state.board.length; i++) {
            const p = state.board[i];
            if (!p) continue;
            if (state.blocked[i]) {
                return 'Không thể đặt quân cờ lên ô bị cấm.';
            }
            if (p === 'wK') wKings++;
            else if (p === 'bK') bKings++;
        }
        if (wKings > 1 || bKings > 1) {
            return 'Mỗi phe chỉ được có tối đa 1 quân Vua.';
        }
        const defender = oppColor(sideToMove);
        const defKings = defender === 'w' ? wKings : bKings;
        if (defKings !== 1) {
            const defName = defender === 'w' ? 'Trắng' : 'Đen';
            return 'Phe ' + defName + ' cần có đúng 1 quân Vua để có thể chiếu bí.';
        }
        const bot = bottomColor || state.bottomColor || sideToMove;
        if (isInCheck(state, defender, bot)) {
            const waitingName = defender === 'w' ? 'Trắng' : 'Đen';
            return 'Thế cờ không hợp lệ: Vua ' + waitingName + ' đang bị chiếu sẵn dù chưa tới lượt.';
        }
        return null;
    }

    function generatePseudoMoves(state, color) {
        const rows = state.rows, cols = state.cols;
        const board = state.board, blocked = state.blocked;
        const moves = [];

        function pushSliding(from, r, c, piece, dirs) {
            for (let d = 0; d < dirs.length; d++) {
                const dr = dirs[d][0], dc = dirs[d][1];
                let nr = r + dr, nc = c + dc;
                while (inBounds(nr, nc, rows, cols)) {
                    const to = nr * cols + nc;
                    if (blocked[to]) break;
                    const target = board[to];
                    if (target) {
                        if (target[0] !== color) moves.push({ from: from, to: to, piece: piece, captured: target });
                        break;
                    }
                    moves.push({ from: from, to: to, piece: piece, captured: null });
                    nr += dr;
                    nc += dc;
                }
            }
        }

        function pushStep(from, r, c, piece, offsets) {
            for (let i = 0; i < offsets.length; i++) {
                const nr = r + offsets[i][0], nc = c + offsets[i][1];
                if (!inBounds(nr, nc, rows, cols)) continue;
                const to = nr * cols + nc;
                if (blocked[to]) continue;
                const target = board[to];
                if (!target || target[0] !== color) {
                    moves.push({ from: from, to: to, piece: piece, captured: target || null });
                }
            }
        }

        const bot = state.bottomColor || 'w';
        const pawnDr = color === bot ? -1 : 1;
        for (let idx = 0; idx < board.length; idx++) {
            const piece = board[idx];
            if (!piece || piece[0] !== color) continue;
            const r = Math.floor(idx / cols), c = idx % cols;
            const type = piece[1];

            if (type === 'K') pushStep(idx, r, c, piece, ALL_DIRS);
            else if (type === 'N') pushStep(idx, r, c, piece, KNIGHT_DIRS);
            else if (type === 'R') pushSliding(idx, r, c, piece, ORTHO_DIRS);
            else if (type === 'B') pushSliding(idx, r, c, piece, DIAG_DIRS);
            else if (type === 'Q') pushSliding(idx, r, c, piece, ALL_DIRS);
            else if (type === 'P') {
                const fr = r + pawnDr;
                if (fr >= 0 && fr < rows) {
                    const fwdIdx = fr * cols + c;
                    if (!blocked[fwdIdx] && !board[fwdIdx]) {
                        moves.push({ from: idx, to: fwdIdx, piece: piece, captured: null });
                    }
                    for (let dc = -1; dc <= 1; dc += 2) {
                        const nc = c + dc;
                        if (nc < 0 || nc >= cols) continue;
                        const capIdx = fr * cols + nc;
                        if (!blocked[capIdx] && board[capIdx] && board[capIdx][0] !== color) {
                            moves.push({ from: idx, to: capIdx, piece: piece, captured: board[capIdx] });
                        }
                    }
                }
            }
        }
        return moves;
    }

    function applyMove(state, move) {
        state.board[move.to] = move.piece;
        state.board[move.from] = null;
    }

    function undoMove(state, move) {
        state.board[move.from] = move.piece;
        state.board[move.to] = move.captured;
    }

    function generateLegalMoves(state, color) {
        const pseudo = generatePseudoMoves(state, color);
        const legal = [];
        const enemy = oppColor(color);
        for (let i = 0; i < pseudo.length; i++) {
            const m = pseudo[i];
            applyMove(state, m);
            if (!isInCheck(state, color)) {
                m.givesCheck = isInCheck(state, enemy);
                legal.push(m);
            }
            undoMove(state, m);
        }
        // Order checks and captures first to prune/cache faster.
        legal.sort(function (a, b) {
            const sa = (a.givesCheck ? 2 : 0) + (a.captured ? 1 : 0);
            const sb = (b.givesCheck ? 2 : 0) + (b.captured ? 1 : 0);
            return sb - sa;
        });
        return legal;
    }

    function stateKey(state, turn) {
        let out = turn + ':';
        for (let i = 0; i < state.board.length; i++) {
            out += state.board[i] || '..';
        }
        return out;
    }

    function formatMove(move, rows, cols, suffix) {
        const meta = PIECE_META[move.piece];
        const from = coordName(move.from, rows, cols);
        const to = coordName(move.to, rows, cols);
        const sep = move.captured ? '×' : '→';
        return meta.symbol + (meta.letter ? ' ' : '') + from + sep + to + (suffix || '');
    }

    /**
     * Exhaustive forced checkmate solver.
     * Computes exact minimax attacker-move distance to forced mate within `maxMoves`.
     */
    function solveForcedMate(initialState, sideToMove, maxMoves, options) {
        const opts = Object.assign({
            exactMode: true,
            findAllFirstMoves: true,
            maxNodes: 1500000,
            timeLimitMs: 8000,
            bottomColor: sideToMove
        }, options || {});

        const state = cloneState(initialState);
        state.bottomColor = opts.bottomColor || sideToMove;

        const err = validatePosition(state, sideToMove, state.bottomColor);
        if (err) return { ok: false, error: err };

        const attacker = sideToMove;
        const defender = oppColor(attacker);
        const startMs = Date.now();
        let nodes = 0;
        let aborted = false;
        const tt = new Map();
        const MAX_TT = 250000;

        function setTT(key, entry) {
            if (tt.size >= MAX_TT && !tt.has(key)) return;
            tt.set(key, entry);
        }

        function checkLimits() {
            nodes++;
            if (nodes > opts.maxNodes || (nodes & 4095) === 0 && (Date.now() - startMs > opts.timeLimitMs)) {
                aborted = true;
            }
            return aborted;
        }

        /**
         * Returns exact forced-mate distance in attacker moves (1..budget), or Infinity if impossible within budget.
         */
        function search(turn, budget, noLimit) {
            if (!noLimit && (aborted || checkLimits())) return Infinity;

            const key = stateKey(state, turn);
            const cached = tt.get(key);
            if (cached) {
                if (cached.exact !== undefined) {
                    return cached.exact <= budget ? cached.exact : Infinity;
                }
                if (cached.failBudget !== undefined && budget <= cached.failBudget) {
                    return Infinity;
                }
            }

            if (turn === attacker) {
                if (budget <= 0) return Infinity;
                const moves = generateLegalMoves(state, attacker);
                if (moves.length === 0) {
                    setTT(key, { failBudget: Infinity });
                    return Infinity;
                }

                let best = Infinity;
                for (let i = 0; i < moves.length; i++) {
                    const m = moves[i];
                    applyMove(state, m);
                    const defMoves = generateLegalMoves(state, defender);
                    let dist;
                    if (defMoves.length === 0) {
                        dist = isInCheck(state, defender) ? 1 : Infinity;
                    } else if (budget === 1) {
                        dist = Infinity;
                    } else {
                        dist = 1 + search(defender, budget - 1, noLimit);
                    }
                    undoMove(state, m);

                    if (!noLimit && aborted) return Infinity;
                    if (dist < best) best = dist;
                    if (best === 1) break;
                }

                if (best < Infinity) setTT(key, { exact: best });
                else if (!aborted || noLimit) setTT(key, { failBudget: Math.max(cached && cached.failBudget || 0, budget) });
                return best;
            } else {
                const moves = generateLegalMoves(state, defender);
                if (moves.length === 0) {
                    // Defender has no moves here only if reached directly; caller handles mate/stalemate.
                    return isInCheck(state, defender) ? 0 : Infinity;
                }

                let worst = 0;
                for (let i = 0; i < moves.length; i++) {
                    const m = moves[i];
                    applyMove(state, m);
                    const dist = search(attacker, budget, noLimit);
                    undoMove(state, m);

                    if (!noLimit && aborted) return Infinity;
                    if (dist === Infinity) {
                        if (!aborted || noLimit) setTT(key, { failBudget: Math.max(cached && cached.failBudget || 0, budget) });
                        return Infinity;
                    }
                    if (dist > worst) worst = dist;
                }

                setTT(key, { exact: worst });
                return worst;
            }
        }

        function buildTree(turn, budget, moveJustPlayed, ply) {
            if (turn === defender) {
                const defMoves = generateLegalMoves(state, defender);
                if (defMoves.length === 0) {
                    return {
                        move: moveJustPlayed,
                        notation: formatMove(moveJustPlayed, state.rows, state.cols, '#'),
                        mate: true,
                        ply: ply,
                        children: []
                    };
                }

                // Evaluate each defender response to sort longest resistance first.
                const entries = [];
                for (let i = 0; i < defMoves.length; i++) {
                    const rm = defMoves[i];
                    applyMove(state, rm);
                    const dist = search(attacker, budget, true);
                    const child = buildTree(attacker, budget, rm, ply + 1);
                    undoMove(state, rm);
                    entries.push({ dist: dist, child: child });
                }
                entries.sort(function (a, b) { return b.dist - a.dist; });

                return {
                    move: moveJustPlayed,
                    notation: formatMove(moveJustPlayed, state.rows, state.cols, moveJustPlayed.givesCheck ? '+' : ''),
                    mate: false,
                    ply: ply,
                    children: entries.map(function (e) { return e.child; })
                };
            } else {
                // Pick the shortest winning attacker move within budget.
                const attMoves = generateLegalMoves(state, attacker);
                let bestMove = null;
                let bestDist = Infinity;
                for (let i = 0; i < attMoves.length; i++) {
                    const am = attMoves[i];
                    applyMove(state, am);
                    const defMoves = generateLegalMoves(state, defender);
                    let dist;
                    if (defMoves.length === 0) {
                        dist = isInCheck(state, defender) ? 1 : Infinity;
                    } else if (budget === 1) {
                        dist = Infinity;
                    } else {
                        dist = 1 + search(defender, budget - 1, true);
                    }
                    undoMove(state, am);
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestMove = am;
                        if (bestDist === 1) break;
                    }
                }

                applyMove(state, bestMove);
                const replyNode = buildTree(defender, budget - 1, bestMove, ply + 1);
                undoMove(state, bestMove);

                return {
                    move: moveJustPlayed,
                    notation: formatMove(moveJustPlayed, state.rows, state.cols, moveJustPlayed.givesCheck ? '+' : ''),
                    mate: false,
                    ply: ply,
                    children: [replyNode]
                };
            }
        }

        const rootMoves = generateLegalMoves(state, attacker);
        if (rootMoves.length === 0) {
            return {
                ok: true,
                solutions: [],
                nodes: nodes,
                elapsedMs: Date.now() - startMs,
                aborted: false,
                reason: isInCheck(state, attacker) ? 'Bên đi trước đã bị chiếu bí sẵn.' : 'Bên đi trước không còn nước đi hợp lệ (hòa cờ).'
            };
        }

        const candidates = [];
        for (let i = 0; i < rootMoves.length; i++) {
            if (aborted || checkLimits()) break;
            const m = rootMoves[i];
            applyMove(state, m);
            const defMoves = generateLegalMoves(state, defender);
            let dist;
            if (defMoves.length === 0) {
                dist = isInCheck(state, defender) ? 1 : Infinity;
            } else if (maxMoves === 1) {
                dist = Infinity;
            } else {
                dist = 1 + search(defender, maxMoves - 1);
            }
            undoMove(state, m);

            if (aborted) break;

            const matches = opts.exactMode ? (dist === maxMoves) : (dist <= maxMoves);
            if (matches) {
                candidates.push({ move: m, mateIn: dist });
                if (!opts.findAllFirstMoves && (opts.exactMode || dist === 1)) break;
            }
        }

        candidates.sort(function (a, b) { return a.mateIn - b.mateIn; });

        const solutions = candidates.map(function (c) {
            applyMove(state, c.move);
            const tree = buildTree(defender, c.mateIn - 1, c.move, 1);
            undoMove(state, c.move);
            return {
                mateIn: c.mateIn,
                firstMove: c.move,
                tree: tree
            };
        });

        return {
            ok: true,
            solutions: solutions,
            nodes: nodes,
            elapsedMs: Date.now() - startMs,
            aborted: aborted
        };
    }

    function randInt(min, max) {
        return min + Math.floor(Math.random() * (max - min + 1));
    }

    function shuffleInPlace(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = arr[i];
            arr[i] = arr[j];
            arr[j] = tmp;
        }
        return arr;
    }

    function createMatePuzzleGenerator(options) {
        const opts = Object.assign({
            targetN: randInt(1, 8),
            maxAttempts: 160,
            maxTotalMs: 2200
        }, options || {});
        const targetN = Math.max(1, Math.min(8, opts.targetN));
        const startMs = Date.now();
        let attempts = 0;
        let bestFallback = null;

        const ATT_POOL = ['Q', 'R', 'R', 'B', 'B', 'N', 'N', 'P', 'P', 'P'];
        const DEF_POOL = ['P', 'P', 'P', 'N', 'B', 'R', 'Q'];

        function countPieces(st) {
            let count = 0;
            for (let i = 0; i < st.board.length; i++) {
                if (st.board[i]) count++;
            }
            return count;
        }

        function buildCandidateState() {
            const side = Math.random() < 0.5 ? 'w' : 'b';
            const def = oppColor(side);
            let rows, cols, attExtraMin, attExtraMax, defExtraMin, defExtraMax, maxBlockedFrac;

            if (targetN === 1) {
                rows = randInt(3, 9);
                cols = randInt(3, 9);
                attExtraMin = 2; attExtraMax = 5;
                defExtraMin = 1; defExtraMax = 4;
                maxBlockedFrac = 0.2;
            } else if (targetN <= 3) {
                rows = randInt(4, 7);
                cols = randInt(4, 7);
                attExtraMin = 2; attExtraMax = 4;
                defExtraMin = 1; defExtraMax = 3;
                maxBlockedFrac = 0.16;
            } else if (targetN <= 5) {
                rows = randInt(4, 6);
                cols = randInt(4, 6);
                attExtraMin = 2; attExtraMax = 3;
                defExtraMin = 1; defExtraMax = 2;
                maxBlockedFrac = 0.14;
            } else {
                rows = randInt(4, 5);
                cols = randInt(4, 5);
                attExtraMin = 1; attExtraMax = 3;
                defExtraMin = 0; defExtraMax = 2;
                maxBlockedFrac = 0.12;
            }

            const total = rows * cols;
            const avail = new Array(total);
            for (let i = 0; i < total; i++) avail[i] = i;
            shuffleInPlace(avail);

            const nAttExtra = randInt(attExtraMin, attExtraMax);
            const nDefExtra = randInt(defExtraMin, defExtraMax);
            const includeAttKing = Math.random() < 0.85;
            const minNeeded = 1 + (includeAttKing ? 1 : 0) + nAttExtra + nDefExtra;
            if (avail.length < minNeeded + 1) return null;

            const blocked = new Uint8Array(total);
            const maxB = Math.min(Math.floor(total * maxBlockedFrac), avail.length - minNeeded - 1);
            const bCount = maxB > 0 ? randInt(0, maxB) : 0;
            for (let i = 0; i < bCount; i++) blocked[avail.pop()] = 1;

            const board = new Array(total).fill(null);
            board[avail.pop()] = def + 'K';
            if (includeAttKing && avail.length) board[avail.pop()] = side + 'K';

            // Guarantee at least one active piece (Q/R/B/N) so mate is achievable.
            const leadChoices = ['Q', 'R', 'R', 'B', 'N'];
            board[avail.pop()] = side + leadChoices[randInt(0, leadChoices.length - 1)];
            for (let i = 1; i < nAttExtra && avail.length; i++) {
                board[avail.pop()] = side + ATT_POOL[randInt(0, ATT_POOL.length - 1)];
            }
            for (let i = 0; i < nDefExtra && avail.length; i++) {
                board[avail.pop()] = def + DEF_POOL[randInt(0, DEF_POOL.length - 1)];
            }

            const st = createState(rows, cols, board, blocked, side, null);
            if (validatePosition(st, side, side)) return null;
            return { state: st, side: side };
        }

        function verifyExact(st, side, n) {
            if (validatePosition(st, side, side)) return null;
            const res = solveForcedMate(st, side, n, {
                exactMode: true,
                findAllFirstMoves: true,
                maxNodes: 250000,
                timeLimitMs: 450,
                bottomColor: side
            });
            if (res.ok && !res.aborted && res.solutions.length > 0) {
                return { state: cloneState(st), side: side, n: n, solutions: res.solutions };
            }
            return null;
        }

        function step() {
            if (attempts >= opts.maxAttempts || (Date.now() - startMs) >= opts.maxTotalMs) {
                return bestFallback ? { done: true, puzzle: bestFallback } : { done: true, puzzle: null };
            }
            attempts++;
            const cand = buildCandidateState();
            if (!cand) return { done: false, puzzle: null };

            const maxSearch = targetN <= 3 ? targetN + 1 : 8;
            let foundSol = null;
            for (let d = 1; d <= maxSearch; d++) {
                const res = solveForcedMate(cand.state, cand.side, d, {
                    exactMode: true,
                    findAllFirstMoves: false,
                    maxNodes: d <= 3 ? 25000 : 85000,
                    timeLimitMs: 100,
                    bottomColor: cand.side
                });
                if (res.aborted) return { done: false, puzzle: null };
                if (res.ok && res.solutions.length > 0) {
                    foundSol = res.solutions[0];
                    break;
                }
            }
            if (!foundSol) return { done: false, puzzle: null };

            if (foundSol.mateIn < targetN) {
                const fbScore = foundSol.mateIn * 20 + countPieces(cand.state);
                const bestScore = bestFallback ? (bestFallback.n * 20 + countPieces(bestFallback.state)) : -1;
                if (fbScore > bestScore) {
                    const verifiedFb = verifyExact(cand.state, cand.side, foundSol.mateIn);
                    if (verifiedFb) bestFallback = verifiedFb;
                }
                return { done: false, puzzle: null };
            }

            const cur = cloneState(cand.state);
            let node = foundSol.tree;
            let steps = foundSol.mateIn - targetN;
            while (steps > 0 && node && node.children && node.children.length > 0) {
                applyMove(cur, node.move);
                const defNode = node.children[0];
                applyMove(cur, defNode.move);
                node = defNode.children && defNode.children[0];
                steps--;
            }
            if (steps !== 0) return { done: false, puzzle: null };

            const verified = verifyExact(cur, cand.side, targetN);
            if (verified) return { done: true, puzzle: verified };
            return { done: false, puzzle: null };
        }

        return {
            targetN: targetN,
            step: step,
            getFallback: function () { return bestFallback; }
        };
    }

    function generateRandomMatePuzzle(options) {
        const gen = createMatePuzzleGenerator(options);
        while (true) {
            const out = gen.step();
            if (out.done) return out.puzzle;
        }
    }

    /**
     * Pick the strongest defensive move for the machine in Mate mode.
     * Refutes suboptimal attacker moves if any defense avoids forced mate within `remainingMoves`,
     * otherwise maximizes resistance distance.
     */
    function pickDefensiveMove(state, attackerSide, remainingMoves, defMoves) {
        if (!defMoves || defMoves.length === 0) return null;
        if (defMoves.length === 1) return defMoves[0];

        const bot = state.fixedBottomColor || state.bottomColor || attackerSide;
        if (remainingMoves <= 0) {
            let best = defMoves[0];
            let bestScore = -Infinity;
            for (let i = 0; i < defMoves.length; i++) {
                const dm = defMoves[i];
                const score = (dm.captured ? 10 : 0) + (dm.givesCheck ? 5 : 0);
                if (score > bestScore) {
                    bestScore = score;
                    best = dm;
                }
            }
            return best;
        }

        let bestMove = defMoves[0];
        let bestScore = -Infinity;
        for (let i = 0; i < defMoves.length; i++) {
            const dm = defMoves[i];
            applyMove(state, dm);
            const res = solveForcedMate(state, attackerSide, remainingMoves, {
                exactMode: false,
                findAllFirstMoves: false,
                maxNodes: 70000,
                timeLimitMs: 120,
                bottomColor: bot
            });
            undoMove(state, dm);

            let score;
            if (!res.aborted && res.ok && res.solutions.length === 0) {
                // Refutes forced mate within remainingMoves; prefer captures/checks among refutations.
                score = 1000 + (dm.captured ? 10 : 0) + (dm.givesCheck ? 5 : 0);
            } else if (res.aborted) {
                score = remainingMoves + 1;
            } else {
                score = res.solutions[0].mateIn;
            }

            if (score > bestScore) {
                bestScore = score;
                bestMove = dm;
            }
        }
        return bestMove;
    }

    function createFull8x8() {
        const rows = 8, cols = 8;
        const pieces = new Array(rows * cols).fill(null);
        const backRank = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
        for (let c = 0; c < cols; c++) {
            pieces[0 * cols + c] = 'b' + backRank[c];
            pieces[1 * cols + c] = 'bP';
            pieces[6 * cols + c] = 'wP';
            pieces[7 * cols + c] = 'w' + backRank[c];
        }
        return createState(rows, cols, pieces, [], 'w', 'w');
    }

    function rgbDist(a, b) {
        const dr = a[0] - b[0];
        const dg = a[1] - b[1];
        const db = a[2] - b[2];
        return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    function medianRgb(samples) {
        if (!samples.length) return [0, 0, 0];
        const rs = samples.map(function (p) { return p[0]; }).sort(function (a, b) { return a - b; });
        const gs = samples.map(function (p) { return p[1]; }).sort(function (a, b) { return a - b; });
        const bs = samples.map(function (p) { return p[2]; }).sort(function (a, b) { return a - b; });
        const mid = Math.floor(samples.length / 2);
        return [rs[mid], gs[mid], bs[mid]];
    }

    function detectOuterBackground(d, w, h) {
        const margin = Math.max(2, Math.min(8, Math.floor(Math.min(w, h) * 0.02)));
        const step = Math.max(2, Math.floor(Math.min(w, h) / 160));
        const samples = [];
        for (let y = 0; y < h; y += step) {
            const inTopOrBottom = y < margin || y >= h - margin;
            for (let x = 0; x < w; x += step) {
                if (inTopOrBottom || x < margin || x >= w - margin) {
                    const idx = (y * w + x) * 4;
                    samples.push([d[idx], d[idx + 1], d[idx + 2]]);
                }
            }
        }
        if (samples.length < 12) return { hasOuterBg: false, color: [0, 0, 0] };
        const bg = medianRgb(samples);
        let matchCount = 0;
        for (let i = 0; i < samples.length; i++) {
            if (rgbDist(samples[i], bg) <= 42) matchCount++;
        }
        return {
            hasOuterBg: (matchCount / samples.length) >= 0.52,
            color: bg
        };
    }

    function extractPeakClusters(profile, minVal) {
        const peaks = [];
        let i = 0;
        while (i < profile.length) {
            if (profile[i] >= minVal) {
                let sumW = 0, sumPos = 0, maxVal = 0;
                const start = i;
                while (i < profile.length && profile[i] >= minVal * 0.65) {
                    const v = profile[i];
                    sumW += v;
                    sumPos += i * v;
                    if (v > maxVal) maxVal = v;
                    i++;
                }
                if (maxVal >= minVal && i > start) {
                    peaks.push({ pos: sumPos / sumW, score: maxVal });
                }
            } else {
                i++;
            }
        }
        return peaks;
    }

    function findAxisCandidates(profile, spanStart, spanEnd) {
        const span = spanEnd - spanStart;
        const minStep = Math.max(16, span / 10.6);
        const maxStep = Math.max(minStep + 2, span / 1.85);
        const peaks = extractPeakClusters(profile, 0.16);
        const stepSet = [];

        function addStepCandidate(s) {
            if (s < minStep || s > maxStep) return;
            for (let k = 0; k < stepSet.length; k++) {
                if (Math.abs(stepSet[k] - s) < 1.2) return;
            }
            stepSet.push(s);
        }

        for (let i = 0; i < peaks.length; i++) {
            for (let j = i + 1; j < peaks.length; j++) {
                const dist = peaks[j].pos - peaks[i].pos;
                if (dist < minStep) continue;
                for (let div = 1; div <= 10; div++) {
                    addStepCandidate(dist / div);
                }
            }
        }
        for (let count = 2; count <= 10; count++) {
            addStepCandidate(span / count);
        }

        function sampleLineScore(pos, tol) {
            if ((spanStart <= 4 && Math.abs(pos - spanStart) <= tol) ||
                (spanEnd >= profile.length - 5 && Math.abs(pos - (spanEnd + 1)) <= tol + 1)) {
                return 0.75;
            }
            const lo = Math.max(0, Math.round(pos - tol));
            const hi = Math.min(profile.length - 1, Math.round(pos + tol));
            let best = 0;
            for (let idx = lo; idx <= hi; idx++) {
                if (profile[idx] > best) best = profile[idx];
            }
            return best;
        }

        const results = [];
        const seen = new Set();

        for (let sIdx = 0; sIdx < stepSet.length; sIdx++) {
            const step = stepSet[sIdx];
            const tol = Math.max(2, Math.min(6, Math.round(step * 0.045)));
            const anchors = peaks.length ? peaks : [{ pos: spanStart, score: 0.2 }];

            for (let aIdx = 0; aIdx < anchors.length; aIdx++) {
                const anchorPos = anchors[aIdx].pos;
                const offset = ((anchorPos % step) + step) % step;
                const lines = [];
                for (let pos = offset - step; pos <= profile.length + tol; pos += step) {
                    if (pos < spanStart - step * 0.35 || pos > spanEnd + 1 + step * 0.35) continue;
                    lines.push({ pos: pos, score: sampleLineScore(pos, tol) });
                }
                if (lines.length < 3) continue;

                // Evaluate every contiguous sub-run of 2..10 cells.
                for (let a = 0; a < lines.length - 2; a++) {
                    for (let count = 2; count <= 10 && a + count < lines.length; count++) {
                        const b = a + count;
                        let interiorSum = 0;
                        let strongInterior = 0;
                        let valid = true;
                        for (let k = a + 1; k < b; k++) {
                            if (lines[k].score < 0.26) { valid = false; break; }
                            interiorSum += lines[k].score;
                            if (lines[k].score >= 0.45) strongInterior++;
                        }
                        if (!valid) continue;

                        const outerScore = (lines[a].score + lines[b].score) * 0.5;
                        if (lines[a].score < 0.14 && lines[b].score < 0.14) continue;
                        const spanCov = (lines[b].pos - lines[a].pos) / Math.max(1, span);
                        if (spanCov < 0.48) continue;

                        const key = count + ':' + Math.round(lines[a].pos / 3) + ':' + Math.round(step / 2);
                        if (seen.has(key)) continue;
                        seen.add(key);

                        const avgInterior = interiorSum / (count - 1);
                        const score = avgInterior * 2.2 + outerScore * 1.1 + strongInterior * 0.25 + spanCov * 0.8;
                        results.push({
                            start: lines[a].pos,
                            step: step,
                            count: count,
                            score: score
                        });
                    }
                }
            }
        }

        results.sort(function (a, b) { return b.score - a.score; });
        return results.slice(0, 24);
    }

    function sampleCellCorners(d, w, h, x0, y0, cw, ch, r, c) {
        const cx0 = x0 + c * cw;
        const cy0 = y0 + r * ch;
        const pts = [];
        const fracs = [0.09, 0.14, 0.86, 0.91];
        for (let iy = 0; iy < fracs.length; iy++) {
            for (let ix = 0; ix < fracs.length; ix++) {
                // Use only the 4 corner bands (skip center/mid-edges where pieces or shadows may sit).
                if ((ix === 1 || ix === 2) && (iy === 1 || iy === 2)) continue;
                const px = Math.max(0, Math.min(w - 1, Math.round(cx0 + fracs[ix] * cw)));
                const py = Math.max(0, Math.min(h - 1, Math.round(cy0 + fracs[iy] * ch)));
                const idx = (py * w + px) * 4;
                pts.push([d[idx], d[idx + 1], d[idx + 2]]);
            }
        }
        return medianRgb(pts);
    }

    /**
     * Detect chessboard grid dimensions (rows x cols) and blocked/cut-out cells from an ImageData.
     * Ignores all pieces on the board so the player can place pieces manually.
     */
    function recognizeChessBoardFromImageData(imageData) {
        const w = imageData.width;
        const h = imageData.height;
        const d = imageData.data;
        if (!w || !h || w < 40 || h < 40) {
            throw new Error('Kích thước hình quá nhỏ để nhận diện bàn cờ.');
        }

        const bgInfo = detectOuterBackground(d, w, h);
        const bgColor = bgInfo.color;
        const hasOuterBg = bgInfo.hasOuterBg;

        let xSpan0 = 0, xSpan1 = w - 1;
        let ySpan0 = 0, ySpan1 = h - 1;

        if (hasOuterBg) {
            const rowNonBg = new Int32Array(h);
            const colNonBg = new Int32Array(w);
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const idx = (y * w + x) * 4;
                    const dist = rgbDist([d[idx], d[idx + 1], d[idx + 2]], bgColor);
                    if (dist > 40) {
                        rowNonBg[y]++;
                        colNonBg[x]++;
                    }
                }
            }
            const minRowHits = Math.max(10, Math.round(w * 0.08));
            const minColHits = Math.max(10, Math.round(h * 0.08));
            let fy = -1, ly = -1, fx = -1, lx = -1;
            for (let y = 0; y < h; y++) {
                if (rowNonBg[y] >= minRowHits) {
                    if (fy < 0) fy = y;
                    ly = y;
                }
            }
            for (let x = 0; x < w; x++) {
                if (colNonBg[x] >= minColHits) {
                    if (fx < 0) fx = x;
                    lx = x;
                }
            }
            if (fx >= 0 && lx > fx + 30 && fy >= 0 && ly > fy + 30) {
                xSpan0 = fx;
                xSpan1 = lx;
                ySpan0 = fy;
                ySpan1 = ly;
            }
        }

        const spanW = Math.max(1, xSpan1 - xSpan0 + 1);
        const spanH = Math.max(1, ySpan1 - ySpan0 + 1);
        const edgeX = new Float32Array(w);
        const edgeY = new Float32Array(h);

        function maxChanDiff(idxA, idxB) {
            const dr = Math.abs(d[idxA] - d[idxB]);
            const dg = Math.abs(d[idxA + 1] - d[idxB + 1]);
            const db = Math.abs(d[idxA + 2] - d[idxB + 2]);
            return Math.max(dr, dg, db);
        }

        for (let y = ySpan0; y <= ySpan1; y++) {
            for (let x = Math.max(1, xSpan0); x < Math.min(w - 1, xSpan1); x++) {
                const idx = (y * w + x) * 4;
                const diff = Math.max(
                    maxChanDiff(idx, idx - 4),
                    maxChanDiff(idx + 4, idx - 4)
                );
                if (diff > 12) edgeX[x]++;
            }
        }
        for (let x = xSpan0; x <= xSpan1; x++) {
            for (let y = Math.max(1, ySpan0); y < Math.min(h - 1, ySpan1); y++) {
                const idx = (y * w + x) * 4;
                const rowBytes = w * 4;
                const diff = Math.max(
                    maxChanDiff(idx, idx - rowBytes),
                    maxChanDiff(idx + rowBytes, idx - rowBytes)
                );
                if (diff > 12) edgeY[y]++;
            }
        }

        for (let x = 0; x < w; x++) edgeX[x] /= spanH;
        for (let y = 0; y < h; y++) edgeY[y] /= spanW;

        const xCands = findAxisCandidates(edgeX, xSpan0, xSpan1);
        const yCands = findAxisCandidates(edgeY, ySpan0, ySpan1);

        let bestPair = null;
        let bestPairScore = -Infinity;
        for (let i = 0; i < xCands.length; i++) {
            for (let j = 0; j < yCands.length; j++) {
                const xc = xCands[i];
                const yc = yCands[j];
                const ratio = xc.step / yc.step;
                if (ratio < 0.72 || ratio > 1.38) continue;
                const squarePenalty = Math.abs(1 - ratio) * 1.4;
                const score = xc.score + yc.score - squarePenalty;
                if (score > bestPairScore) {
                    bestPairScore = score;
                    bestPair = { x: xc, y: yc };
                }
            }
        }

        if (!bestPair) {
            throw new Error('Không nhận diện được lưới bàn cờ từ hình ảnh.');
        }

        let x0 = bestPair.x.start;
        let cw = bestPair.x.step;
        let cols = bestPair.x.count;
        let y0 = bestPair.y.start;
        let ch = bestPair.y.step;
        let rows = bestPair.y.count;

        // Expand one strip outward only if a candidate outer cell has clear non-bg board corners.
        if (hasOuterBg) {
            function stripHasBoardCell(nx0, ny0, nRows, nCols, checkRow, checkCol) {
                for (let r = 0; r < nRows; r++) {
                    if (checkRow !== null && r !== checkRow) continue;
                    for (let c = 0; c < nCols; c++) {
                        if (checkCol !== null && c !== checkCol) continue;
                        const cx0 = nx0 + c * cw;
                        const cy0 = ny0 + r * ch;
                        if (cx0 + cw * 0.5 < 0 || cx0 + cw * 0.5 >= w || cy0 + ch * 0.5 < 0 || cy0 + ch * 0.5 >= h) continue;
                        // Check all 4 outer corner quadrants separately; a real board square has board color in >= 3 corners.
                        let nonBgCorners = 0;
                        const cornerPts = [[0.10, 0.10], [0.90, 0.10], [0.10, 0.90], [0.90, 0.90]];
                        for (let k = 0; k < cornerPts.length; k++) {
                            const px = Math.max(0, Math.min(w - 1, Math.round(cx0 + cornerPts[k][0] * cw)));
                            const py = Math.max(0, Math.min(h - 1, Math.round(cy0 + cornerPts[k][1] * ch)));
                            const idx = (py * w + px) * 4;
                            if (rgbDist([d[idx], d[idx + 1], d[idx + 2]], bgColor) > 48) nonBgCorners++;
                        }
                        if (nonBgCorners >= 3) return true;
                    }
                }
                return false;
            }
            if (cols < 10 && x0 - cw >= -cw * 0.15 && stripHasBoardCell(x0 - cw, y0, rows, 1, null, 0)) {
                x0 -= cw;
                cols++;
            }
            if (cols < 10 && x0 + (cols + 1) * cw <= w + cw * 0.15 && stripHasBoardCell(x0, y0, rows, cols + 1, null, cols)) {
                cols++;
            }
            if (rows < 10 && y0 - ch >= -ch * 0.15 && stripHasBoardCell(x0, y0 - ch, 1, cols, 0, null)) {
                y0 -= ch;
                rows++;
            }
            if (rows < 10 && y0 + (rows + 1) * ch <= h + ch * 0.15 && stripHasBoardCell(x0, y0, rows + 1, cols, rows, null)) {
                rows++;
            }
        }

        const cellColors = new Array(rows * cols);
        const evenSamples = [];
        const oddSamples = [];

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                const colRgb = sampleCellCorners(d, w, h, x0, y0, cw, ch, r, c);
                cellColors[idx] = colRgb;
                if (!(hasOuterBg && rgbDist(colRgb, bgColor) < 46)) {
                    if ((r + c) % 2 === 0) evenSamples.push(colRgb);
                    else oddSamples.push(colRgb);
                }
            }
        }

        if (evenSamples.length === 0 && oddSamples.length === 0) {
            throw new Error('Không tìm thấy ô bàn cờ hợp lệ trong hình.');
        }

        const evenBase = evenSamples.length ? medianRgb(evenSamples) : medianRgb(oddSamples);
        const oddBase = oddSamples.length ? medianRgb(oddSamples) : evenBase;

        let blocked = new Uint8Array(rows * cols);
        let validCount = 0;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                const colRgb = cellColors[idx];
                const expected = ((r + c) % 2 === 0) ? evenBase : oddBase;
                const dExpected = rgbDist(colRgb, expected);
                const dBg = hasOuterBg ? rgbDist(colRgb, bgColor) : Infinity;

                if ((hasOuterBg && dBg < 48 && dExpected > 40) || dExpected > 55) {
                    blocked[idx] = 1;
                } else {
                    blocked[idx] = 0;
                    validCount++;
                }
            }
        }

        // Trim completely-blocked outer rows/cols (e.g. accidental UI/bevel band outside board).
        let rMin = 0, rMax = rows - 1, cMin = 0, cMax = cols - 1;
        function rowHasValid(r) {
            for (let c = cMin; c <= cMax; c++) {
                if (!blocked[r * cols + c]) return true;
            }
            return false;
        }
        function colHasValid(c) {
            for (let r = rMin; r <= rMax; r++) {
                if (!blocked[r * cols + c]) return true;
            }
            return false;
        }
        while (rMax - rMin + 1 > 2 && !rowHasValid(rMin)) rMin++;
        while (rMax - rMin + 1 > 2 && !rowHasValid(rMax)) rMax--;
        while (cMax - cMin + 1 > 2 && !colHasValid(cMin)) cMin++;
        while (cMax - cMin + 1 > 2 && !colHasValid(cMax)) cMax--;

        if (rMin > 0 || rMax < rows - 1 || cMin > 0 || cMax < cols - 1) {
            const newRows = rMax - rMin + 1;
            const newCols = cMax - cMin + 1;
            const trimmed = new Uint8Array(newRows * newCols);
            for (let r = 0; r < newRows; r++) {
                for (let c = 0; c < newCols; c++) {
                    trimmed[r * newCols + c] = blocked[(rMin + r) * cols + (cMin + c)];
                }
            }
            rows = newRows;
            cols = newCols;
            blocked = trimmed;
        }

        if (validCount < 2 || rows < 2 || cols < 2) {
            throw new Error('Không nhận diện được các ô hợp lệ trên bàn cờ.');
        }

        return {
            rows: rows,
            cols: cols,
            blocked: blocked
        };
    }

    const ChessEngine = {
        PIECE_META: PIECE_META,
        createState: createState,
        cloneState: cloneState,
        coordName: coordName,
        isSquareAttacked: isSquareAttacked,
        isInCheck: isInCheck,
        validatePosition: validatePosition,
        generateLegalMoves: generateLegalMoves,
        applyMove: applyMove,
        undoMove: undoMove,
        formatMove: formatMove,
        solveForcedMate: solveForcedMate,
        createMatePuzzleGenerator: createMatePuzzleGenerator,
        generateRandomMatePuzzle: generateRandomMatePuzzle,
        pickDefensiveMove: pickDefensiveMove,
        createFull8x8: createFull8x8,
        recognizeChessBoardFromImageData: recognizeChessBoardFromImageData
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ChessEngine;
    }
    if (typeof window !== 'undefined') {
        window.ChessEngine = ChessEngine;
    }

    /* ---------- Browser UI Mounting ---------- */
    if (typeof document === 'undefined') return;

    function loadChessImageData(file) {
        const MAX_SIDE = 900;
        return new Promise(function (resolve, reject) {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = function () {
                const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
                const w = Math.max(1, Math.round(img.naturalWidth * scale));
                const h = Math.max(1, Math.round(img.naturalHeight * scale));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.fillStyle = '#fff';
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(url);
                resolve(ctx.getImageData(0, 0, w, h));
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('Không đọc được file hình.'));
            };
            img.src = url;
        });
    }

    function mountChessUI() {
        const panel = document.getElementById('panel-chess');
        if (!panel || panel.dataset.chessMounted === '1') return;
        panel.dataset.chessMounted = '1';

        const rowsInput = document.getElementById('chess-rows');
        const colsInput = document.getElementById('chess-cols');
        const resizeBtn = document.getElementById('chess-resize-btn');
        const loadBtn = document.getElementById('chess-load-btn');
        const fullBtn = document.getElementById('chess-full-btn');
        const fileInput = document.getElementById('chess-file-input');
        const clearBtn = document.getElementById('chess-clear-btn');
        const undoBtn = document.getElementById('chess-undo-btn');
        const redoBtn = document.getElementById('chess-redo-btn');
        const maxMovesInput = document.getElementById('chess-max-moves');
        const mateBtn = document.getElementById('chess-mate-btn');
        const solveBtn = document.getElementById('chess-solve-btn');
        const boardHost = document.getElementById('chess-board-host');
        const paletteEl = document.getElementById('chess-palette');
        const statusEl = document.getElementById('chess-status');
        const replayBar = document.getElementById('chess-replay-bar');
        const solutionTabsEl = document.getElementById('chess-solution-tabs');
        const treeEl = document.getElementById('chess-tree');
        const statsEl = document.getElementById('chess-stats');
        const stepFirstBtn = document.getElementById('chess-step-first');
        const stepPrevBtn = document.getElementById('chess-step-prev');
        const stepNextBtn = document.getElementById('chess-step-next');
        const stepLastBtn = document.getElementById('chess-step-last');

        const MAX_HISTORY = 100;
        const initRows = Math.max(2, Math.min(10, parseInt(rowsInput.value, 10) || 6));
        const initCols = Math.max(2, Math.min(10, parseInt(colsInput.value, 10) || 5));
        rowsInput.value = String(initRows);
        colsInput.value = String(initCols);
        let state = createState(initRows, initCols, [], []);
        let activeTool = 'wQ';
        let replaySnapshot = null;
        let currentResult = null;
        let selectedSolutionIdx = 0;
        let activePath = []; // Array of tree nodes along currently viewed line.
        let activeStepIdx = 0; // 0 = initial snapshot, 1..activePath.length = after node k-1.
        let lastMoveHighlight = null;
        let undoStack = [];
        let redoStack = [];

        let mateMode = false;
        let isGeneratingMate = false;
        let isSolving = false;
        let isLoadingImage = false;
        let isMachineThinking = false;
        let mateMachineTimer = null;
        let mateInitialSnapshot = null;
        let mateSide = 'w';
        let mateTargetMoves = 1;
        let mateMovesUsed = 0;
        let mateFinished = false;
        let mateWon = false;
        let mateHistory = [];
        let selectedMateSquare = null;
        let suppressNextClick = false;
        let activeDragCleanup = null;

        function sideLabel(color) {
            return color === 'w' ? 'Trắng' : 'Đen';
        }

        function statesEqual(a, b) {
            if (!a || !b || a.rows !== b.rows || a.cols !== b.cols) return false;
            for (let i = 0; i < a.board.length; i++) {
                if (a.board[i] !== b.board[i] || a.blocked[i] !== b.blocked[i]) return false;
            }
            return true;
        }

        function syncControlStates() {
            const busy = isGeneratingMate || isSolving || isLoadingImage;
            const lockConfigAndPalette = mateMode || busy;
            const turnRadios = panel.querySelectorAll('input[name="chess-turn"]');

            if (colsInput) colsInput.disabled = lockConfigAndPalette;
            if (rowsInput) rowsInput.disabled = lockConfigAndPalette;
            if (resizeBtn) resizeBtn.disabled = lockConfigAndPalette;
            if (loadBtn) loadBtn.disabled = lockConfigAndPalette;
            if (fullBtn) fullBtn.disabled = lockConfigAndPalette;
            if (maxMovesInput) maxMovesInput.disabled = lockConfigAndPalette;
            if (mateBtn) mateBtn.disabled = busy || (mateMode && !mateWon);
            for (let i = 0; i < turnRadios.length; i++) {
                turnRadios[i].disabled = lockConfigAndPalette;
            }

            const toolBtns = paletteEl.querySelectorAll('.chess-tool-btn[data-tool]');
            for (let i = 0; i < toolBtns.length; i++) {
                toolBtns[i].disabled = lockConfigAndPalette;
            }

            if (busy) {
                if (undoBtn) undoBtn.disabled = true;
                if (redoBtn) redoBtn.disabled = true;
                if (solveBtn) solveBtn.disabled = true;
                if (clearBtn) clearBtn.disabled = true;
            } else if (mateMode) {
                if (undoBtn) undoBtn.disabled = false;
                if (redoBtn) redoBtn.disabled = true;
                if (solveBtn) solveBtn.disabled = false;
                if (clearBtn) clearBtn.disabled = false;
            } else {
                if (undoBtn) undoBtn.disabled = undoStack.length === 0;
                if (redoBtn) redoBtn.disabled = redoStack.length === 0;
                if (solveBtn) solveBtn.disabled = false;
                if (clearBtn) clearBtn.disabled = false;
            }
        }

        function updateHistoryButtons() {
            syncControlStates();
        }

        function pushHistory(beforeState) {
            undoStack.push(beforeState);
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            redoStack = [];
            syncControlStates();
        }

        function applySnapshotToBoard(snap) {
            state = cloneState(snap);
            rowsInput.value = String(state.rows);
            colsInput.value = String(state.cols);
            resetSolutionUI();
            renderBoard();
            syncControlStates();
        }

        function performUndo() {
            if (isGeneratingMate || isSolving || isLoadingImage) return;
            if (mateMode) {
                if (isMachineThinking) return;
                if (mateHistory.length === 0) {
                    setStatus('Chưa có nước đi nào để hoàn tác. Mode Mate: ' + sideLabel(mateSide) + ' đi — Lượt 1/' + mateTargetMoves + '.', 'info');
                    return;
                }
                const prev = mateHistory.pop();
                state = cloneState(prev.state);
                mateMovesUsed = prev.movesUsed;
                lastMoveHighlight = prev.lastMove ? { from: prev.lastMove.from, to: prev.lastMove.to } : null;
                mateFinished = prev.finished;
                mateWon = Boolean(prev.won);
                selectedMateSquare = null;
                syncControlStates();
                renderBoard();
                setStatus('Đã hoàn tác. Mode Mate: ' + sideLabel(mateSide) + ' đi — Lượt ' + (mateMovesUsed + 1) + '/' + mateTargetMoves + '.', 'info');
                return;
            }
            if (undoStack.length === 0) return;
            if (replaySnapshot) exitReplayMode();
            redoStack.push(cloneState(state));
            const prev = undoStack.pop();
            applySnapshotToBoard(prev);
            setStatus('Đã hoàn tác.', 'info');
        }

        function performRedo() {
            if (mateMode || isGeneratingMate || isSolving || isLoadingImage) return;
            if (redoStack.length === 0) return;
            if (replaySnapshot) exitReplayMode();
            undoStack.push(cloneState(state));
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            const next = redoStack.pop();
            applySnapshotToBoard(next);
            setStatus('Đã làm lại.', 'info');
        }

        const paletteBlackEl = document.getElementById('chess-palette-black');
        const paletteWhiteEl = document.getElementById('chess-palette-white');
        const paletteActionsEl = document.getElementById('chess-palette-actions');
        const PALETTE_ITEMS = [
            { id: 'bK', label: '♚', title: 'Vua đen', cls: 'black-piece', group: 'black' },
            { id: 'bQ', label: '♛', title: 'Hậu đen', cls: 'black-piece', group: 'black' },
            { id: 'bR', label: '♜', title: 'Xe đen', cls: 'black-piece', group: 'black' },
            { id: 'bB', label: '♝', title: 'Tượng đen', cls: 'black-piece', group: 'black' },
            { id: 'bN', label: '♞', title: 'Mã đen', cls: 'black-piece', group: 'black' },
            { id: 'bP', label: '♟', title: 'Tốt đen', cls: 'black-piece', group: 'black' },
            { id: 'wK', label: '♔', title: 'Vua trắng', cls: 'white-piece', group: 'white' },
            { id: 'wQ', label: '♕', title: 'Hậu trắng', cls: 'white-piece', group: 'white' },
            { id: 'wR', label: '♖', title: 'Xe trắng', cls: 'white-piece', group: 'white' },
            { id: 'wB', label: '♗', title: 'Tượng trắng', cls: 'white-piece', group: 'white' },
            { id: 'wN', label: '♘', title: 'Mã trắng', cls: 'white-piece', group: 'white' },
            { id: 'wP', label: '♙', title: 'Tốt trắng', cls: 'white-piece', group: 'white' },
            { id: 'BLOCK', label: '✕ Cấm ô', title: 'Bật/tắt ô bị cấm đi', cls: 'tool-block', group: 'actions' },
            { id: 'ERASE', label: '⌫ Xóa ô', title: 'Xóa quân hoặc mở ô', cls: 'tool-erase', group: 'actions' }
        ];

        function createPaletteBtn(item) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'chess-tool-btn ' + item.cls + (item.id === activeTool ? ' is-active' : '');
            btn.dataset.tool = item.id;
            btn.title = item.title;
            btn.textContent = item.label;
            return btn;
        }

        function renderPalette() {
            if (!paletteEl.querySelector('.chess-tool-btn[data-tool]')) {
                if (paletteBlackEl && paletteWhiteEl && paletteActionsEl) {
                    const blackFrag = document.createDocumentFragment();
                    const whiteFrag = document.createDocumentFragment();
                    const actionsFrag = document.createDocumentFragment();
                    PALETTE_ITEMS.forEach(function (item) {
                        const btn = createPaletteBtn(item);
                        if (item.group === 'black') blackFrag.appendChild(btn);
                        else if (item.group === 'white') whiteFrag.appendChild(btn);
                        else actionsFrag.appendChild(btn);
                    });
                    paletteBlackEl.appendChild(blackFrag);
                    paletteWhiteEl.appendChild(whiteFrag);
                    paletteActionsEl.insertBefore(actionsFrag, undoBtn || null);
                    return;
                }
                const frag = document.createDocumentFragment();
                PALETTE_ITEMS.forEach(function (item) {
                    frag.appendChild(createPaletteBtn(item));
                });
                paletteEl.insertBefore(frag, undoBtn || null);
                return;
            }
            const toolBtns = paletteEl.querySelectorAll('.chess-tool-btn[data-tool]');
            for (let i = 0; i < toolBtns.length; i++) {
                toolBtns[i].classList.toggle('is-active', toolBtns[i].dataset.tool === activeTool);
            }
        }

        function setStatus(text, type) {
            statusEl.textContent = text;
            statusEl.className = 'chess-status' + (type ? ' ' + type : '');
        }

        function exitReplayMode() {
            if (!replaySnapshot) return;
            state = cloneState(replaySnapshot);
            replaySnapshot = null;
            lastMoveHighlight = null;
            replayBar.hidden = true;
            renderBoard();
        }

        function resetSolutionUI() {
            currentResult = null;
            selectedSolutionIdx = 0;
            activePath = [];
            activeStepIdx = 0;
            solutionTabsEl.innerHTML = '';
            treeEl.innerHTML = '<div class="chess-tree-empty">Bấm "Tìm nước chiếu bí" để chạy vét cạn.</div>';
            statsEl.textContent = '';
            replayBar.hidden = true;
            lastMoveHighlight = null;
        }

        function getMateLegalMovesFrom(fromIdx) {
            if (!mateMode || mateFinished || isMachineThinking) return [];
            const piece = state.board[fromIdx];
            if (!piece || piece[0] !== mateSide) return [];
            const allMoves = generateLegalMoves(state, mateSide);
            const out = [];
            for (let i = 0; i < allMoves.length; i++) {
                if (allMoves[i].from === fromIdx) out.push(allMoves[i]);
            }
            return out;
        }

        function cancelActiveDrag() {
            if (activeDragCleanup) {
                activeDragCleanup();
                activeDragCleanup = null;
            }
        }

        function exitMateMode() {
            if (mateMachineTimer) {
                clearTimeout(mateMachineTimer);
                mateMachineTimer = null;
            }
            cancelActiveDrag();
            isMachineThinking = false;
            mateMode = false;
            mateInitialSnapshot = null;
            mateFinished = false;
            mateWon = false;
            mateHistory = [];
            selectedMateSquare = null;
            mateMovesUsed = 0;
        }

        function renderBoard() {
            const rows = state.rows, cols = state.cols;
            const frag = document.createDocumentFragment();
            const wrap = document.createElement('div');
            wrap.className = 'chess-grid-wrap';

            const grid = document.createElement('div');
            grid.className = 'chess-grid';
            grid.style.gridTemplateColumns = '22px repeat(' + cols + ', minmax(38px, 56px))';

            const legalMap = new Map();
            if (mateMode && selectedMateSquare !== null && !mateFinished && !isMachineThinking) {
                const moves = getMateLegalMovesFrom(selectedMateSquare);
                for (let i = 0; i < moves.length; i++) {
                    legalMap.set(moves[i].to, moves[i]);
                }
            }

            for (let r = 0; r < rows; r++) {
                const rankLabel = document.createElement('div');
                rankLabel.className = 'chess-axis-label';
                rankLabel.textContent = String(rows - r);
                grid.appendChild(rankLabel);

                for (let c = 0; c < cols; c++) {
                    const idx = r * cols + c;
                    const cellBtn = document.createElement('button');
                    cellBtn.type = 'button';
                    cellBtn.className = 'chess-square ' + ((r + c) % 2 === 0 ? 'light' : 'dark');
                    cellBtn.dataset.idx = String(idx);
                    cellBtn.setAttribute('aria-label', coordName(idx, rows, cols));

                    if (state.blocked[idx]) {
                        cellBtn.classList.add('is-blocked');
                        cellBtn.textContent = '';
                    } else if (state.board[idx]) {
                        const meta = PIECE_META[state.board[idx]];
                        const span = document.createElement('span');
                        span.className = 'chess-piece ' + (meta.color === 'w' ? 'is-white' : 'is-black');
                        span.textContent = meta.symbol;
                        cellBtn.appendChild(span);
                        if (mateMode && !mateFinished && !isMachineThinking && meta.color === mateSide) {
                            cellBtn.classList.add('is-mate-piece');
                        }
                    }

                    if (mateMode && selectedMateSquare === idx) {
                        cellBtn.classList.add('is-mate-selected');
                    }

                    const legalMove = legalMap.get(idx);
                    if (legalMove) {
                        cellBtn.classList.add(legalMove.captured ? 'is-legal-capture' : 'is-legal-target');
                    }

                    if (lastMoveHighlight && (lastMoveHighlight.from === idx || lastMoveHighlight.to === idx)) {
                        cellBtn.classList.add('is-last-move');
                    }

                    grid.appendChild(cellBtn);
                }
            }

            // Bottom file labels
            const corner = document.createElement('div');
            corner.className = 'chess-axis-label';
            grid.appendChild(corner);
            for (let c = 0; c < cols; c++) {
                const fileLabel = document.createElement('div');
                fileLabel.className = 'chess-axis-label';
                fileLabel.textContent = String.fromCharCode(97 + c);
                grid.appendChild(fileLabel);
            }

            wrap.appendChild(grid);
            frag.appendChild(wrap);
            boardHost.innerHTML = '';
            boardHost.appendChild(frag);
        }

        function collectDefaultPath(rootNode) {
            const path = [];
            let cur = rootNode;
            while (cur) {
                path.push(cur);
                cur = cur.children && cur.children.length > 0 ? cur.children[0] : null;
            }
            return path;
        }

        function applyStep(stepIdx) {
            if (!replaySnapshot) return;
            activeStepIdx = Math.max(0, Math.min(stepIdx, activePath.length));
            state = cloneState(replaySnapshot);
            lastMoveHighlight = null;
            for (let i = 0; i < activeStepIdx; i++) {
                applyMove(state, activePath[i].move);
                lastMoveHighlight = { from: activePath[i].move.from, to: activePath[i].move.to };
            }
            renderBoard();
            renderTree();
            updateReplayButtons();
        }

        function updateReplayButtons() {
            const disabled = !replaySnapshot || activePath.length === 0;
            stepFirstBtn.disabled = disabled || activeStepIdx <= 0;
            stepPrevBtn.disabled = disabled || activeStepIdx <= 0;
            stepNextBtn.disabled = disabled || activeStepIdx >= activePath.length;
            stepLastBtn.disabled = disabled || activeStepIdx >= activePath.length;
        }

        function renderSolutionTabs() {
            if (!currentResult || !currentResult.solutions.length) {
                solutionTabsEl.innerHTML = '';
                return;
            }
            solutionTabsEl.innerHTML = currentResult.solutions.map(function (sol, idx) {
                const active = idx === selectedSolutionIdx ? ' is-active' : '';
                return '<button type="button" class="chess-sol-pill' + active + '" data-sol-idx="' + idx + '">' +
                    sol.tree.notation + ' (' + sol.mateIn + ' nước)</button>';
            }).join('');
        }

        function renderTree() {
            if (!currentResult || !currentResult.solutions.length) return;
            const rootNode = currentResult.solutions[selectedSolutionIdx].tree;
            const activeSet = new Set(activePath);
            const activeCurrentNode = activeStepIdx > 0 ? activePath[activeStepIdx - 1] : null;

            function buildDom(node, pathToHere, depth) {
                const ul = document.createElement('ul');
                ul.className = 'chess-tree-list' + (depth === 0 ? ' is-root' : '');
                const li = document.createElement('li');
                li.className = 'chess-tree-item';

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'chess-node-btn';
                if (node === activeCurrentNode) btn.classList.add('is-current');
                else if (activeSet.has(node)) btn.classList.add('is-on-path');
                if (node.mate) btn.classList.add('is-mate');

                const moveNumber = Math.ceil(node.ply / 2);
                const prefix = node.ply % 2 === 1 ? (moveNumber + '. ') : (moveNumber + '... ');
                btn.textContent = prefix + node.notation;

                btn.addEventListener('click', function () {
                    // Extend path along primary line from clicked node so Forward works smoothly.
                    const tail = node.children && node.children.length ? collectDefaultPath(node.children[0]) : [];
                    activePath = pathToHere.concat([node]).concat(tail);
                    applyStep(pathToHere.length + 1);
                });

                li.appendChild(btn);

                if (node.children && node.children.length > 0) {
                    const nextPrefix = pathToHere.concat([node]);
                    node.children.forEach(function (child) {
                        li.appendChild(buildDom(child, nextPrefix, depth + 1));
                    });
                }

                ul.appendChild(li);
                return ul;
            }

            treeEl.innerHTML = '';
            treeEl.appendChild(buildDom(rootNode, [], 0));
        }

        function selectSolution(idx) {
            if (!currentResult || !currentResult.solutions[idx]) return;
            selectedSolutionIdx = idx;
            activePath = collectDefaultPath(currentResult.solutions[idx].tree);
            renderSolutionTabs();
            applyStep(1);
        }

        function getSideToMove() {
            const el = panel.querySelector('input[name="chess-turn"]:checked');
            return el ? el.value : 'w';
        }

        paletteEl.addEventListener('click', function (e) {
            if (mateMode || isGeneratingMate || isSolving || isLoadingImage) return;
            const btn = e.target.closest('.chess-tool-btn[data-tool]');
            if (!btn) return;
            activeTool = btn.dataset.tool;
            renderPalette();
        });

        function executeMateUserMove(move) {
            if (!mateMode || mateFinished || isMachineThinking) return;
            mateHistory.push({
                state: cloneState(state),
                movesUsed: mateMovesUsed,
                lastMove: lastMoveHighlight ? { from: lastMoveHighlight.from, to: lastMoveHighlight.to } : null,
                finished: mateFinished,
                won: mateWon
            });

            applyMove(state, move);
            mateMovesUsed++;
            lastMoveHighlight = { from: move.from, to: move.to };
            selectedMateSquare = null;
            renderBoard();

            const defender = oppColor(mateSide);
            const defMoves = generateLegalMoves(state, defender);
            if (defMoves.length === 0) {
                mateFinished = true;
                if (isInCheck(state, defender)) {
                    mateWon = true;
                    syncControlStates();
                    setStatus('Chính xác! Đại ca bấm Mate chơi để chơi tiếp', 'info');
                } else {
                    setStatus('Hòa cờ (máy hết nước đi nhưng không bị chiếu). Bấm Undo để đi lại hoặc Tìm nước chiếu bí để xem đáp án.', 'error');
                }
                return;
            }

            isMachineThinking = true;
            mateMachineTimer = setTimeout(function () {
                mateMachineTimer = null;
                isMachineThinking = false;
                if (!mateMode) return;

                const remaining = mateTargetMoves - mateMovesUsed;
                const reply = pickDefensiveMove(state, mateSide, remaining, defMoves);
                if (reply) {
                    applyMove(state, reply);
                    lastMoveHighlight = { from: reply.from, to: reply.to };
                }
                renderBoard();

                if (mateMovesUsed >= mateTargetMoves) {
                    mateFinished = true;
                    setStatus('Hết ' + mateTargetMoves + ' nước nhưng chưa chiếu bí được máy! Bấm Undo để đi lại hoặc Tìm nước chiếu bí để xem đáp án.', 'error');
                    return;
                }

                const nextAttMoves = generateLegalMoves(state, mateSide);
                if (nextAttMoves.length === 0) {
                    mateFinished = true;
                    const msg = isInCheck(state, mateSide)
                        ? 'Bạn đã bị chiếu bí! Bấm Undo để đi lại.'
                        : 'Hòa cờ (bạn hết nước đi hợp lệ). Bấm Undo để đi lại.';
                    setStatus(msg, 'error');
                    return;
                }

                setStatus('Mode Mate: ' + sideLabel(mateSide) + ' đi — Lượt ' + (mateMovesUsed + 1) + '/' + mateTargetMoves + '.', 'info');
            }, 120);
        }

        boardHost.addEventListener('pointerdown', function (e) {
            if (!mateMode || mateFinished || isMachineThinking) return;
            if (e.button !== undefined && e.button !== 0) return;

            const cellBtn = e.target.closest('.chess-square');
            if (!cellBtn) return;
            const fromIdx = parseInt(cellBtn.dataset.idx, 10);
            const piece = state.board[fromIdx];
            if (!piece || piece[0] !== mateSide) return;

            const legalMoves = getMateLegalMovesFrom(fromIdx);
            const startX = e.clientX;
            const startY = e.clientY;
            let isDragging = false;
            let ghostEl = null;
            let hoveredCell = null;
            const legalByTo = new Map();
            for (let i = 0; i < legalMoves.length; i++) {
                legalByTo.set(legalMoves[i].to, legalMoves[i]);
            }

            function markLegalTargets(active) {
                const squares = boardHost.querySelectorAll('.chess-square');
                for (let i = 0; i < squares.length; i++) {
                    const sq = squares[i];
                    const sqIdx = parseInt(sq.dataset.idx, 10);
                    if (active) {
                        if (sqIdx === fromIdx) sq.classList.add('is-drag-source');
                        const lm = legalByTo.get(sqIdx);
                        if (lm) sq.classList.add(lm.captured ? 'is-legal-capture' : 'is-legal-target');
                    } else {
                        sq.classList.remove('is-drag-source', 'is-legal-target', 'is-legal-capture', 'is-drag-over');
                    }
                }
            }

            function cleanup() {
                document.removeEventListener('pointermove', onPointerMove);
                document.removeEventListener('pointerup', onPointerUp);
                document.removeEventListener('pointercancel', onPointerCancel);
                if (ghostEl && ghostEl.parentNode) ghostEl.parentNode.removeChild(ghostEl);
                ghostEl = null;
                if (hoveredCell) hoveredCell.classList.remove('is-drag-over');
                hoveredCell = null;
                markLegalTargets(false);
                activeDragCleanup = null;
            }

            function onPointerMove(ev) {
                const dx = ev.clientX - startX;
                const dy = ev.clientY - startY;
                if (!isDragging) {
                    if (dx * dx + dy * dy < 25) return;
                    isDragging = true;
                    selectedMateSquare = null;
                    markLegalTargets(true);

                    const meta = PIECE_META[piece];
                    ghostEl = document.createElement('span');
                    ghostEl.className = 'chess-drag-ghost chess-piece ' + (meta.color === 'w' ? 'is-white' : 'is-black');
                    ghostEl.textContent = meta.symbol;
                    document.body.appendChild(ghostEl);
                }

                if (ghostEl) {
                    ghostEl.style.left = ev.clientX + 'px';
                    ghostEl.style.top = ev.clientY + 'px';
                }

                const elUnder = document.elementFromPoint(ev.clientX, ev.clientY);
                const targetCell = elUnder ? elUnder.closest('.chess-square') : null;
                const targetIdx = targetCell ? parseInt(targetCell.dataset.idx, 10) : -1;
                const nextHovered = (targetCell && legalByTo.has(targetIdx)) ? targetCell : null;
                if (hoveredCell && hoveredCell !== nextHovered) {
                    hoveredCell.classList.remove('is-drag-over');
                }
                hoveredCell = nextHovered;
                if (hoveredCell) hoveredCell.classList.add('is-drag-over');
            }

            function finishPointer(ev, cancelled) {
                const wasDragging = isDragging;
                let dropIdx = -1;
                if (wasDragging && !cancelled) {
                    const elUnder = document.elementFromPoint(ev.clientX, ev.clientY);
                    const targetCell = elUnder ? elUnder.closest('.chess-square') : null;
                    if (targetCell) dropIdx = parseInt(targetCell.dataset.idx, 10);
                }
                cleanup();

                if (wasDragging) {
                    suppressNextClick = true;
                    setTimeout(function () { suppressNextClick = false; }, 0);
                    const chosen = (!cancelled && legalByTo.has(dropIdx)) ? legalByTo.get(dropIdx) : null;
                    if (chosen) {
                        executeMateUserMove(chosen);
                    } else {
                        renderBoard();
                    }
                }
            }

            function onPointerUp(ev) { finishPointer(ev, false); }
            function onPointerCancel(ev) { finishPointer(ev, true); }

            cancelActiveDrag();
            activeDragCleanup = cleanup;
            document.addEventListener('pointermove', onPointerMove);
            document.addEventListener('pointerup', onPointerUp);
            document.addEventListener('pointercancel', onPointerCancel);
        });

        boardHost.addEventListener('click', function (e) {
            if (suppressNextClick) {
                suppressNextClick = false;
                return;
            }
            const cellBtn = e.target.closest('.chess-square');
            if (!cellBtn) return;
            const idx = parseInt(cellBtn.dataset.idx, 10);

            if (mateMode) {
                if (mateFinished || isMachineThinking) return;
                if (selectedMateSquare !== null) {
                    const moves = getMateLegalMovesFrom(selectedMateSquare);
                    for (let i = 0; i < moves.length; i++) {
                        if (moves[i].to === idx) {
                            executeMateUserMove(moves[i]);
                            return;
                        }
                    }
                }
                const clickedPiece = state.board[idx];
                if (clickedPiece && clickedPiece[0] === mateSide) {
                    selectedMateSquare = (selectedMateSquare === idx) ? null : idx;
                } else {
                    selectedMateSquare = null;
                }
                renderBoard();
                return;
            }

            if (isGeneratingMate || isSolving || isLoadingImage) return;
            if (replaySnapshot) {
                exitReplayMode();
            }
            resetSolutionUI();
            setStatus('', '');

            const before = cloneState(state);
            if (activeTool === 'BLOCK') {
                state.blocked[idx] = state.blocked[idx] ? 0 : 1;
                if (state.blocked[idx]) state.board[idx] = null;
            } else if (activeTool === 'ERASE') {
                state.board[idx] = null;
                state.blocked[idx] = 0;
            } else {
                state.blocked[idx] = 0;
                state.board[idx] = (state.board[idx] === activeTool) ? null : activeTool;
            }
            if (!statesEqual(before, state)) {
                pushHistory(before);
            }
            renderBoard();
        });

        resizeBtn.addEventListener('click', function () {
            const r = Math.max(2, Math.min(10, parseInt(rowsInput.value, 10) || 6));
            const c = Math.max(2, Math.min(10, parseInt(colsInput.value, 10) || 5));
            rowsInput.value = String(r);
            colsInput.value = String(c);
            if (replaySnapshot) exitReplayMode();
            const nextState = createState(r, c, [], []);
            if (!statesEqual(state, nextState)) {
                pushHistory(cloneState(state));
            }
            state = nextState;
            resetSolutionUI();
            setStatus('Đã tạo bàn cờ ' + r + '×' + c + '.', 'info');
            renderBoard();
        });

        function setSideToMove(color) {
            const radio = panel.querySelector('input[name="chess-turn"][value="' + color + '"]');
            if (radio) radio.checked = true;
        }

        function setupNumericInput(inputEl, onInputExtra) {
            if (!inputEl) return;
            let suppressMouseUp = false;

            function selectAllValue() {
                const len = inputEl.value.length;
                if (!len) return;
                try {
                    inputEl.select();
                    if (typeof inputEl.setSelectionRange === 'function') {
                        inputEl.setSelectionRange(0, len);
                    }
                } catch (_) {}
            }

            inputEl.addEventListener('focus', function () {
                suppressMouseUp = true;
                selectAllValue();
                setTimeout(selectAllValue, 0);
            });

            inputEl.addEventListener('mouseup', function (e) {
                if (suppressMouseUp) {
                    e.preventDefault();
                    suppressMouseUp = false;
                    selectAllValue();
                }
            });

            inputEl.addEventListener('blur', function () {
                suppressMouseUp = false;
            });

            inputEl.addEventListener('input', function () {
                const cleaned = inputEl.value.replace(/[^0-9]/g, '');
                if (inputEl.value !== cleaned) inputEl.value = cleaned;
                if (typeof onInputExtra === 'function') onInputExtra();
            });
        }

        setupNumericInput(rowsInput);
        setupNumericInput(colsInput);
        setupNumericInput(maxMovesInput, function () {
            maxMovesInput.setAttribute('aria-invalid', 'false');
            if (replaySnapshot) {
                exitReplayMode();
                resetSolutionUI();
            }
        });

        panel.querySelectorAll('input[name="chess-turn"]').forEach(function (radio) {
            radio.addEventListener('change', function () {
                if (replaySnapshot) {
                    exitReplayMode();
                    resetSolutionUI();
                    setStatus('', '');
                }
            });
        });

        async function loadChessImage(file) {
            if (!file || file.type.indexOf('image/') !== 0) {
                setStatus('File không phải là hình ảnh.', 'error');
                return;
            }
            isLoadingImage = true;
            syncControlStates();
            setStatus('Đang đọc hình bàn cờ...', 'info');
            try {
                await new Promise(function (resolve) { setTimeout(resolve, 20); });
                const imageData = await loadChessImageData(file);
                const detected = recognizeChessBoardFromImageData(imageData);
                if (replaySnapshot) exitReplayMode();
                const nextState = createState(detected.rows, detected.cols, [], detected.blocked);
                if (!statesEqual(state, nextState)) {
                    pushHistory(cloneState(state));
                }
                state = nextState;
                rowsInput.value = String(detected.rows);
                colsInput.value = String(detected.cols);
                resetSolutionUI();
                renderBoard();

                let blockedCount = 0;
                for (let i = 0; i < detected.blocked.length; i++) {
                    if (detected.blocked[i]) blockedCount++;
                }
                setStatus('Đã nhận bàn cờ ' + detected.rows + '×' + detected.cols + ' (' + blockedCount + ' ô cấm). Hãy xếp quân cờ.', 'info');
            } catch (err) {
                setStatus((err && err.message) ? err.message : 'Không đọc được hình bàn cờ.', 'error');
            } finally {
                isLoadingImage = false;
                syncControlStates();
            }
        }

        if (loadBtn && fileInput) {
            loadBtn.addEventListener('click', function () { fileInput.click(); });
            fileInput.addEventListener('change', function () {
                if (fileInput.files && fileInput.files[0]) {
                    loadChessImage(fileInput.files[0]);
                }
                fileInput.value = '';
            });
        }

        panel.addEventListener('chess:loadimage', function (e) {
            if (e.detail) loadChessImage(e.detail);
        });

        if (fullBtn) {
            fullBtn.addEventListener('click', function () {
                if (replaySnapshot) exitReplayMode();
                const nextState = createFull8x8();
                if (!statesEqual(state, nextState)) {
                    pushHistory(cloneState(state));
                }
                state = nextState;
                rowsInput.value = '8';
                colsInput.value = '8';
                resetSolutionUI();
                setStatus('Đã xếp bàn cờ 8×8 đầy đủ quân 2 bên.', 'info');
                renderBoard();
            });
        }

        clearBtn.addEventListener('click', function () {
            if (isGeneratingMate || isSolving || isLoadingImage) return;
            if (mateMode) {
                exitMateMode();
                state = createState(state.rows, state.cols, [], []);
                undoStack = [];
                redoStack = [];
                resetSolutionUI();
                setStatus('Đã xóa bàn cờ và thoát Mode Mate.', 'info');
                renderBoard();
                syncControlStates();
                return;
            }
            if (replaySnapshot) exitReplayMode();
            const nextState = createState(state.rows, state.cols, [], []);
            if (!statesEqual(state, nextState)) {
                pushHistory(cloneState(state));
            }
            state = nextState;
            resetSolutionUI();
            setStatus('Đã xóa toàn bộ bàn cờ.', 'info');
            renderBoard();
        });

        if (undoBtn) undoBtn.addEventListener('click', performUndo);
        if (redoBtn) redoBtn.addEventListener('click', performRedo);

        document.addEventListener('keydown', function (e) {
            if (panel.hidden) return;
            const activeTag = document.activeElement ? document.activeElement.tagName : '';
            if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const key = (e.key || '').toLowerCase();
            if (key === 'z' && !e.shiftKey) {
                if (mateMode ? mateHistory.length > 0 : undoStack.length > 0) {
                    e.preventDefault();
                    performUndo();
                }
            } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
                if (!mateMode && redoStack.length > 0) {
                    e.preventDefault();
                    performRedo();
                }
            }
        });

        function runBruteForceSolve() {
            if (replaySnapshot) {
                exitReplayMode();
            }
            const rawMaxMoves = maxMovesInput.value.trim();
            const parsedMaxMoves = Number(rawMaxMoves);
            if (!rawMaxMoves || !Number.isInteger(parsedMaxMoves) || parsedMaxMoves < 1 || parsedMaxMoves > 8) {
                maxMovesInput.setAttribute('aria-invalid', 'true');
                setStatus('Vui lòng nhập số nước chiếu bí (từ 1 đến 8).', 'error');
                maxMovesInput.focus();
                return;
            }
            maxMovesInput.setAttribute('aria-invalid', 'false');
            const maxMoves = parsedMaxMoves;
            maxMovesInput.value = String(maxMoves);
            const side = getSideToMove();

            isSolving = true;
            syncControlStates();
            setStatus('Đang vét cạn cây nước đi...', 'info');

            setTimeout(function () {
                const res = solveForcedMate(state, side, maxMoves, {
                    exactMode: true,
                    findAllFirstMoves: true,
                    bottomColor: state.fixedBottomColor || side
                });
                isSolving = false;
                syncControlStates();

                if (!res.ok) {
                    resetSolutionUI();
                    setStatus(res.error, 'error');
                    return;
                }

                currentResult = res;
                let blockedCount = 0;
                for (let i = 0; i < state.blocked.length; i++) blockedCount += state.blocked[i];
                statsEl.textContent = 'Kích thước: ' + state.rows + '×' + state.cols +
                    ' (' + blockedCount + ' ô cấm) | Trạng thái duyệt: ' + res.nodes.toLocaleString('vi-VN') +
                    ' | Thời gian: ' + res.elapsedMs + ' ms' +
                    (res.aborted ? ' (Dừng do vượt giới hạn tìm kiếm)' : '');

                if (res.solutions.length === 0) {
                    solutionTabsEl.innerHTML = '';
                    treeEl.innerHTML = '<div class="chess-tree-empty">' +
                        (res.reason || ('Không tìm thấy cách chiếu bí bắt buộc đúng ' + maxMoves + ' nước.')) +
                        '</div>';
                    replayBar.hidden = true;
                    setStatus('Không có nước chiếu bí thỏa điều kiện.', 'error');
                    return;
                }

                replaySnapshot = cloneState(state);
                replayBar.hidden = false;
                setStatus('Tìm thấy ' + res.solutions.length + ' nước đầu chiếu bí được.', 'info');
                selectSolution(0);
            }, 15);
        }

        solveBtn.addEventListener('click', function () {
            if (isGeneratingMate || isSolving || isLoadingImage) return;
            if (mateMode) {
                const initialSnap = mateInitialSnapshot ? cloneState(mateInitialSnapshot) : cloneState(state);
                const initialSide = mateSide;
                const initialMoves = mateTargetMoves;
                exitMateMode();
                state = initialSnap;
                rowsInput.value = String(state.rows);
                colsInput.value = String(state.cols);
                setSideToMove(initialSide);
                maxMovesInput.value = String(initialMoves);
                maxMovesInput.setAttribute('aria-invalid', 'false');
                undoStack = [];
                redoStack = [];
                resetSolutionUI();
                renderBoard();
                syncControlStates();
            }
            runBruteForceSolve();
        });

        if (mateBtn) {
            mateBtn.addEventListener('click', function () {
                if ((mateMode && !mateWon) || isGeneratingMate || isSolving || isLoadingImage) return;
                if (mateMode) {
                    exitMateMode();
                    renderBoard();
                }
                if (replaySnapshot) exitReplayMode();

                isGeneratingMate = true;
                syncControlStates();
                setStatus('Đang tạo thế cờ chiếu bí ngẫu nhiên...', 'info');

                const gen = createMatePuzzleGenerator();

                function runSlice() {
                    const sliceStart = Date.now();
                    let out = null;
                    while (Date.now() - sliceStart < 60) {
                        out = gen.step();
                        if (out.done) break;
                    }
                    if (!out || !out.done) {
                        setTimeout(runSlice, 0);
                        return;
                    }

                    isGeneratingMate = false;
                    const puzzle = out.puzzle;
                    if (!puzzle) {
                        syncControlStates();
                        setStatus('Chưa tạo được thế cờ phù hợp, vui lòng bấm Mate lại.', 'error');
                        return;
                    }

                    mateMode = true;
                    mateInitialSnapshot = cloneState(puzzle.state);
                    mateSide = puzzle.side;
                    mateTargetMoves = puzzle.n;
                    mateMovesUsed = 0;
                    mateFinished = false;
                    mateWon = false;
                    mateHistory = [];
                    selectedMateSquare = null;

                    state = cloneState(puzzle.state);
                    rowsInput.value = String(state.rows);
                    colsInput.value = String(state.cols);
                    setSideToMove(mateSide);
                    maxMovesInput.value = String(mateTargetMoves);
                    maxMovesInput.setAttribute('aria-invalid', 'false');
                    undoStack = [];
                    redoStack = [];
                    resetSolutionUI();
                    treeEl.innerHTML = '<div class="chess-tree-empty">Mode Mate: Kéo thả (hoặc chạm chọn) quân ' +
                        sideLabel(mateSide) + ' để chiếu bí trong đúng ' + mateTargetMoves +
                        ' nước. Bấm "Tìm nước chiếu bí" để đầu hàng &amp; giải vét cạn từ đầu.</div>';

                    syncControlStates();
                    renderBoard();
                    setStatus('Mode Mate: ' + sideLabel(mateSide) + ' đi trước — chiếu bí trong ' + mateTargetMoves + ' nước (Lượt 1/' + mateTargetMoves + ').', 'info');
                }

                setTimeout(runSlice, 15);
            });
        }

        solutionTabsEl.addEventListener('click', function (e) {
            const pill = e.target.closest('.chess-sol-pill');
            if (!pill) return;
            selectSolution(parseInt(pill.dataset.solIdx, 10));
        });

        stepFirstBtn.addEventListener('click', function () { applyStep(0); });
        stepPrevBtn.addEventListener('click', function () { applyStep(activeStepIdx - 1); });
        stepNextBtn.addEventListener('click', function () { applyStep(activeStepIdx + 1); });
        stepLastBtn.addEventListener('click', function () { applyStep(activePath.length); });

        setSideToMove('b');
        renderPalette();
        renderBoard();
        resetSolutionUI();
        updateHistoryButtons();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mountChessUI);
    } else {
        mountChessUI();
    }
})(typeof window !== 'undefined' ? window : globalThis);
