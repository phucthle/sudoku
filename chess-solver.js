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
    function createState(rows, cols, pieces, blocked, bottomColor) {
        const total = rows * cols;
        const board = new Array(total).fill(null);
        const blockedArr = new Uint8Array(total);
        if (Array.isArray(blocked)) {
            for (let i = 0; i < total; i++) blockedArr[i] = blocked[i] ? 1 : 0;
        }
        if (Array.isArray(pieces)) {
            for (let i = 0; i < total; i++) {
                if (pieces[i] && !blockedArr[i]) board[i] = pieces[i];
            }
        }
        return { rows: rows, cols: cols, board: board, blocked: blockedArr, bottomColor: bottomColor || 'w' };
    }

    function cloneState(state) {
        return {
            rows: state.rows,
            cols: state.cols,
            board: state.board.slice(),
            blocked: state.blocked.slice(),
            bottomColor: state.bottomColor || 'w'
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

    function createSample6x5() {
        const rows = 6, cols = 5;
        const pieces = new Array(rows * cols).fill(null);
        // Sample 6x5 position matching the user's screenshot.
        pieces[0 * cols + 1] = 'wK';
        pieces[1 * cols + 0] = 'wP';
        pieces[1 * cols + 4] = 'bR';
        pieces[2 * cols + 1] = 'wP';
        pieces[2 * cols + 4] = 'wB';
        pieces[3 * cols + 1] = 'bP';
        pieces[4 * cols + 3] = 'bN';
        pieces[5 * cols + 1] = 'wQ';
        pieces[5 * cols + 2] = 'bB';
        return createState(rows, cols, pieces, []);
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
        createSample6x5: createSample6x5
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = ChessEngine;
    }
    if (typeof window !== 'undefined') {
        window.ChessEngine = ChessEngine;
    }

    /* ---------- Browser UI Mounting ---------- */
    if (typeof document === 'undefined') return;

    function mountChessUI() {
        const panel = document.getElementById('panel-chess');
        if (!panel || panel.dataset.chessMounted === '1') return;
        panel.dataset.chessMounted = '1';

        const rowsInput = document.getElementById('chess-rows');
        const colsInput = document.getElementById('chess-cols');
        const resizeBtn = document.getElementById('chess-resize-btn');
        const sampleBtn = document.getElementById('chess-sample-btn');
        const clearBtn = document.getElementById('chess-clear-btn');
        const undoBtn = document.getElementById('chess-undo-btn');
        const redoBtn = document.getElementById('chess-redo-btn');
        const maxMovesInput = document.getElementById('chess-max-moves');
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

        function statesEqual(a, b) {
            if (!a || !b || a.rows !== b.rows || a.cols !== b.cols) return false;
            for (let i = 0; i < a.board.length; i++) {
                if (a.board[i] !== b.board[i] || a.blocked[i] !== b.blocked[i]) return false;
            }
            return true;
        }

        function updateHistoryButtons() {
            if (undoBtn) undoBtn.disabled = undoStack.length === 0;
            if (redoBtn) redoBtn.disabled = redoStack.length === 0;
        }

        function pushHistory(beforeState) {
            undoStack.push(beforeState);
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            redoStack = [];
            updateHistoryButtons();
        }

        function applySnapshotToBoard(snap) {
            state = cloneState(snap);
            rowsInput.value = String(state.rows);
            colsInput.value = String(state.cols);
            resetSolutionUI();
            renderBoard();
            updateHistoryButtons();
        }

        function performUndo() {
            if (undoStack.length === 0) return;
            if (replaySnapshot) exitReplayMode();
            redoStack.push(cloneState(state));
            const prev = undoStack.pop();
            applySnapshotToBoard(prev);
            setStatus('Đã hoàn tác.', 'info');
        }

        function performRedo() {
            if (redoStack.length === 0) return;
            if (replaySnapshot) exitReplayMode();
            undoStack.push(cloneState(state));
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            const next = redoStack.pop();
            applySnapshotToBoard(next);
            setStatus('Đã làm lại.', 'info');
        }

        const PALETTE_ITEMS = [
            { id: 'wK', label: '♔', title: 'Vua trắng', cls: 'white-piece' },
            { id: 'wQ', label: '♕', title: 'Hậu trắng', cls: 'white-piece' },
            { id: 'wR', label: '♖', title: 'Xe trắng', cls: 'white-piece' },
            { id: 'wB', label: '♗', title: 'Tượng trắng', cls: 'white-piece' },
            { id: 'wN', label: '♘', title: 'Mã trắng', cls: 'white-piece' },
            { id: 'wP', label: '♙', title: 'Tốt trắng', cls: 'white-piece' },
            { id: 'bK', label: '♚', title: 'Vua đen', cls: 'black-piece' },
            { id: 'bQ', label: '♛', title: 'Hậu đen', cls: 'black-piece' },
            { id: 'bR', label: '♜', title: 'Xe đen', cls: 'black-piece' },
            { id: 'bB', label: '♝', title: 'Tượng đen', cls: 'black-piece' },
            { id: 'bN', label: '♞', title: 'Mã đen', cls: 'black-piece' },
            { id: 'bP', label: '♟', title: 'Tốt đen', cls: 'black-piece' },
            { id: 'BLOCK', label: '✕ Cấm ô', title: 'Bật/tắt ô bị cấm đi', cls: 'tool-block' },
            { id: 'ERASE', label: '⌫ Xóa ô', title: 'Xóa quân hoặc mở ô', cls: 'tool-erase' }
        ];

        function renderPalette() {
            if (!paletteEl.querySelector('.chess-tool-btn[data-tool]')) {
                const frag = document.createDocumentFragment();
                PALETTE_ITEMS.forEach(function (item) {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'chess-tool-btn ' + item.cls + (item.id === activeTool ? ' is-active' : '');
                    btn.dataset.tool = item.id;
                    btn.title = item.title;
                    btn.textContent = item.label;
                    frag.appendChild(btn);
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

        function syncSolveButton() {
            const inReplay = !!replaySnapshot;
            solveBtn.textContent = inReplay ? 'Quay lại chỉnh sửa' : 'Tìm nước chiếu bí';
            solveBtn.classList.toggle('is-replay', inReplay);
        }

        function exitReplayMode() {
            if (!replaySnapshot) return;
            state = cloneState(replaySnapshot);
            replaySnapshot = null;
            lastMoveHighlight = null;
            replayBar.hidden = true;
            syncSolveButton();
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
            syncSolveButton();
        }

        function renderBoard() {
            const rows = state.rows, cols = state.cols;
            const frag = document.createDocumentFragment();
            const wrap = document.createElement('div');
            wrap.className = 'chess-grid-wrap';

            const grid = document.createElement('div');
            grid.className = 'chess-grid';
            grid.style.gridTemplateColumns = '22px repeat(' + cols + ', minmax(38px, 56px))';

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
            const btn = e.target.closest('.chess-tool-btn[data-tool]');
            if (!btn) return;
            activeTool = btn.dataset.tool;
            renderPalette();
        });

        boardHost.addEventListener('click', function (e) {
            const cellBtn = e.target.closest('.chess-square');
            if (!cellBtn) return;
            if (replaySnapshot) {
                exitReplayMode();
            }
            resetSolutionUI();
            setStatus('', '');

            const idx = parseInt(cellBtn.dataset.idx, 10);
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

        sampleBtn.addEventListener('click', function () {
            if (replaySnapshot) exitReplayMode();
            const nextState = createSample6x5();
            if (!statesEqual(state, nextState)) {
                pushHistory(cloneState(state));
            }
            state = nextState;
            rowsInput.value = '6';
            colsInput.value = '5';
            setSideToMove('b');
            resetSolutionUI();
            setStatus('Đã nạp thế cờ mẫu 6×5 (Đen đi trước).', 'info');
            renderBoard();
        });

        clearBtn.addEventListener('click', function () {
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
        maxMovesInput.addEventListener('input', function () {
            maxMovesInput.setAttribute('aria-invalid', 'false');
        });

        document.addEventListener('keydown', function (e) {
            if (panel.hidden) return;
            const activeTag = document.activeElement ? document.activeElement.tagName : '';
            if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const key = (e.key || '').toLowerCase();
            if (key === 'z' && !e.shiftKey) {
                if (undoStack.length > 0) {
                    e.preventDefault();
                    performUndo();
                }
            } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
                if (redoStack.length > 0) {
                    e.preventDefault();
                    performRedo();
                }
            }
        });

        solveBtn.addEventListener('click', function () {
            if (replaySnapshot) {
                exitReplayMode();
                setStatus('Đã quay lại chế độ chỉnh sửa bàn cờ.', 'info');
                return;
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

            solveBtn.disabled = true;
            setStatus('Đang vét cạn cây nước đi...', 'info');

            setTimeout(function () {
                const res = solveForcedMate(state, side, maxMoves, {
                    exactMode: true,
                    findAllFirstMoves: true
                });
                solveBtn.disabled = false;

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
                    syncSolveButton();
                    setStatus('Không có nước chiếu bí thỏa điều kiện.', 'error');
                    return;
                }

                replaySnapshot = cloneState(state);
                replayBar.hidden = false;
                syncSolveButton();
                setStatus('Tìm thấy ' + res.solutions.length + ' nước đầu chiếu bí được.', 'info');
                selectSolution(0);
            }, 15);
        });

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
