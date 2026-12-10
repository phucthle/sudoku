(function (root) {
    'use strict';

    /* =========================================================================
       1. PURE CHESS ENGINE FACTORY (Shared verbatim by Main Thread & Blob Worker)
       ========================================================================= */
    function createChessEngineModule() {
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

        const COLOR_PIECES = {
            w: { P: 'wP', N: 'wN', K: 'wK', R: 'wR', B: 'wB', Q: 'wQ' },
            b: { P: 'bP', N: 'bN', K: 'bK', R: 'bR', B: 'bB', Q: 'bQ' }
        };

        const PIECE_ID = {
            wK: 0, wQ: 1, wR: 2, wB: 3, wN: 4, wP: 5,
            bK: 6, bQ: 7, bR: 8, bB: 9, bN: 10, bP: 11
        };

        const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
        const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
        const ALL_DIRS = ORTHO_DIRS.concat(DIAG_DIRS);
        const KNIGHT_DIRS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];

        // Deterministic 64-bit Zobrist tables (up to 10x10 = 100 squares x 12 pieces + turn bit)
        const USE_BIGINT = typeof BigInt === 'function';
        const MAX_SQUARES = 100;
        const ZOBRIST = USE_BIGINT ? new Array(MAX_SQUARES * 12) : null;
        let ZOBRIST_TURN_B = USE_BIGINT ? BigInt(0) : 0;

        if (USE_BIGINT) {
            let seed = BigInt('0x9E3779B97F4A7C15');
            const MASK64 = (BigInt(1) << BigInt(64)) - BigInt(1);
            const C1 = BigInt('0xBF58476D1CE4E5B9');
            const C2 = BigInt('0x94D049BB133111EB');
            const INC = BigInt('0x9E3779B97F4A7C15');
            function nextRand64() {
                seed = (seed + INC) & MASK64;
                let z = seed;
                z = ((z ^ (z >> BigInt(30))) * C1) & MASK64;
                z = ((z ^ (z >> BigInt(27))) * C2) & MASK64;
                return (z ^ (z >> BigInt(31))) & MASK64;
            }
            for (let i = 0; i < MAX_SQUARES * 12; i++) {
                ZOBRIST[i] = nextRand64();
            }
            ZOBRIST_TURN_B = nextRand64();
        }

        function oppColor(color) {
            return color === 'w' ? 'b' : 'w';
        }

        function coordName(idx, rows, cols) {
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            return String.fromCharCode(97 + c) + String(rows - r);
        }

        function syncKingAndHash(state) {
            let wk = -1, bk = -1;
            let h = USE_BIGINT ? BigInt(0) : 0;
            const board = state.board;
            const len = board.length;
            for (let i = 0; i < len; i++) {
                const p = board[i];
                if (!p) continue;
                if (p === 'wK') wk = i;
                else if (p === 'bK') bk = i;
                if (USE_BIGINT && i < MAX_SQUARES) {
                    const pid = PIECE_ID[p];
                    if (pid !== undefined) h ^= ZOBRIST[i * 12 + pid];
                }
            }
            state.wKingIdx = wk;
            state.bKingIdx = bk;
            state.zHash = h;
            state._tracked = true;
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
            if (state._tracked) {
                return color === 'w' ? state.wKingIdx : state.bKingIdx;
            }
            const target = color === 'w' ? 'wK' : 'bK';
            const board = state.board;
            for (let i = 0; i < board.length; i++) {
                if (board[i] === target) return i;
            }
            return -1;
        }

        function inBounds(r, c, rows, cols) {
            return r >= 0 && r < rows && c >= 0 && c < cols;
        }

        function rayAttacked(state, r, c, dirs, pieceA, pieceB) {
            const rows = state.rows, cols = state.cols;
            const board = state.board, blocked = state.blocked;
            for (let d = 0; d < dirs.length; d++) {
                const dr = dirs[d][0], dc = dirs[d][1];
                let nr = r + dr, nc = c + dc;
                while (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
                    const nIdx = nr * cols + nc;
                    if (blocked[nIdx]) break;
                    const p = board[nIdx];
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

        /** Check whether square idx is attacked by `byColor`, respecting blocked walls. */
        function isSquareAttacked(state, idx, byColor, bottomColor) {
            const rows = state.rows, cols = state.cols;
            const blocked = state.blocked, board = state.board;
            if (blocked[idx]) return false;
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            const bot = bottomColor || state.bottomColor || 'w';
            const cp = COLOR_PIECES[byColor];

            // Pawn attacks: bottomColor moves up (dr = -1), so its pawn at (r + 1, c ± 1) attacks (r, c).
            const pawnRow = r + (byColor === bot ? 1 : -1);
            const pawnCode = cp.P;
            if (pawnRow >= 0 && pawnRow < rows) {
                const rowBase = pawnRow * cols;
                if (c > 0) {
                    const pIdx = rowBase + c - 1;
                    if (!blocked[pIdx] && board[pIdx] === pawnCode) return true;
                }
                if (c + 1 < cols) {
                    const pIdx = rowBase + c + 1;
                    if (!blocked[pIdx] && board[pIdx] === pawnCode) return true;
                }
            }

            // Knight attacks: jumps over any intermediate square.
            const knightCode = cp.N;
            for (let i = 0; i < 8; i++) {
                const nr = r + KNIGHT_DIRS[i][0], nc = c + KNIGHT_DIRS[i][1];
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                const nIdx = nr * cols + nc;
                if (!blocked[nIdx] && board[nIdx] === knightCode) return true;
            }

            // King attacks.
            const kingCode = cp.K;
            for (let i = 0; i < 8; i++) {
                const kr = r + ALL_DIRS[i][0], kc = c + ALL_DIRS[i][1];
                if (kr < 0 || kr >= rows || kc < 0 || kc >= cols) continue;
                const kIdx = kr * cols + kc;
                if (!blocked[kIdx] && board[kIdx] === kingCode) return true;
            }

            // Sliding rays: blocked squares stop rays just like obstacles.
            if (rayAttacked(state, r, c, ORTHO_DIRS, cp.R, cp.Q)) return true;
            if (rayAttacked(state, r, c, DIAG_DIRS, cp.B, cp.Q)) return true;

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

        function pushSliding(moves, board, blocked, rows, cols, color, from, r, c, piece, dirs) {
            for (let d = 0; d < dirs.length; d++) {
                const dr = dirs[d][0], dc = dirs[d][1];
                let nr = r + dr, nc = c + dc;
                while (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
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

        function pushStep(moves, board, blocked, rows, cols, color, from, r, c, piece, offsets) {
            for (let i = 0; i < offsets.length; i++) {
                const nr = r + offsets[i][0], nc = c + offsets[i][1];
                if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
                const to = nr * cols + nc;
                if (blocked[to]) continue;
                const target = board[to];
                if (!target || target[0] !== color) {
                    moves.push({ from: from, to: to, piece: piece, captured: target || null });
                }
            }
        }

        function generatePseudoMoves(state, color) {
            const rows = state.rows, cols = state.cols;
            const board = state.board, blocked = state.blocked;
            const moves = [];
            const bot = state.bottomColor || 'w';
            const pawnDr = color === bot ? -1 : 1;

            for (let idx = 0; idx < board.length; idx++) {
                const piece = board[idx];
                if (!piece || piece[0] !== color) continue;
                const r = Math.floor(idx / cols), c = idx % cols;
                const type = piece[1];

                if (type === 'K') pushStep(moves, board, blocked, rows, cols, color, idx, r, c, piece, ALL_DIRS);
                else if (type === 'N') pushStep(moves, board, blocked, rows, cols, color, idx, r, c, piece, KNIGHT_DIRS);
                else if (type === 'R') pushSliding(moves, board, blocked, rows, cols, color, idx, r, c, piece, ORTHO_DIRS);
                else if (type === 'B') pushSliding(moves, board, blocked, rows, cols, color, idx, r, c, piece, DIAG_DIRS);
                else if (type === 'Q') pushSliding(moves, board, blocked, rows, cols, color, idx, r, c, piece, ALL_DIRS);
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
            const from = move.from;
            const to = move.to;
            const piece = move.piece;
            const captured = move.captured;
            state.board[to] = piece;
            state.board[from] = null;
            if (state._tracked) {
                if (piece === 'wK') state.wKingIdx = to;
                else if (piece === 'bK') state.bKingIdx = to;
                if (captured === 'wK') state.wKingIdx = -1;
                else if (captured === 'bK') state.bKingIdx = -1;
                if (USE_BIGINT) {
                    const pid = PIECE_ID[piece];
                    let h = state.zHash ^ ZOBRIST[from * 12 + pid] ^ ZOBRIST[to * 12 + pid];
                    if (captured) h ^= ZOBRIST[to * 12 + PIECE_ID[captured]];
                    state.zHash = h;
                }
            }
        }

        function undoMove(state, move) {
            const from = move.from;
            const to = move.to;
            const piece = move.piece;
            const captured = move.captured;
            state.board[from] = piece;
            state.board[to] = captured;
            if (state._tracked) {
                if (piece === 'wK') state.wKingIdx = from;
                else if (piece === 'bK') state.bKingIdx = from;
                if (captured === 'wK') state.wKingIdx = to;
                else if (captured === 'bK') state.bKingIdx = to;
                if (USE_BIGINT) {
                    const pid = PIECE_ID[piece];
                    let h = state.zHash ^ ZOBRIST[from * 12 + pid] ^ ZOBRIST[to * 12 + pid];
                    if (captured) h ^= ZOBRIST[to * 12 + PIECE_ID[captured]];
                    state.zHash = h;
                }
            }
        }

        function hasAnyLegalMove(state, color) {
            const pseudo = generatePseudoMoves(state, color);
            for (let i = 0; i < pseudo.length; i++) {
                const m = pseudo[i];
                applyMove(state, m);
                const legal = !isInCheck(state, color);
                undoMove(state, m);
                if (legal) return true;
            }
            return false;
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
            if (USE_BIGINT && state._tracked && state.board.length <= MAX_SQUARES) {
                return turn === 'b' ? (state.zHash ^ ZOBRIST_TURN_B) : state.zHash;
            }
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
                bottomColor: sideToMove,
                sharedTT: null
            }, options || {});

            const state = cloneState(initialState);
            state.bottomColor = opts.bottomColor || sideToMove;
            syncKingAndHash(state);

            const err = validatePosition(state, sideToMove, state.bottomColor);
            if (err) return { ok: false, error: err };

            const attacker = sideToMove;
            const defender = oppColor(attacker);
            const startMs = Date.now();
            let nodes = 0;
            let aborted = false;
            const tt = opts.sharedTT || new Map();
            const MAX_TT = 250000;

            function setTT(key, entry) {
                if (tt.size >= MAX_TT && !tt.has(key)) return;
                tt.set(key, entry);
            }

            function checkLimits() {
                nodes++;
                if (nodes > opts.maxNodes || ((nodes & 4095) === 0 && (Date.now() - startMs > opts.timeLimitMs))) {
                    aborted = true;
                }
                return aborted;
            }

            /**
             * Returns exact forced-mate distance in attacker moves (1..budget for attacker, 0..budget for defender),
             * or Infinity if impossible within budget.
             */
            function search(turn, budget, deadlineMs, inCheckHint) {
                if (deadlineMs) {
                    if ((++nodes & 1023) === 0 && Date.now() > deadlineMs) return Infinity;
                } else if (aborted || checkLimits()) {
                    return Infinity;
                }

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
                    let bestFrom = -1;
                    let bestTo = -1;
                    for (let i = 0; i < moves.length; i++) {
                        const m = moves[i];
                        const effBudget = best < Infinity ? (best - 1) : budget;
                        if (effBudget <= 0) break;

                        let dist;
                        if (effBudget === 1) {
                            if (!m.givesCheck) continue;
                            applyMove(state, m);
                            dist = hasAnyLegalMove(state, defender) ? Infinity : 1;
                            undoMove(state, m);
                        } else {
                            applyMove(state, m);
                            const sub = search(defender, effBudget - 1, deadlineMs, m.givesCheck);
                            dist = sub === Infinity ? Infinity : (1 + sub);
                            undoMove(state, m);
                        }

                        if (!deadlineMs && aborted) return Infinity;
                        if (dist < best) {
                            best = dist;
                            bestFrom = m.from;
                            bestTo = m.to;
                            if (best === 1) break;
                        }
                    }

                    if (best < Infinity) {
                        setTT(key, { exact: best, bestFrom: bestFrom, bestTo: bestTo });
                    } else if (!aborted && !deadlineMs) {
                        setTT(key, { failBudget: Math.max((cached && cached.failBudget) || 0, budget) });
                    }
                    return best;
                } else {
                    const moves = generateLegalMoves(state, defender);
                    if (moves.length === 0) {
                        const inChk = inCheckHint !== undefined ? inCheckHint : isInCheck(state, defender);
                        if (inChk) {
                            setTT(key, { exact: 0 });
                            return 0;
                        }
                        setTT(key, { failBudget: Infinity });
                        return Infinity;
                    }
                    if (budget <= 0) {
                        if (!aborted && !deadlineMs) {
                            setTT(key, { failBudget: Math.max((cached && cached.failBudget) || 0, 0) });
                        }
                        return Infinity;
                    }

                    let worst = 0;
                    for (let i = 0; i < moves.length; i++) {
                        const m = moves[i];
                        applyMove(state, m);
                        const dist = search(attacker, budget, deadlineMs);
                        undoMove(state, m);

                        if (!deadlineMs && aborted) return Infinity;
                        if (dist === Infinity) {
                            if (!aborted && !deadlineMs) {
                                setTT(key, { failBudget: Math.max((cached && cached.failBudget) || 0, budget) });
                            }
                            return Infinity;
                        }
                        if (dist > worst) worst = dist;
                    }

                    setTT(key, { exact: worst });
                    return worst;
                }
            }

            const BUILD_SAFETY_MS = 2500;

            function buildTree(turn, budget, moveJustPlayed, ply, buildDeadline) {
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
                    if (budget <= 0 || Date.now() > buildDeadline) {
                        return {
                            move: moveJustPlayed,
                            notation: formatMove(moveJustPlayed, state.rows, state.cols, moveJustPlayed.givesCheck ? '+' : ''),
                            mate: false,
                            ply: ply,
                            children: []
                        };
                    }

                    // Evaluate each defender response to sort longest resistance first.
                    const entries = [];
                    for (let i = 0; i < defMoves.length; i++) {
                        const rm = defMoves[i];
                        applyMove(state, rm);
                        const dist = search(attacker, budget, buildDeadline);
                        const child = buildTree(attacker, budget, rm, ply + 1, buildDeadline);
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
                    const attMoves = generateLegalMoves(state, attacker);
                    let bestMove = null;
                    let bestDist = Infinity;

                    // Fast path: reuse cached winning move from TT
                    const key = stateKey(state, attacker);
                    const cached = tt.get(key);
                    if (cached && cached.exact !== undefined && cached.exact <= budget && cached.bestFrom >= 0) {
                        for (let i = 0; i < attMoves.length; i++) {
                            if (attMoves[i].from === cached.bestFrom && attMoves[i].to === cached.bestTo) {
                                bestMove = attMoves[i];
                                bestDist = cached.exact;
                                break;
                            }
                        }
                    }

                    if (!bestMove) {
                        for (let i = 0; i < attMoves.length; i++) {
                            const am = attMoves[i];
                            const effBudget = bestDist < Infinity ? (bestDist - 1) : budget;
                            if (effBudget <= 0) break;

                            let dist;
                            if (effBudget === 1) {
                                if (!am.givesCheck) continue;
                                applyMove(state, am);
                                dist = hasAnyLegalMove(state, defender) ? Infinity : 1;
                                undoMove(state, am);
                            } else {
                                applyMove(state, am);
                                const sub = search(defender, effBudget - 1, buildDeadline, am.givesCheck);
                                dist = sub === Infinity ? Infinity : (1 + sub);
                                undoMove(state, am);
                            }

                            if (dist < bestDist) {
                                bestDist = dist;
                                bestMove = am;
                                if (bestDist === 1) break;
                            }
                            if (Date.now() > buildDeadline && bestMove) break;
                        }
                    }

                    if (!bestMove) {
                        return {
                            move: moveJustPlayed,
                            notation: formatMove(moveJustPlayed, state.rows, state.cols, moveJustPlayed.givesCheck ? '+' : ''),
                            mate: false,
                            ply: ply,
                            children: []
                        };
                    }

                    applyMove(state, bestMove);
                    const replyNode = buildTree(defender, Math.min(budget - 1, bestDist - 1), bestMove, ply + 1, buildDeadline);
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

                let dist;
                if (maxMoves === 1) {
                    if (!m.givesCheck) continue;
                    applyMove(state, m);
                    dist = hasAnyLegalMove(state, defender) ? Infinity : 1;
                    undoMove(state, m);
                } else {
                    applyMove(state, m);
                    const sub = search(defender, maxMoves - 1, 0, m.givesCheck);
                    dist = sub === Infinity ? Infinity : (1 + sub);
                    undoMove(state, m);
                }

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
                const tree = buildTree(defender, c.mateIn - 1, c.move, 1, Date.now() + BUILD_SAFETY_MS);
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

            function verifyExact(st, side, n, sharedTT) {
                if (validatePosition(st, side, side)) return null;
                const res = solveForcedMate(st, side, n, {
                    exactMode: true,
                    findAllFirstMoves: true,
                    maxNodes: 250000,
                    timeLimitMs: 450,
                    bottomColor: side,
                    sharedTT: sharedTT || null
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

                // Share TT across all iterative deepening depths for the same board/side
                const sharedTT = new Map();
                const maxSearch = targetN <= 3 ? targetN + 1 : 8;
                let foundSol = null;
                for (let d = 1; d <= maxSearch; d++) {
                    const res = solveForcedMate(cand.state, cand.side, d, {
                        exactMode: true,
                        findAllFirstMoves: false,
                        maxNodes: d <= 3 ? 25000 : 85000,
                        timeLimitMs: 100,
                        bottomColor: cand.side,
                        sharedTT: sharedTT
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
                        const verifiedFb = verifyExact(cand.state, cand.side, foundSol.mateIn, sharedTT);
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

                const verified = verifyExact(cur, cand.side, targetN, sharedTT);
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

            const work = cloneState(state);
            work.bottomColor = bot;
            const sharedTT = new Map();
            let bestMove = defMoves[0];
            let bestScore = -Infinity;

            for (let i = 0; i < defMoves.length; i++) {
                const dm = defMoves[i];
                // Skip evaluating weaker tie-breakers if we already have an unbeatable refutation
                const maxPossibleRefutation = 1000 + (dm.captured ? 10 : 0) + (dm.givesCheck ? 5 : 0);
                if (bestScore >= 1000 && maxPossibleRefutation <= bestScore) continue;

                applyMove(work, dm);
                const res = solveForcedMate(work, attackerSide, remainingMoves, {
                    exactMode: false,
                    findAllFirstMoves: false,
                    maxNodes: 70000,
                    timeLimitMs: 120,
                    bottomColor: bot,
                    sharedTT: sharedTT
                });
                undoMove(work, dm);

                let score;
                if (!res.aborted && res.ok && res.solutions && res.solutions.length === 0) {
                    // Refutes forced mate within remainingMoves; prefer captures/checks among refutations.
                    score = maxPossibleRefutation;
                } else if (res.ok && res.solutions && res.solutions.length > 0) {
                    score = res.solutions[0].mateIn;
                } else if (res.aborted) {
                    score = remainingMoves + 1;
                } else {
                    score = 0;
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestMove = dm;
                    if (bestScore >= 1015) break;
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

        function rgbDistSq(r1, g1, b1, r2, g2, b2) {
            const dr = r1 - r2;
            const dg = g1 - g2;
            const db = b1 - b2;
            return dr * dr + dg * dg + db * db;
        }

        function rgbDist(a, b) {
            return Math.sqrt(rgbDistSq(a[0], a[1], a[2], b[0], b[1], b[2]));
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
            const bgR = bg[0], bgG = bg[1], bgB = bg[2];
            const thrSq = 42 * 42;
            let matchCount = 0;
            for (let i = 0; i < samples.length; i++) {
                const s = samples[i];
                if (rgbDistSq(s[0], s[1], s[2], bgR, bgG, bgB) <= thrSq) matchCount++;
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
            const bgR = bgColor[0], bgG = bgColor[1], bgB = bgColor[2];
            const hasOuterBg = bgInfo.hasOuterBg;

            let xSpan0 = 0, xSpan1 = w - 1;
            let ySpan0 = 0, ySpan1 = h - 1;

            if (hasOuterBg) {
                const rowNonBg = new Int32Array(h);
                const colNonBg = new Int32Array(w);
                const thrSq = 1600; // 40 * 40
                for (let y = 0; y < h; y++) {
                    let idx = y * w * 4;
                    for (let x = 0; x < w; x++, idx += 4) {
                        const dr = d[idx] - bgR;
                        const dg = d[idx + 1] - bgG;
                        const db = d[idx + 2] - bgB;
                        if (dr * dr + dg * dg + db * db > thrSq) {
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
            const rowBytes = w * 4;

            function maxChanDiff(idxA, idxB) {
                const dr = Math.abs(d[idxA] - d[idxB]);
                const dg = Math.abs(d[idxA + 1] - d[idxB + 1]);
                const db = Math.abs(d[idxA + 2] - d[idxB + 2]);
                return dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
            }

            // Single cache-friendly row-major pass for both edgeX and edgeY
            const xEdgeStart = Math.max(1, xSpan0);
            const xEdgeEnd = Math.min(w - 1, xSpan1);
            const yEdgeStart = Math.max(1, ySpan0);
            const yEdgeEnd = Math.min(h - 1, ySpan1);
            for (let y = ySpan0; y <= ySpan1; y++) {
                const canEdgeY = y >= yEdgeStart && y < yEdgeEnd;
                let idx = (y * w + xSpan0) * 4;
                for (let x = xSpan0; x <= xSpan1; x++, idx += 4) {
                    if (x >= xEdgeStart && x < xEdgeEnd) {
                        const dx1 = maxChanDiff(idx, idx - 4);
                        const dx2 = maxChanDiff(idx + 4, idx - 4);
                        if (dx1 > 12 || dx2 > 12) edgeX[x]++;
                    }
                    if (canEdgeY) {
                        const dy1 = maxChanDiff(idx, idx - rowBytes);
                        const dy2 = maxChanDiff(idx + rowBytes, idx - rowBytes);
                        if (dy1 > 12 || dy2 > 12) edgeY[y]++;
                    }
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
                const bgThrSq = 48 * 48;
                function stripHasBoardCell(nx0, ny0, nRows, nCols, checkRow, checkCol) {
                    const cornerPts = [[0.10, 0.10], [0.90, 0.10], [0.10, 0.90], [0.90, 0.90]];
                    for (let r = 0; r < nRows; r++) {
                        if (checkRow !== null && r !== checkRow) continue;
                        for (let c = 0; c < nCols; c++) {
                            if (checkCol !== null && c !== checkCol) continue;
                            const cx0 = nx0 + c * cw;
                            const cy0 = ny0 + r * ch;
                            if (cx0 + cw * 0.5 < 0 || cx0 + cw * 0.5 >= w || cy0 + ch * 0.5 < 0 || cy0 + ch * 0.5 >= h) continue;
                            let nonBgCorners = 0;
                            for (let k = 0; k < 4; k++) {
                                const px = Math.max(0, Math.min(w - 1, Math.round(cx0 + cornerPts[k][0] * cw)));
                                const py = Math.max(0, Math.min(h - 1, Math.round(cy0 + cornerPts[k][1] * ch)));
                                const idx = (py * w + px) * 4;
                                if (rgbDistSq(d[idx], d[idx + 1], d[idx + 2], bgR, bgG, bgB) > bgThrSq) nonBgCorners++;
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

        return {
            PIECE_META: PIECE_META,
            oppColor: oppColor,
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
    }

    const ChessEngine = createChessEngineModule();
    const PIECE_META = ChessEngine.PIECE_META;
    const oppColor = ChessEngine.oppColor;
    const createState = ChessEngine.createState;
    const cloneState = ChessEngine.cloneState;
    const coordName = ChessEngine.coordName;
    const isInCheck = ChessEngine.isInCheck;
    const generateLegalMoves = ChessEngine.generateLegalMoves;
    const applyMove = ChessEngine.applyMove;
    const solveForcedMate = ChessEngine.solveForcedMate;
    const createMatePuzzleGenerator = ChessEngine.createMatePuzzleGenerator;
    const pickDefensiveMove = ChessEngine.pickDefensiveMove;
    const createFull8x8 = ChessEngine.createFull8x8;
    const recognizeChessBoardFromImageData = ChessEngine.recognizeChessBoardFromImageData;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ChessEngine;
    }
    if (typeof window !== 'undefined') {
        window.ChessEngine = ChessEngine;
    }

    /* =========================================================================
       2. BROWSER UI MOUNTING & BLOB WEB WORKER BRIDGE
       ========================================================================= */
    if (typeof document === 'undefined') return;

    function createChessWorkerClient() {
        let worker = null;
        let workerUrl = null;
        let workerDisabled = false;
        let nextReqId = 1;
        let activeReq = null;

        function ensureWorker() {
            if (workerDisabled || typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
                return null;
            }
            if (worker) return worker;
            try {
                const workerBody = [
                    'const Engine = (' + createChessEngineModule.toString() + ')();',
                    'self.onmessage = function (ev) {',
                    '  const msg = ev.data || {};',
                    '  try {',
                    '    if (msg.type === "solve") {',
                    '      const res = Engine.solveForcedMate(msg.state, msg.side, msg.maxMoves, msg.opts);',
                    '      self.postMessage({ id: msg.id, ok: true, result: res });',
                    '    } else if (msg.type === "generateMate") {',
                    '      const puzzle = Engine.generateRandomMatePuzzle(msg.opts);',
                    '      self.postMessage({ id: msg.id, ok: true, result: puzzle });',
                    '    } else if (msg.type === "pickDefense") {',
                    '      const reply = Engine.pickDefensiveMove(msg.state, msg.attackerSide, msg.remaining, msg.defMoves);',
                    '      self.postMessage({ id: msg.id, ok: true, result: reply });',
                    '    }',
                    '  } catch (err) {',
                    '    self.postMessage({ id: msg.id, ok: false, error: err && err.message ? err.message : String(err) });',
                    '  }',
                    '};'
                ].join('\n');
                const blob = new Blob([workerBody], { type: 'application/javascript' });
                workerUrl = URL.createObjectURL(blob);
                worker = new Worker(workerUrl);
                worker.onmessage = function (ev) {
                    const data = ev.data || {};
                    if (!activeReq || data.id !== activeReq.id) return;
                    const req = activeReq;
                    activeReq = null;
                    if (data.ok) req.resolve(data.result);
                    else req.reject(new Error(data.error || 'Worker error'));
                };
                worker.onerror = function () {
                    workerDisabled = true;
                    terminateWorker();
                    if (activeReq) {
                        const req = activeReq;
                        activeReq = null;
                        req.fallback();
                    }
                };
                return worker;
            } catch (_) {
                workerDisabled = true;
                return null;
            }
        }

        function terminateWorker() {
            if (worker) {
                try { worker.terminate(); } catch (_) {}
                worker = null;
            }
            if (workerUrl) {
                try { URL.revokeObjectURL(workerUrl); } catch (_) {}
                workerUrl = null;
            }
        }

        function cancelActive() {
            if (activeReq) {
                activeReq = null;
                terminateWorker();
            }
        }

        function runTask(payload, fallbackFn) {
            cancelActive();
            const w = ensureWorker();
            if (!w) {
                return new Promise(function (resolve) {
                    setTimeout(function () { resolve(fallbackFn()); }, 15);
                });
            }
            const id = nextReqId++;
            return new Promise(function (resolve, reject) {
                activeReq = {
                    id: id,
                    resolve: resolve,
                    reject: reject,
                    fallback: function () { resolve(fallbackFn()); }
                };
                payload.id = id;
                w.postMessage(payload);
            });
        }

        return {
            runTask: runTask,
            cancelActive: cancelActive
        };
    }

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

        const workerClient = createChessWorkerClient();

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
        let taskGeneration = 0;

        // Cached static control lists
        const turnRadios = Array.from(panel.querySelectorAll('input[name="chess-turn"]'));
        let cachedToolBtns = [];

        // Cached board DOM for in-place diffing (preserves focus & scrollLeft)
        let boardDom = {
            rows: 0,
            cols: 0,
            gridEl: null,
            squares: [],
            pieceSpans: []
        };

        // Cached move-tree DOM for in-place step highlighting (preserves scrollTop)
        let treeNodeMap = new Map();
        let treeBtnToEntry = new WeakMap();
        let prevCurrentBtn = null;
        let prevOnPathBtns = [];

        // Cached legal moves for current Mate Mode position
        let mateLegalCache = { stateRef: null, moves: null };
        function invalidateMateLegalCache() {
            mateLegalCache.stateRef = null;
            mateLegalCache.moves = null;
        }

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

            for (let i = 0; i < cachedToolBtns.length; i++) {
                cachedToolBtns[i].disabled = lockConfigAndPalette;
            }

            if (busy) {
                if (undoBtn) undoBtn.disabled = true;
                if (redoBtn) redoBtn.disabled = true;
                if (solveBtn) solveBtn.disabled = true;
                if (clearBtn) clearBtn.disabled = true;
            } else if (mateMode) {
                if (undoBtn) undoBtn.disabled = isMachineThinking;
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
            invalidateMateLegalCache();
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
                invalidateMateLegalCache();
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
            if (cachedToolBtns.length === 0) {
                if (paletteBlackEl && paletteWhiteEl && paletteActionsEl) {
                    const blackFrag = document.createDocumentFragment();
                    const whiteFrag = document.createDocumentFragment();
                    const actionsFrag = document.createDocumentFragment();
                    PALETTE_ITEMS.forEach(function (item) {
                        const btn = createPaletteBtn(item);
                        cachedToolBtns.push(btn);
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
                    const btn = createPaletteBtn(item);
                    cachedToolBtns.push(btn);
                    frag.appendChild(btn);
                });
                paletteEl.insertBefore(frag, undoBtn || null);
                return;
            }
            for (let i = 0; i < cachedToolBtns.length; i++) {
                cachedToolBtns[i].classList.toggle('is-active', cachedToolBtns[i].dataset.tool === activeTool);
            }
        }

        function setStatus(text, type) {
            statusEl.textContent = text;
            statusEl.className = 'chess-status' + (type ? ' ' + type : '');
        }

        function exitReplayMode() {
            if (!replaySnapshot) return;
            state = cloneState(replaySnapshot);
            invalidateMateLegalCache();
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
            treeNodeMap.clear();
            prevCurrentBtn = null;
            prevOnPathBtns = [];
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
            if (mateLegalCache.stateRef !== state || !mateLegalCache.moves) {
                mateLegalCache.stateRef = state;
                mateLegalCache.moves = generateLegalMoves(state, mateSide);
            }
            const allMoves = mateLegalCache.moves;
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
            taskGeneration++;
            workerClient.cancelActive();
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
            invalidateMateLegalCache();
        }

        function ensureBoardDom(rows, cols) {
            if (boardDom.rows === rows && boardDom.cols === cols && boardDom.squares.length === rows * cols) {
                return;
            }
            const frag = document.createDocumentFragment();
            const wrap = document.createElement('div');
            wrap.className = 'chess-grid-wrap';

            const grid = document.createElement('div');
            grid.className = 'chess-grid';
            grid.style.gridTemplateColumns = '22px repeat(' + cols + ', minmax(38px, 56px))';

            const squares = new Array(rows * cols);
            const pieceSpans = new Array(rows * cols);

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

                    const span = document.createElement('span');
                    span.className = 'chess-piece';
                    span.hidden = true;
                    cellBtn.appendChild(span);

                    squares[idx] = cellBtn;
                    pieceSpans[idx] = span;
                    grid.appendChild(cellBtn);
                }
            }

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
            boardHost.textContent = '';
            boardHost.appendChild(frag);

            boardDom.rows = rows;
            boardDom.cols = cols;
            boardDom.gridEl = grid;
            boardDom.squares = squares;
            boardDom.pieceSpans = pieceSpans;
        }

        function renderBoard() {
            const rows = state.rows, cols = state.cols;
            ensureBoardDom(rows, cols);

            const legalMap = new Map();
            if (mateMode && selectedMateSquare !== null && !mateFinished && !isMachineThinking) {
                const moves = getMateLegalMovesFrom(selectedMateSquare);
                for (let i = 0; i < moves.length; i++) {
                    legalMap.set(moves[i].to, moves[i]);
                }
            }

            const canMoveMate = mateMode && !mateFinished && !isMachineThinking;
            const total = rows * cols;
            for (let idx = 0; idx < total; idx++) {
                const cellBtn = boardDom.squares[idx];
                const span = boardDom.pieceSpans[idx];
                const isBlocked = state.blocked[idx] === 1;
                const pieceCode = isBlocked ? null : state.board[idx];

                cellBtn.classList.toggle('is-blocked', isBlocked);
                cellBtn.classList.remove('is-drag-source', 'is-drag-over');

                if (pieceCode) {
                    const meta = PIECE_META[pieceCode];
                    if (span.hidden) span.hidden = false;
                    if (span.textContent !== meta.symbol) span.textContent = meta.symbol;
                    const wantCls = 'chess-piece ' + (meta.color === 'w' ? 'is-white' : 'is-black');
                    if (span.className !== wantCls) span.className = wantCls;
                    cellBtn.classList.toggle('is-mate-piece', canMoveMate && meta.color === mateSide);
                } else {
                    if (!span.hidden) span.hidden = true;
                    if (span.textContent !== '') span.textContent = '';
                    cellBtn.classList.remove('is-mate-piece');
                }

                cellBtn.classList.toggle('is-mate-selected', mateMode && selectedMateSquare === idx);

                const legalMove = legalMap.get(idx);
                cellBtn.classList.toggle('is-legal-capture', Boolean(legalMove && legalMove.captured));
                cellBtn.classList.toggle('is-legal-target', Boolean(legalMove && !legalMove.captured));

                const isLast = Boolean(lastMoveHighlight && (lastMoveHighlight.from === idx || lastMoveHighlight.to === idx));
                cellBtn.classList.toggle('is-last-move', isLast);
            }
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

        function updateTreeHighlight() {
            if (prevCurrentBtn) {
                prevCurrentBtn.classList.remove('is-current');
                prevCurrentBtn = null;
            }
            for (let i = 0; i < prevOnPathBtns.length; i++) {
                prevOnPathBtns[i].classList.remove('is-on-path');
            }
            prevOnPathBtns = [];

            const activeCurrentNode = activeStepIdx > 0 ? activePath[activeStepIdx - 1] : null;
            for (let i = 0; i < activePath.length; i++) {
                const node = activePath[i];
                const btn = treeNodeMap.get(node);
                if (!btn) continue;
                if (node === activeCurrentNode) {
                    btn.classList.add('is-current');
                    prevCurrentBtn = btn;
                } else {
                    btn.classList.add('is-on-path');
                    prevOnPathBtns.push(btn);
                }
            }
            if (prevCurrentBtn && typeof prevCurrentBtn.scrollIntoView === 'function') {
                prevCurrentBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
        }

        function applyStep(stepIdx) {
            if (!replaySnapshot) return;
            activeStepIdx = Math.max(0, Math.min(stepIdx, activePath.length));
            state = cloneState(replaySnapshot);
            invalidateMateLegalCache();
            lastMoveHighlight = null;
            for (let i = 0; i < activeStepIdx; i++) {
                applyMove(state, activePath[i].move);
                lastMoveHighlight = { from: activePath[i].move.from, to: activePath[i].move.to };
            }
            renderBoard();
            updateTreeHighlight();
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

        function buildTreeDom() {
            treeNodeMap.clear();
            treeBtnToEntry = new WeakMap();
            prevCurrentBtn = null;
            prevOnPathBtns = [];
            if (!currentResult || !currentResult.solutions.length) return;
            const rootNode = currentResult.solutions[selectedSolutionIdx].tree;

            function buildDom(node, pathToHere, depth) {
                const ul = document.createElement('ul');
                ul.className = 'chess-tree-list' + (depth === 0 ? ' is-root' : '');
                const li = document.createElement('li');
                li.className = 'chess-tree-item';

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'chess-node-btn' + (node.mate ? ' is-mate' : '');

                const moveNumber = Math.ceil(node.ply / 2);
                const prefix = node.ply % 2 === 1 ? (moveNumber + '. ') : (moveNumber + '... ');
                btn.textContent = prefix + node.notation;

                treeNodeMap.set(node, btn);
                treeBtnToEntry.set(btn, { node: node, pathToHere: pathToHere });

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

            treeEl.textContent = '';
            treeEl.appendChild(buildDom(rootNode, [], 0));
        }

        // Single delegated click listener for all move-tree buttons
        treeEl.addEventListener('click', function (e) {
            const btn = e.target.closest('.chess-node-btn');
            if (!btn) return;
            const entry = treeBtnToEntry.get(btn);
            if (!entry) return;
            const node = entry.node;
            const tail = node.children && node.children.length ? collectDefaultPath(node.children[0]) : [];
            activePath = entry.pathToHere.concat([node]).concat(tail);
            applyStep(entry.pathToHere.length + 1);
        });

        function selectSolution(idx) {
            if (!currentResult || !currentResult.solutions[idx]) return;
            selectedSolutionIdx = idx;
            activePath = collectDefaultPath(currentResult.solutions[idx].tree);
            renderSolutionTabs();
            buildTreeDom();
            applyStep(1);
        }

        function getSideToMove() {
            for (let i = 0; i < turnRadios.length; i++) {
                if (turnRadios[i].checked) return turnRadios[i].value;
            }
            return 'w';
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
            invalidateMateLegalCache();
            mateMovesUsed++;
            lastMoveHighlight = { from: move.from, to: move.to };
            selectedMateSquare = null;

            const defender = oppColor(mateSide);
            const defMoves = generateLegalMoves(state, defender);
            if (defMoves.length === 0) {
                mateFinished = true;
                if (isInCheck(state, defender)) {
                    mateWon = true;
                    syncControlStates();
                    renderBoard();
                    setStatus('Chính xác! Đại ca bấm Mate chơi để chơi tiếp', 'info');
                } else {
                    syncControlStates();
                    renderBoard();
                    setStatus('Hòa cờ (máy hết nước đi nhưng không bị chiếu). Bấm Undo để đi lại hoặc Tìm nước chiếu bí để xem đáp án.', 'error');
                }
                return;
            }

            isMachineThinking = true;
            syncControlStates();
            renderBoard();

            const genAtStart = taskGeneration;
            const remaining = mateTargetMoves - mateMovesUsed;
            const snapState = cloneState(state);

            mateMachineTimer = setTimeout(function () {
                mateMachineTimer = null;
                if (!mateMode || genAtStart !== taskGeneration) return;

                workerClient.runTask(
                    {
                        type: 'pickDefense',
                        state: snapState,
                        attackerSide: mateSide,
                        remaining: remaining,
                        defMoves: defMoves
                    },
                    function () {
                        return pickDefensiveMove(snapState, mateSide, remaining, defMoves);
                    }
                ).then(function (reply) {
                    if (!mateMode || genAtStart !== taskGeneration) return;
                    isMachineThinking = false;

                    if (reply) {
                        applyMove(state, reply);
                        invalidateMateLegalCache();
                        lastMoveHighlight = { from: reply.from, to: reply.to };
                    }

                    if (mateMovesUsed >= mateTargetMoves) {
                        mateFinished = true;
                        syncControlStates();
                        renderBoard();
                        setStatus('Hết ' + mateTargetMoves + ' nước nhưng chưa chiếu bí được máy! Bấm Undo để đi lại hoặc Tìm nước chiếu bí để xem đáp án.', 'error');
                        return;
                    }

                    const nextAttMoves = generateLegalMoves(state, mateSide);
                    if (nextAttMoves.length === 0) {
                        mateFinished = true;
                        const msg = isInCheck(state, mateSide)
                            ? 'Bạn đã bị chiếu bí! Bấm Undo để đi lại.'
                            : 'Hòa cờ (bạn hết nước đi hợp lệ). Bấm Undo để đi lại.';
                        syncControlStates();
                        renderBoard();
                        setStatus(msg, 'error');
                        return;
                    }

                    syncControlStates();
                    renderBoard();
                    setStatus('Mode Mate: ' + sideLabel(mateSide) + ' đi — Lượt ' + (mateMovesUsed + 1) + '/' + mateTargetMoves + '.', 'info');
                }).catch(function () {
                    if (genAtStart !== taskGeneration) return;
                    isMachineThinking = false;
                    syncControlStates();
                    renderBoard();
                });
            }, 90);
        }

        boardHost.addEventListener('pointerdown', function (e) {
            if (!mateMode || mateFinished || isMachineThinking) return;
            if (e.isPrimary === false) return;
            if (e.button !== undefined && e.button !== 0) return;

            const cellBtn = e.target.closest('.chess-square');
            if (!cellBtn) return;
            const fromIdx = parseInt(cellBtn.dataset.idx, 10);
            const piece = state.board[fromIdx];
            if (!piece || piece[0] !== mateSide) return;

            const activePointerId = e.pointerId;
            const legalMoves = getMateLegalMovesFrom(fromIdx);
            const startX = e.clientX;
            const startY = e.clientY;
            let isDragging = false;
            let ghostEl = null;
            let hoveredCell = null;
            let rafId = 0;
            let latestX = startX;
            let latestY = startY;
            let boardOriginX = 0;
            let boardOriginY = 0;
            let cellW = 0;
            let cellH = 0;

            const legalByTo = new Map();
            for (let i = 0; i < legalMoves.length; i++) {
                legalByTo.set(legalMoves[i].to, legalMoves[i]);
            }

            function measureSquareMetrics() {
                const firstSq = boardDom.squares[0];
                const lastSq = boardDom.squares[boardDom.squares.length - 1];
                if (!firstSq || !lastSq) return;
                const r0 = firstSq.getBoundingClientRect();
                const r1 = lastSq.getBoundingClientRect();
                boardOriginX = r0.left;
                boardOriginY = r0.top;
                cellW = boardDom.cols > 1 ? (r1.right - r0.left) / boardDom.cols : r0.width;
                cellH = boardDom.rows > 1 ? (r1.bottom - r0.top) / boardDom.rows : r0.height;
            }

            function hitSquareIndex(clientX, clientY) {
                if (cellW <= 0 || cellH <= 0) return -1;
                const c = Math.floor((clientX - boardOriginX) / cellW);
                const r = Math.floor((clientY - boardOriginY) / cellH);
                if (r < 0 || r >= boardDom.rows || c < 0 || c >= boardDom.cols) return -1;
                return r * boardDom.cols + c;
            }

            function markLegalTargets(active) {
                const squares = boardDom.squares;
                for (let i = 0; i < squares.length; i++) {
                    const sq = squares[i];
                    // Always clear stale tap-selection and previous legal highlights first
                    sq.classList.remove('is-mate-selected', 'is-drag-source', 'is-legal-target', 'is-legal-capture', 'is-drag-over');
                    if (active) {
                        if (i === fromIdx) sq.classList.add('is-drag-source');
                        const lm = legalByTo.get(i);
                        if (lm) sq.classList.add(lm.captured ? 'is-legal-capture' : 'is-legal-target');
                    }
                }
            }

            function updateDragFrame() {
                rafId = 0;
                if (ghostEl) {
                    ghostEl.style.transform = 'translate3d(' + latestX + 'px,' + latestY + 'px,0) translate(-50%,-50%)';
                }
                const targetIdx = hitSquareIndex(latestX, latestY);
                const nextHovered = (targetIdx >= 0 && legalByTo.has(targetIdx)) ? boardDom.squares[targetIdx] : null;
                if (hoveredCell && hoveredCell !== nextHovered) {
                    hoveredCell.classList.remove('is-drag-over');
                }
                hoveredCell = nextHovered;
                if (hoveredCell) hoveredCell.classList.add('is-drag-over');
            }

            function cleanup() {
                document.removeEventListener('pointermove', onPointerMove);
                document.removeEventListener('pointerup', onPointerUp);
                document.removeEventListener('pointercancel', onPointerCancel);
                if (rafId) {
                    cancelAnimationFrame(rafId);
                    rafId = 0;
                }
                if (ghostEl && ghostEl.parentNode) ghostEl.parentNode.removeChild(ghostEl);
                ghostEl = null;
                if (hoveredCell) hoveredCell.classList.remove('is-drag-over');
                hoveredCell = null;
                markLegalTargets(false);
                activeDragCleanup = null;
            }

            function onPointerMove(ev) {
                if (ev.pointerId !== activePointerId) return;
                latestX = ev.clientX;
                latestY = ev.clientY;
                const dx = latestX - startX;
                const dy = latestY - startY;
                if (!isDragging) {
                    if (dx * dx + dy * dy < 25) return;
                    isDragging = true;
                    selectedMateSquare = null;
                    measureSquareMetrics();
                    markLegalTargets(true);

                    const meta = PIECE_META[piece];
                    ghostEl = document.createElement('span');
                    ghostEl.className = 'chess-drag-ghost chess-piece ' + (meta.color === 'w' ? 'is-white' : 'is-black');
                    ghostEl.textContent = meta.symbol;
                    ghostEl.style.transform = 'translate3d(' + latestX + 'px,' + latestY + 'px,0) translate(-50%,-50%)';
                    document.body.appendChild(ghostEl);
                }

                if (!rafId) {
                    rafId = requestAnimationFrame(updateDragFrame);
                }
            }

            function finishPointer(ev, cancelled) {
                if (ev.pointerId !== activePointerId) return;
                const wasDragging = isDragging;
                let dropIdx = -1;
                if (wasDragging && !cancelled) {
                    dropIdx = hitSquareIndex(ev.clientX, ev.clientY);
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
            if (mateMode || isGeneratingMate || isSolving || isLoadingImage) return;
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
            for (let i = 0; i < turnRadios.length; i++) {
                if (turnRadios[i].value === color) {
                    turnRadios[i].checked = true;
                    break;
                }
            }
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

        turnRadios.forEach(function (radio) {
            radio.addEventListener('change', function () {
                if (replaySnapshot) {
                    exitReplayMode();
                    resetSolutionUI();
                    setStatus('', '');
                }
            });
        });

        async function loadChessImage(file) {
            if (mateMode || isGeneratingMate || isSolving || isLoadingImage) return;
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
            if (mateMode || isGeneratingMate || isSolving || isLoadingImage) return;
            if (e.detail) loadChessImage(e.detail);
        });

        panel.addEventListener('chess:hidden', function () {
            cancelActiveDrag();
            if (isGeneratingMate) {
                taskGeneration++;
                workerClient.cancelActive();
                isGeneratingMate = false;
                syncControlStates();
                setStatus('', '');
            }
        });

        if (fullBtn) {
            fullBtn.addEventListener('click', function () {
                if (mateMode || isGeneratingMate || isSolving || isLoadingImage) return;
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

            const genAtStart = ++taskGeneration;
            const snapState = cloneState(state);
            const solveOpts = {
                exactMode: true,
                findAllFirstMoves: true,
                bottomColor: state.fixedBottomColor || side
            };

            workerClient.runTask(
                { type: 'solve', state: snapState, side: side, maxMoves: maxMoves, opts: solveOpts },
                function () { return solveForcedMate(snapState, side, maxMoves, solveOpts); }
            ).then(function (res) {
                if (genAtStart !== taskGeneration) return;
                isSolving = false;
                syncControlStates();

                if (!res || !res.ok) {
                    resetSolutionUI();
                    setStatus((res && res.error) || 'Không thể giải thế cờ.', 'error');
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
            }).catch(function (err) {
                if (genAtStart !== taskGeneration) return;
                isSolving = false;
                syncControlStates();
                setStatus((err && err.message) || 'Lỗi khi tìm nước chiếu bí.', 'error');
            });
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

                const genAtStart = ++taskGeneration;

                function applyGeneratedPuzzle(puzzle) {
                    if (genAtStart !== taskGeneration) return;
                    isGeneratingMate = false;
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
                    invalidateMateLegalCache();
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

                workerClient.runTask(
                    { type: 'generateMate', opts: {} },
                    function () {
                        const gen = createMatePuzzleGenerator();
                        while (true) {
                            const out = gen.step();
                            if (out.done) return out.puzzle;
                        }
                    }
                ).then(applyGeneratedPuzzle).catch(function () {
                    if (genAtStart !== taskGeneration) return;
                    isGeneratingMate = false;
                    syncControlStates();
                    setStatus('Chưa tạo được thế cờ phù hợp, vui lòng bấm Mate lại.', 'error');
                });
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
