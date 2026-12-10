(function (root) {
    'use strict';

    /* =========================================================================
       1. PURE KILLER SUDOKU VALIDATOR & SOLVER
       ========================================================================= */

    const FULL_MASK = 0x3FE; // bits 1..9

    // Precompute popcount, minSum, maxSum (for 9-bit mask 0..511), and COMBOS[size][sum]
    const POP9 = new Uint8Array(512);
    const MIN_SUM = new Uint8Array(512 * 10);
    const MAX_SUM = new Uint8Array(512 * 10);
    const COMBOS = Array.from({ length: 10 }, function () {
        return Array.from({ length: 46 }, function () { return []; });
    });

    (function initTables() {
        for (let m = 0; m < 512; m++) {
            const digits = [];
            let sum = 0;
            for (let d = 1; d <= 9; d++) {
                if (m & (1 << (d - 1))) {
                    digits.push(d);
                    sum += d;
                }
            }
            const cnt = digits.length;
            POP9[m] = cnt;
            if (cnt >= 1 && sum <= 45) {
                COMBOS[cnt][sum].push(m << 1); // store using bits 1..9
            }
            for (let k = 1; k <= 9; k++) {
                if (k > cnt) {
                    MIN_SUM[m * 10 + k] = 255;
                    MAX_SUM[m * 10 + k] = 0;
                } else {
                    let lo = 0, hi = 0;
                    for (let i = 0; i < k; i++) {
                        lo += digits[i];
                        hi += digits[cnt - 1 - i];
                    }
                    MIN_SUM[m * 10 + k] = lo;
                    MAX_SUM[m * 10 + k] = hi;
                }
            }
        }
    })();

    function popcount10(mask) {
        return POP9[(mask >> 1) & 511];
    }

    function minPossibleSum(mask10, count) {
        if (count <= 0) return 0;
        return MIN_SUM[((mask10 >> 1) & 511) * 10 + count];
    }

    function maxPossibleSum(mask10, count) {
        if (count <= 0) return 0;
        return MAX_SUM[((mask10 >> 1) & 511) * 10 + count];
    }

    const ROW_OF = new Uint8Array(81);
    const COL_OF = new Uint8Array(81);
    const BOX_OF = new Uint8Array(81);
    const PEERS = new Array(81);
    const UNITS = new Array(27);

    (function initGeometry() {
        for (let i = 0; i < 81; i++) {
            const r = Math.floor(i / 9);
            const c = i % 9;
            ROW_OF[i] = r;
            COL_OF[i] = c;
            BOX_OF[i] = Math.floor(r / 3) * 3 + Math.floor(c / 3);
        }
        for (let i = 0; i < 81; i++) {
            const r = ROW_OF[i], c = COL_OF[i];
            const br = Math.floor(r / 3) * 3, bc = Math.floor(c / 3) * 3;
            const set = new Set();
            for (let t = 0; t < 9; t++) {
                set.add(r * 9 + t);
                set.add(t * 9 + c);
                set.add((br + Math.floor(t / 3)) * 9 + (bc + (t % 3)));
            }
            set.delete(i);
            PEERS[i] = Uint8Array.from(set);
        }
        for (let u = 0; u < 9; u++) {
            const rowU = new Uint8Array(9);
            const colU = new Uint8Array(9);
            const boxU = new Uint8Array(9);
            const br = Math.floor(u / 3) * 3, bc = (u % 3) * 3;
            for (let t = 0; t < 9; t++) {
                rowU[t] = u * 9 + t;
                colU[t] = t * 9 + u;
                boxU[t] = (br + Math.floor(t / 3)) * 9 + (bc + (t % 3));
            }
            UNITS[u] = rowU;
            UNITS[9 + u] = colU;
            UNITS[18 + u] = boxU;
        }
    })();

    function boxOf(idx) {
        return BOX_OF[idx];
    }

    function rowOf(idx) {
        return ROW_OF[idx];
    }

    function colOf(idx) {
        return COL_OF[idx];
    }

    /**
     * Validate cage definitions and current grid values for Killer Sudoku rules.
     * Returns { ok, badCells: Set<number>, badCages: Set<number>, message: string }.
     */
    function findKillerConflicts(grid, cages) {
        const badCells = new Set();
        const badCages = new Set();

        // Standard Sudoku row/col/box duplicate checks
        for (let i = 0; i < 81; i++) {
            if (!grid[i]) continue;
            const r = rowOf(i), c = colOf(i), b = boxOf(i);
            for (let j = i + 1; j < 81; j++) {
                if (grid[j] !== grid[i]) continue;
                if (rowOf(j) === r || colOf(j) === c || boxOf(j) === b) {
                    badCells.add(i);
                    badCells.add(j);
                }
            }
        }
        if (badCells.size > 0) {
            return { ok: false, badCells: badCells, badCages: badCages, message: 'Đề bài bị trùng số trên hàng, cột hoặc ô 3×3.' };
        }

        // Cage integrity checks
        const seen = new Uint8Array(81);
        let coveredCount = 0;
        let totalCageSum = 0;
        for (let k = 0; k < cages.length; k++) {
            const cage = cages[k];
            if (!cage.cells || cage.cells.length === 0) continue;
            if (cage.cells.length > 9) {
                badCages.add(k);
                return { ok: false, badCells: badCells, badCages: badCages, message: 'Một lồng có quá 9 ô (không hợp lệ).' };
            }
            for (let t = 0; t < cage.cells.length; t++) {
                const idx = cage.cells[t];
                if (seen[idx]) {
                    badCells.add(idx);
                    badCages.add(k);
                    return { ok: false, badCells: badCells, badCages: badCages, message: 'Có ô thuộc nhiều hơn một lồng.' };
                }
                seen[idx] = 1;
                coveredCount++;
            }
            if (!Number.isInteger(cage.sum) || cage.sum < 1 || cage.sum > 45) {
                badCages.add(k);
                cage.cells.forEach(function (idx) { badCells.add(idx); });
                return { ok: false, badCells: badCells, badCages: badCages, message: 'Có lồng chưa có tổng hợp lệ (1–45).' };
            }
            totalCageSum += cage.sum;
            if (COMBOS[cage.cells.length][cage.sum].length === 0) {
                badCages.add(k);
                cage.cells.forEach(function (idx) { badCells.add(idx); });
                return { ok: false, badCells: badCells, badCages: badCages, message: 'Tổng lồng ' + cage.sum + ' không thể tạo từ ' + cage.cells.length + ' số khác nhau.' };
            }

            // Duplicate digits & partial sum bounds inside cage
            let usedMask = 0;
            let curSum = 0;
            let rem = 0;
            const valueMap = new Map();
            for (let t = 0; t < cage.cells.length; t++) {
                const idx = cage.cells[t];
                const v = grid[idx];
                if (!v) {
                    rem++;
                    continue;
                }
                if (valueMap.has(v)) {
                    badCells.add(idx);
                    badCells.add(valueMap.get(v));
                    badCages.add(k);
                } else {
                    valueMap.set(v, idx);
                }
                usedMask |= (1 << v);
                curSum += v;
            }

            if (badCages.has(k)) {
                return { ok: false, badCells: badCells, badCages: badCages, message: 'Các ô trong cùng lồng bị trùng số.' };
            }

            if (rem === 0 && curSum !== cage.sum) {
                badCages.add(k);
                cage.cells.forEach(function (idx) { badCells.add(idx); });
                return { ok: false, badCells: badCells, badCages: badCages, message: 'Tổng số trong lồng (' + curSum + ') khác tổng yêu cầu (' + cage.sum + ').' };
            }

            if (rem > 0) {
                const avail = FULL_MASK & ~usedMask;
                const minS = minPossibleSum(avail, rem);
                const maxS = maxPossibleSum(avail, rem);
                if (curSum + minS > cage.sum || curSum + maxS < cage.sum) {
                    badCages.add(k);
                    cage.cells.forEach(function (idx) { if (grid[idx]) badCells.add(idx); });
                    return { ok: false, badCells: badCells, badCages: badCages, message: 'Giá trị hiện tại trong lồng tổng ' + cage.sum + ' không thể hoàn thành hợp lệ.' };
                }
            }
        }

        if (coveredCount === 81 && totalCageSum !== 405) {
            return { ok: false, badCells: badCells, badCages: badCages, message: 'Tổng tất cả các lồng (' + totalCageSum + ') phải bằng 405.' };
        }

        return { ok: true, badCells: badCells, badCages: badCages, message: '' };
    }

    /**
     * Check whether a set of cells is guaranteed to contain distinct digits
     * (all in the same row, same col, same box, or same original cage).
     */
    function areDistinctCells(cells, cellToCage) {
        if (cells.length <= 1) return true;
        const r0 = rowOf(cells[0]), c0 = colOf(cells[0]), b0 = boxOf(cells[0]), g0 = cellToCage[cells[0]];
        let sameR = true, sameC = true, sameB = true, sameG = g0 >= 0;
        for (let i = 1; i < cells.length; i++) {
            const idx = cells[i];
            if (rowOf(idx) !== r0) sameR = false;
            if (colOf(idx) !== c0) sameC = false;
            if (boxOf(idx) !== b0) sameB = false;
            if (cellToCage[idx] !== g0) sameG = false;
        }
        return sameR || sameC || sameB || sameG;
    }

    /**
     * Derive virtual "innie / outie" cages using the Rule of 45 across rows, columns, and boxes
     * when all 81 cells are covered by valid cages.
     * Also detects provable Rule-of-45 contradictions early.
     */
    function buildDerivedCages(cages, cellToCage) {
        for (let i = 0; i < 81; i++) {
            if (cellToCage[i] < 0) return { derived: [], contradiction: false };
        }

        const derived = [];
        const sigSet = new Set();
        let contradiction = false;
        cages.forEach(function (cage) {
            const sorted = cage.cells.slice().sort(function (a, b) { return a - b; });
            sigSet.add(sorted.join(',') + '=' + cage.sum);
        });

        function tryAddVirtual(cells, sum) {
            if (contradiction) return;
            const len = cells.length;
            if (len === 0) {
                if (sum !== 0) contradiction = true;
                return;
            }
            if (sum < len || sum > len * 9) {
                contradiction = true;
                return;
            }
            const distinct = areDistinctCells(cells, cellToCage);
            if (distinct) {
                if (len > 9 || sum < 1 || sum > 45 || COMBOS[len][sum].length === 0) {
                    contradiction = true;
                    return;
                }
            }
            if (len > 4 || !distinct) return;
            const sorted = cells.slice().sort(function (a, b) { return a - b; });
            const sig = sorted.join(',') + '=' + sum;
            if (sigSet.has(sig)) return;
            sigSet.add(sig);
            derived.push({ sum: sum, cells: sorted });
        }

        // Build unit collections: single rows, cols, boxes + consecutive 2/3-row/col strips
        const regions = [];
        for (let i = 0; i < 9; i++) {
            const rowCells = [], colCells = [], boxCells = [];
            const br = Math.floor(i / 3) * 3, bc = (i % 3) * 3;
            for (let j = 0; j < 9; j++) {
                rowCells.push(i * 9 + j);
                colCells.push(j * 9 + i);
                boxCells.push((br + Math.floor(j / 3)) * 9 + (bc + (j % 3)));
            }
            regions.push({ cells: rowCells, target: 45 });
            regions.push({ cells: colCells, target: 45 });
            regions.push({ cells: boxCells, target: 45 });
        }
        for (let start = 0; start <= 7; start++) {
            for (let span = 2; span <= 3 && start + span <= 9; span++) {
                const rCells = [], cCells = [];
                for (let k = 0; k < span; k++) {
                    for (let j = 0; j < 9; j++) {
                        rCells.push((start + k) * 9 + j);
                        cCells.push(j * 9 + (start + k));
                    }
                }
                regions.push({ cells: rCells, target: 45 * span });
                regions.push({ cells: cCells, target: 45 * span });
            }
        }

        const inReg = new Uint8Array(81);
        for (let rIdx = 0; rIdx < regions.length && !contradiction; rIdx++) {
            const reg = regions[rIdx];
            inReg.fill(0);
            for (let t = 0; t < reg.cells.length; t++) inReg[reg.cells[t]] = 1;

            const touchedCages = new Set();
            for (let t = 0; t < reg.cells.length; t++) touchedCages.add(cellToCage[reg.cells[t]]);

            // Innies: cages wholly inside reg
            let insideSum = 0;
            const innieCells = [];
            touchedCages.forEach(function (cid) {
                const cage = cages[cid];
                const allIn = cage.cells.every(function (idx) { return inReg[idx] === 1; });
                if (allIn) {
                    insideSum += cage.sum;
                } else {
                    cage.cells.forEach(function (idx) {
                        if (inReg[idx]) innieCells.push(idx);
                    });
                }
            });
            tryAddVirtual(innieCells, reg.target - insideSum);

            // Outies: cages intersecting reg with leftover outside reg
            let totalTouchedSum = 0;
            const outieCells = [];
            touchedCages.forEach(function (cid) {
                const cage = cages[cid];
                totalTouchedSum += cage.sum;
                cage.cells.forEach(function (idx) {
                    if (!inReg[idx]) outieCells.push(idx);
                });
            });
            tryAddVirtual(outieCells, totalTouchedSum - reg.target);
        }

        return { derived: derived, contradiction: contradiction };
    }

    /**
     * Solve Killer Sudoku puzzle.
     * Mutates a copy or returns { solved: boolean, grid: number[], nodes: number, aborted: boolean }.
     */
    function solveKiller(inputGrid, rawCages, options) {
        const opts = options || {};
        const maxNodes = opts.maxNodes || 1500000;
        const grid = new Uint8Array(81);
        for (let i = 0; i < 81; i++) grid[i] = inputGrid[i] || 0;

        const cages = (rawCages || []).filter(function (c) {
            return c && Array.isArray(c.cells) && c.cells.length > 0;
        }).map(function (c) {
            return { sum: c.sum, cells: c.cells.slice() };
        });

        const conflictCheck = findKillerConflicts(grid, cages);
        if (!conflictCheck.ok) {
            return { solved: false, grid: Array.from(inputGrid), nodes: 0, aborted: false, error: conflictCheck.message };
        }

        const primaryCageOf = new Int16Array(81).fill(-1);
        for (let k = 0; k < cages.length; k++) {
            for (let t = 0; t < cages[k].cells.length; t++) {
                primaryCageOf[cages[k].cells[t]] = k;
            }
        }

        const derivedRes = buildDerivedCages(cages, primaryCageOf);
        if (derivedRes.contradiction) {
            return { solved: false, grid: Array.from(inputGrid), nodes: 0, aborted: false, error: 'Tổng các lồng mâu thuẫn quy tắc 45 (vô nghiệm).' };
        }

        const allCages = cages.concat(derivedRes.derived);
        const cellCages = Array.from({ length: 81 }, function () { return []; });
        for (let k = 0; k < allCages.length; k++) {
            for (let t = 0; t < allCages[k].cells.length; t++) {
                cellCages[allCages[k].cells[t]].push(k);
            }
        }

        const cageCount = allCages.length;
        const rows = new Uint16Array(9);
        const cols = new Uint16Array(9);
        const boxes = new Uint16Array(9);
        const cageUsed = new Uint16Array(cageCount);
        const cageCurSum = new Uint8Array(cageCount);
        const cageRem = new Uint8Array(cageCount);
        const cageDirty = new Uint8Array(cageCount);
        cageDirty.fill(1);
        const cand = new Uint16Array(81);

        for (let k = 0; k < cageCount; k++) {
            cageRem[k] = allCages[k].cells.length;
        }

        for (let i = 0; i < 81; i++) {
            const v = grid[i];
            if (v) {
                const bit = 1 << v;
                rows[ROW_OF[i]] |= bit;
                cols[COL_OF[i]] |= bit;
                boxes[BOX_OF[i]] |= bit;
                cand[i] = bit;
                const list = cellCages[i];
                for (let j = 0; j < list.length; j++) {
                    const k = list[j];
                    if (cageUsed[k] & bit) {
                        return { solved: false, grid: Array.from(inputGrid), nodes: 0, aborted: false };
                    }
                    cageUsed[k] |= bit;
                    cageCurSum[k] += v;
                    cageRem[k]--;
                }
            } else {
                cand[i] = FULL_MASK;
            }
        }

        // Validate initial virtual cages & initialize candidate masks against givens
        for (let k = 0; k < cageCount; k++) {
            if (cageRem[k] === 0 && cageCurSum[k] !== allCages[k].sum) {
                return { solved: false, grid: Array.from(inputGrid), nodes: 0, aborted: false };
            }
        }
        for (let i = 0; i < 81; i++) {
            if (grid[i]) continue;
            let used = rows[ROW_OF[i]] | cols[COL_OF[i]] | boxes[BOX_OF[i]];
            const cList = cellCages[i];
            for (let j = 0; j < cList.length; j++) used |= cageUsed[cList[j]];
            cand[i] = FULL_MASK & ~used;
            if (cand[i] === 0) {
                return { solved: false, grid: Array.from(inputGrid), nodes: 0, aborted: false };
            }
        }

        let nodes = 0;
        let aborted = false;

        function markCellCagesDirty(idx) {
            const cList = cellCages[idx];
            for (let j = 0; j < cList.length; j++) {
                cageDirty[cList[j]] = 1;
            }
        }

        function placeValue(idx, v) {
            const bit = 1 << v;
            const invBit = ~bit;
            grid[idx] = v;
            cand[idx] = bit;
            rows[ROW_OF[idx]] |= bit;
            cols[COL_OF[idx]] |= bit;
            boxes[BOX_OF[idx]] |= bit;

            const pList = PEERS[idx];
            for (let p = 0; p < pList.length; p++) {
                const q = pList[p];
                if (!grid[q] && (cand[q] & bit)) {
                    const next = cand[q] & invBit;
                    if (next === 0) return false;
                    cand[q] = next;
                    markCellCagesDirty(q);
                }
            }

            const cList = cellCages[idx];
            for (let j = 0; j < cList.length; j++) {
                const k = cList[j];
                if (cageUsed[k] & bit) return false;
                cageUsed[k] |= bit;
                cageCurSum[k] += v;
                cageRem[k]--;
                cageDirty[k] = 1;
                const rem = cageRem[k];
                const target = allCages[k].sum;
                if (rem === 0) {
                    if (cageCurSum[k] !== target) return false;
                } else {
                    const avail = FULL_MASK & ~cageUsed[k];
                    const needed = target - cageCurSum[k];
                    if (needed < minPossibleSum(avail, rem) || needed > maxPossibleSum(avail, rem)) {
                        return false;
                    }
                    const cells = allCages[k].cells;
                    for (let t = 0; t < cells.length; t++) {
                        const q = cells[t];
                        if (!grid[q] && (cand[q] & bit)) {
                            const next = cand[q] & invBit;
                            if (next === 0) return false;
                            cand[q] = next;
                            markCellCagesDirty(q);
                        }
                    }
                }
            }
            return true;
        }

        function propagate() {
            let changed = true;
            while (changed) {
                changed = false;

                // 1. Place naked singles
                for (let i = 0; i < 81; i++) {
                    if (grid[i]) continue;
                    const cMask = cand[i];
                    if (cMask === 0) return false;
                    if ((cMask & (cMask - 1)) === 0) {
                        const v = Math.clz32(cMask) ^ 31;
                        if (!placeValue(i, v)) return false;
                        changed = true;
                    }
                }

                // 2. Standard Sudoku hidden singles across rows, columns, and boxes
                for (let u = 0; u < 27; u++) {
                    const unit = UNITS[u];
                    const placed = u < 9 ? rows[u] : (u < 18 ? cols[u - 9] : boxes[u - 18]);
                    if (placed === FULL_MASK) continue;
                    let once = 0;
                    let twice = 0;
                    for (let t = 0; t < 9; t++) {
                        const idx = unit[t];
                        if (grid[idx]) continue;
                        const cm = cand[idx];
                        twice |= once & cm;
                        once |= cm;
                    }
                    if ((placed | once) !== FULL_MASK) return false;
                    let singles = once & ~twice & ~placed;
                    while (singles) {
                        const bit = singles & -singles;
                        singles ^= bit;
                        const v = Math.clz32(bit) ^ 31;
                        for (let t = 0; t < 9; t++) {
                            const idx = unit[t];
                            if (!grid[idx] && (cand[idx] & bit)) {
                                if (!placeValue(idx, v)) return false;
                                changed = true;
                                break;
                            }
                        }
                    }
                }

                // 3. Dirty cage combination filtering & cage hidden singles
                for (let k = 0; k < cageCount; k++) {
                    if (!cageDirty[k]) continue;
                    cageDirty[k] = 0;
                    const rem = cageRem[k];
                    if (rem === 0) continue;
                    const needed = allCages[k].sum - cageCurSum[k];
                    if (needed < 1 || needed > 45) return false;
                    const combos = COMBOS[rem][needed];
                    if (combos.length === 0) return false;

                    const cells = allCages[k].cells;
                    let unionCand = 0;
                    for (let t = 0; t < cells.length; t++) {
                        const idx = cells[t];
                        if (!grid[idx]) unionCand |= cand[idx];
                    }

                    const used = cageUsed[k];
                    let allowedUnion = 0;
                    let requiredMask = FULL_MASK;
                    let matchCount = 0;
                    for (let m = 0; m < combos.length; m++) {
                        const s = combos[m];
                        if ((s & used) !== 0) continue;
                        if ((s & unionCand) !== s) continue;
                        allowedUnion |= s;
                        requiredMask &= s;
                        matchCount++;
                    }
                    if (matchCount === 0) return false;

                    for (let t = 0; t < cells.length; t++) {
                        const idx = cells[t];
                        if (grid[idx]) continue;
                        const next = cand[idx] & allowedUnion;
                        if (next === 0) return false;
                        if (next !== cand[idx]) {
                            cand[idx] = next;
                            markCellCagesDirty(idx);
                            changed = true;
                        }
                    }

                    // Hidden single inside cage for digits guaranteed to appear in this cage
                    if (requiredMask) {
                        let req = requiredMask;
                        while (req) {
                            const bit = req & -req;
                            req ^= bit;
                            let foundCell = -1;
                            let countCells = 0;
                            for (let t = 0; t < cells.length; t++) {
                                const idx = cells[t];
                                if (!grid[idx] && (cand[idx] & bit)) {
                                    foundCell = idx;
                                    countCells++;
                                    if (countCells > 1) break;
                                }
                            }
                            if (countCells === 0) return false;
                            if (countCells === 1 && cand[foundCell] !== bit) {
                                cand[foundCell] = bit;
                                markCellCagesDirty(foundCell);
                                changed = true;
                            }
                        }
                    }
                }
            }
            return true;
        }

        // Reusable per-depth TypedArray snapshot pool (0 heap allocations per search node after warm-up)
        const snapPool = new Array(82);
        function getSnap(depth) {
            let s = snapPool[depth];
            if (!s) {
                s = {
                    grid: new Uint8Array(81),
                    cand: new Uint16Array(81),
                    rows: new Uint16Array(9),
                    cols: new Uint16Array(9),
                    boxes: new Uint16Array(9),
                    cageUsed: new Uint16Array(cageCount),
                    cageSum: new Uint8Array(cageCount),
                    cageRem: new Uint8Array(cageCount)
                };
                snapPool[depth] = s;
            }
            return s;
        }

        function search(depth) {
            if (nodes >= maxNodes) {
                aborted = true;
                return false;
            }
            nodes++;

            if (!propagate()) return false;

            // Choose unfilled cell with minimum candidates (tie-break by smallest remaining cage size)
            let best = -1;
            let bestCount = 10;
            let bestCageRem = 10;
            for (let i = 0; i < 81; i++) {
                if (grid[i]) continue;
                const n = popcount10(cand[i]);
                if (n === 0) return false;
                const cid = primaryCageOf[i];
                const cRem = cid >= 0 ? cageRem[cid] : 9;
                if (n < bestCount || (n === bestCount && cRem < bestCageRem)) {
                    best = i;
                    bestCount = n;
                    bestCageRem = cRem;
                    if (n === 2 && cRem <= 2) break;
                }
            }

            if (best === -1) return true;

            const mask = cand[best];
            const snap = getSnap(depth);
            snap.grid.set(grid);
            snap.cand.set(cand);
            snap.rows.set(rows);
            snap.cols.set(cols);
            snap.boxes.set(boxes);
            snap.cageUsed.set(cageUsed);
            snap.cageSum.set(cageCurSum);
            snap.cageRem.set(cageRem);

            let remMask = mask;
            let firstBranch = true;
            while (remMask) {
                const bit = remMask & -remMask;
                remMask ^= bit;
                const v = Math.clz32(bit) ^ 31;
                if (!firstBranch) {
                    grid.set(snap.grid);
                    cand.set(snap.cand);
                    rows.set(snap.rows);
                    cols.set(snap.cols);
                    boxes.set(snap.boxes);
                    cageUsed.set(snap.cageUsed);
                    cageCurSum.set(snap.cageSum);
                    cageRem.set(snap.cageRem);
                    cageDirty.fill(1);
                }
                firstBranch = false;
                if (placeValue(best, v) && search(depth + 1)) return true;
                if (aborted) return false;
            }
            return false;
        }

        const ok = search(0);
        return {
            solved: ok,
            grid: ok ? Array.from(grid) : Array.from(inputGrid),
            nodes: nodes,
            aborted: aborted
        };
    }

    /* =========================================================================
       2. IMAGE OCR + DASHED CAGE BORDER DETECTOR (KILLER SUDOKU)
       ========================================================================= */

    const TW = 16, TH = 24;
    const MAX_SIDE = 1800;
    let localOcrTemplates = null;

    function normalizeMask(mask, w, h) {
        if (root.__sudokuOcrShared && root.__sudokuOcrShared.normalizeMask) {
            return root.__sudokuOcrShared.normalizeMask(mask, w, h);
        }
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) {
            const rowOff = y * w;
            for (let x = 0; x < w; x++) {
                if (!mask[rowOff + x]) continue;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
            }
        }
        if (x1 < 0) return null;
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        let s = TH / bh;
        if (bw * s > TW) s = TW / bw;
        const ox = (TW - bw * s) / 2, oy = (TH - bh * s) / 2;
        const out = new Float32Array(TW * TH);
        for (let ty = 0; ty < TH; ty++) {
            const sy0 = y0 + (ty - oy) / s, sy1 = y0 + (ty + 1 - oy) / s;
            const yStart = Math.max(y0, Math.floor(sy0));
            const yEnd = Math.min(y1 + 1, Math.ceil(sy1));
            for (let tx = 0; tx < TW; tx++) {
                const sx0 = x0 + (tx - ox) / s, sx1 = x0 + (tx + 1 - ox) / s;
                const xStart = Math.max(x0, Math.floor(sx0));
                const xEnd = Math.min(x1 + 1, Math.ceil(sx1));
                let sum = 0;
                for (let y = yStart; y < yEnd; y++) {
                    const wy = Math.min(y + 1, sy1) - Math.max(y, sy0);
                    const rowOff = y * w;
                    for (let x = xStart; x < xEnd; x++) {
                        if (mask[rowOff + x]) {
                            const wx = Math.min(x + 1, sx1) - Math.max(x, sx0);
                            sum += wx * wy;
                        }
                    }
                }
                out[ty * TW + tx] = sum / ((sx1 - sx0) * (sy1 - sy0));
            }
        }
        return out;
    }

    function isDupOcrFeat(list, digit, feat) {
        const len = feat.length;
        for (let i = 0; i < list.length; i++) {
            if (list[i].digit !== digit) continue;
            const other = list[i].feat;
            let dist = 0;
            for (let k = 0; k < len; k++) {
                const diff = feat[k] - other[k];
                dist += diff * diff;
                if (dist >= 1e-4) break;
            }
            if (dist < 1e-4) return true;
        }
        return false;
    }

    function getLocalOcrTemplates() {
        if (localOcrTemplates) return localOcrTemplates;
        const fonts = ['Arial', 'Helvetica', 'Segoe UI', 'Roboto', 'Verdana', 'Tahoma', 'Lato', 'DejaVu Sans', 'sans-serif', 'system-ui', 'Georgia', 'Times New Roman', 'serif'];
        const weights = ['300', '400', '600', '700'];
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 160;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const mask = new Uint8Array(160 * 160);
        const all = [];
        const nonZero = [];
        for (let fi = 0; fi < fonts.length; fi++) {
            const font = fonts[fi];
            const isGeneric = font === 'sans-serif' || font === 'serif' || font === 'system-ui';
            for (let wi = 0; wi < weights.length; wi++) {
                const weight = weights[wi];
                const fontSpec = isGeneric
                    ? (weight + ' 100px ' + font)
                    : (weight + ' 100px "' + font + '", sans-serif');
                for (let d = 0; d <= 9; d++) {
                    ctx.fillStyle = '#fff';
                    ctx.fillRect(0, 0, 160, 160);
                    ctx.fillStyle = '#000';
                    ctx.font = fontSpec;
                    ctx.textBaseline = 'alphabetic';
                    ctx.fillText(String(d), 30, 125);
                    const px = ctx.getImageData(0, 0, 160, 160).data;
                    for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4] < 128 ? 1 : 0;
                    const feat = normalizeMask(mask, 160, 160);
                    if (feat && !isDupOcrFeat(all, d, feat)) {
                        const entry = { digit: d, feat: feat };
                        all.push(entry);
                        if (d !== 0) nonZero.push(entry);
                    }
                }
            }
        }
        localOcrTemplates = { all: all, nonZero: nonZero };
        return localOcrTemplates;
    }

    function ensureOcrTemplates() {
        if (root.__sudokuOcrShared && root.__sudokuOcrShared.getOcrTemplates) {
            return root.__sudokuOcrShared.getOcrTemplates();
        }
        return getLocalOcrTemplates();
    }

    function classifyDigit(feat, allowZero) {
        if (root.__sudokuOcrShared && root.__sudokuOcrShared.classifyWithScore) {
            return root.__sudokuOcrShared.classifyWithScore(feat, allowZero).digit;
        }
        const cache = getLocalOcrTemplates();
        const list = allowZero ? cache.all : cache.nonZero;
        let best = -1, bestDist = Infinity;
        const len = feat.length;
        for (let t = 0; t < list.length; t++) {
            const tmpl = list[t];
            const tf = tmpl.feat;
            let dist = 0;
            for (let i = 0; i < len; i++) {
                const diff = feat[i] - tf[i];
                dist += diff * diff;
                if (dist >= bestDist) break;
            }
            if (dist < bestDist) {
                bestDist = dist;
                best = tmpl.digit;
            }
        }
        return best;
    }

    function findGridCenters(profile, limit) {
        const max = Math.max.apply(null, profile);
        if (max < limit * 0.45) return null;
        const clusters = [];
        let start = -1;
        for (let i = 0; i < profile.length; i++) {
            if (profile[i] >= max * 0.72) {
                if (start < 0) start = i;
            } else if (start >= 0) {
                clusters.push((start + i - 1) / 2);
                start = -1;
            }
        }
        if (start >= 0) clusters.push((start + profile.length - 1) / 2);

        // Prefer 4 evenly-spaced major gridlines (outer + 3x3 dividers) so outer screenshot frames are ignored
        let bestSpan = null;
        let bestErr = Infinity;
        for (let a = 0; a < clusters.length; a++) {
            for (let d = a + 3; d < clusters.length; d++) {
                const span = clusters[d] - clusters[a];
                if (span < profile.length * 0.45) continue;
                const t1 = clusters[a] + span / 3;
                const t2 = clusters[a] + (span * 2) / 3;
                let err1 = Infinity, err2 = Infinity;
                for (let b = a + 1; b < d; b++) {
                    const e1 = Math.abs(clusters[b] - t1);
                    const e2 = Math.abs(clusters[b] - t2);
                    if (e1 < err1) err1 = e1;
                    if (e2 < err2) err2 = e2;
                }
                const normErr = (err1 + err2) / span;
                if (normErr < 0.035 && normErr < bestErr) {
                    bestErr = normErr;
                    bestSpan = [clusters[a], clusters[d]];
                }
            }
        }
        if (bestSpan) return bestSpan;

        // Fallback to outer dark span
        let first = -1, last = -1;
        for (let i = 0; i < profile.length; i++) {
            if (profile[i] >= max * 0.6) {
                if (first < 0) first = i;
                last = i;
            }
        }
        if (first >= 0 && (last - first + 1) >= profile.length * 0.5) {
            return [first, last + 1];
        }
        return null;
    }

    function detectKillerGrid(gray, w, h) {
        const colProfile = new Array(w).fill(0);
        const rowProfile = new Array(h).fill(0);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (gray[y * w + x] < 140) {
                    colProfile[x]++;
                    rowProfile[y]++;
                }
            }
        }
        const xs = findGridCenters(colProfile, h);
        const ys = findGridCenters(rowProfile, w);
        if (xs && ys) {
            const ratio = (xs[1] - xs[0]) / (ys[1] - ys[0]);
            if (ratio > 0.85 && ratio < 1.18) {
                return { x0: xs[0], y0: ys[0], cw: (xs[1] - xs[0]) / 9, ch: (ys[1] - ys[0]) / 9 };
            }
        }
        return { x0: 0, y0: 0, cw: w / 9, ch: h / 9 };
    }

    function estimateCellBg(gray, w, h, grid, r, c) {
        const xa = Math.max(0, Math.min(w, Math.round(grid.x0 + (c + 0.25) * grid.cw)));
        const xb = Math.max(0, Math.min(w, Math.round(grid.x0 + (c + 0.75) * grid.cw)));
        const ya = Math.max(0, Math.min(h, Math.round(grid.y0 + (r + 0.25) * grid.ch)));
        const yb = Math.max(0, Math.min(h, Math.round(grid.y0 + (r + 0.75) * grid.ch)));
        const hist = new Uint32Array(256);
        let count = 0;
        for (let y = ya; y < yb; y += 2) {
            const rowOff = y * w;
            for (let x = xa; x < xb; x += 2) {
                hist[gray[rowOff + x]]++;
                count++;
            }
        }
        if (count === 0) return 255;
        const target = Math.floor(count * 0.75);
        let acc = 0;
        for (let v = 0; v < 256; v++) {
            acc += hist[v];
            if (acc > target) return v;
        }
        return 255;
    }

    /**
     * Detect whether an inset dashed cage border sits inside cell (r, c) along `side` ('L','R','T','B').
     */
    function hasInnerDashedEdge(gray, w, h, grid, cellBg, r, c, side) {
        const thr = Math.min(cellBg[r * 9 + c] - 40, 175);
        if (side === 'L' || side === 'R') {
            const cx = grid.x0 + (c + (side === 'R' ? 1 : 0)) * grid.cw;
            const sign = side === 'R' ? -1 : 1;
            const ya = Math.max(0, Math.round(grid.y0 + (r + 0.25) * grid.ch));
            const yb = Math.min(h, Math.round(grid.y0 + (r + 0.78) * grid.ch));
            const len = yb - ya;
            if (len < 8) return false;
            const dMin = Math.max(2, Math.round(grid.cw * 0.03));
            const dMax = Math.max(4, Math.round(grid.cw * 0.13));
            for (let d = dMin; d <= dMax; d++) {
                const x = Math.round(cx + sign * d);
                if (x < 0 || x >= w) continue;
                let darkCount = 0;
                let transitions = 0;
                let prev = gray[ya * w + x] < thr ? 1 : 0;
                darkCount += prev;
                for (let y = ya + 1; y < yb; y++) {
                    const cur = gray[y * w + x] < thr ? 1 : 0;
                    darkCount += cur;
                    if (cur !== prev) transitions++;
                    prev = cur;
                }
                const ratio = darkCount / len;
                if (ratio >= 0.18 && ratio <= 0.85 && transitions >= 4) return true;
            }
            return false;
        }

        const cy = grid.y0 + (r + (side === 'B' ? 1 : 0)) * grid.ch;
        const sign = side === 'B' ? -1 : 1;
        const xa = Math.max(0, Math.round(grid.x0 + (c + 0.28) * grid.cw));
        const xb = Math.min(w, Math.round(grid.x0 + (c + 0.82) * grid.cw));
        const len = xb - xa;
        if (len < 8) return false;
        const dMin = Math.max(2, Math.round(grid.ch * 0.03));
        const dMax = Math.max(4, Math.round(grid.ch * 0.13));
        for (let d = dMin; d <= dMax; d++) {
            const y = Math.round(cy + sign * d);
            if (y < 0 || y >= h) continue;
            let darkCount = 0;
            let transitions = 0;
            let prev = gray[y * w + xa] < thr ? 1 : 0;
            darkCount += prev;
            for (let x = xa + 1; x < xb; x++) {
                const cur = gray[y * w + x] < thr ? 1 : 0;
                darkCount += cur;
                if (cur !== prev) transitions++;
                prev = cur;
            }
            const ratio = darkCount / len;
            if (ratio >= 0.18 && ratio <= 0.85 && transitions >= 4) return true;
        }
        return false;
    }

    /**
     * Extract connected components inside a cell crop and separate top-left cage sum digits
     * from the centered primary digit (if present).
     */
    function recognizeKillerCell(gray, w, h, grid, bgVal, r, c) {
        const sx = grid.x0 + c * grid.cw;
        const sy = grid.y0 + r * grid.ch;
        const marginX = Math.max(3, Math.round(grid.cw * 0.05));
        const marginY = Math.max(3, Math.round(grid.ch * 0.05));
        const xa = Math.max(0, Math.min(w, Math.round(sx) + marginX));
        const xb = Math.max(0, Math.min(w, Math.round(sx + grid.cw) - marginX));
        const ya = Math.max(0, Math.min(h, Math.round(sy) + marginY));
        const yb = Math.max(0, Math.min(h, Math.round(sy + grid.ch) - marginY));
        const cw = xb - xa;
        const ch = yb - ya;
        if (cw < 10 || ch < 10) return { digit: 0, sum: 0 };

        const thr = Math.min(bgVal - 45, 165);
        const mask = new Uint8Array(cw * ch);
        for (let y = 0; y < ch; y++) {
            for (let x = 0; x < cw; x++) {
                mask[y * cw + x] = gray[(ya + y) * w + xa + x] < thr ? 1 : 0;
            }
        }

        const visited = new Uint8Array(cw * ch);
        const minSumArea = Math.max(6, Math.round(grid.cw * grid.ch * 0.0018));
        const sumComps = [];
        const bigMask = new Uint8Array(cw * ch);
        let bigMinY = ch, bigMaxY = -1;

        for (let start = 0; start < mask.length; start++) {
            if (!mask[start] || visited[start]) continue;
            const stack = [start];
            const comp = [];
            let touchesEdge = false;
            let x0 = cw, x1 = -1, y0 = ch, y1 = -1;
            visited[start] = 1;
            while (stack.length) {
                const p = stack.pop();
                comp.push(p);
                const px = p % cw, py = (p - px) / cw;
                if (px === 0 || py === 0 || px === cw - 1 || py === ch - 1) touchesEdge = true;
                if (px < x0) x0 = px;
                if (px > x1) x1 = px;
                if (py < y0) y0 = py;
                if (py > y1) y1 = py;
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = px + dx, ny = py + dy;
                        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
                        const q = ny * cw + nx;
                        if (mask[q] && !visited[q]) {
                            visited[q] = 1;
                            stack.push(q);
                        }
                    }
                }
            }
            if (touchesEdge || comp.length < minSumArea) continue;

            const bh = y1 - y0 + 1;
            const bw = x1 - x0 + 1;
            const cx = (x0 + x1) / 2;
            const cy = (y0 + y1) / 2;

            // Center large digit candidate
            if (bh >= grid.ch * 0.30 && cy >= ch * 0.25 && cy <= ch * 0.85 && cx >= cw * 0.15 && cx <= cw * 0.85) {
                for (let i = 0; i < comp.length; i++) bigMask[comp[i]] = 1;
                if (y0 < bigMinY) bigMinY = y0;
                if (y1 > bigMaxY) bigMaxY = y1;
                continue;
            }

            // Small top-left cage sum digit candidate (exclude thin dashed-border segments)
            if (bh >= grid.ch * 0.12 && bh <= grid.ch * 0.28 && cy <= ch * 0.30 && cx <= cw * 0.45 && bw >= 2) {
                sumComps.push({ x0: x0, x1: x1, y0: y0, y1: y1, pixels: comp });
            }
        }

        let digit = 0;
        if (bigMaxY >= 0 && (bigMaxY - bigMinY + 1) >= grid.ch * 0.30) {
            const feat = normalizeMask(bigMask, cw, ch);
            if (feat) digit = Math.max(0, classifyDigit(feat, false));
        }

        let sum = 0;
        if (sumComps.length > 0) {
            let chosen = sumComps;
            if (chosen.length > 2) {
                chosen = sumComps.slice().sort(function (a, b) { return b.pixels.length - a.pixels.length; }).slice(0, 2);
            }
            chosen.sort(function (a, b) { return a.x0 - b.x0; });
            let digitsStr = '';
            for (let k = 0; k < chosen.length; k++) {
                const sc = chosen[k];
                const sw = sc.x1 - sc.x0 + 1;
                const sh = sc.y1 - sc.y0 + 1;
                const subMask = new Uint8Array(sw * sh);
                for (let i = 0; i < sc.pixels.length; i++) {
                    const p = sc.pixels[i];
                    const px = (p % cw) - sc.x0;
                    const py = ((p - (p % cw)) / cw) - sc.y0;
                    subMask[py * sw + px] = 1;
                }
                const feat = normalizeMask(subMask, sw, sh);
                const d = feat ? classifyDigit(feat, k > 0) : -1;
                if (d >= 0) digitsStr += String(d);
            }
            if (digitsStr.length > 0) {
                const parsed = parseInt(digitsStr, 10);
                if (parsed >= 1 && parsed <= 45) sum = parsed;
            }
        }

        return { digit: digit, sum: sum };
    }

    function recognizeKillerBoardFromImageData(imageData) {
        ensureOcrTemplates();
        const w = imageData.width, h = imageData.height;
        const gray = (root.__sudokuOcrShared && root.__sudokuOcrShared.toGray)
            ? root.__sudokuOcrShared.toGray(imageData)
            : (function () {
                const d = imageData.data;
                const g = new Uint8Array(w * h);
                for (let i = 0; i < g.length; i++) {
                    g[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000;
                }
                return g;
            })();

        const grid = detectKillerGrid(gray, w, h);
        const cellBg = new Float32Array(81);
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                cellBg[r * 9 + c] = estimateCellBg(gray, w, h, grid, r, c);
            }
        }

        // Union-Find cells connected without dashed cage borders
        const parent = Array.from({ length: 81 }, function (_, i) { return i; });
        function find(a) {
            while (parent[a] !== a) {
                parent[a] = parent[parent[a]];
                a = parent[a];
            }
            return a;
        }
        function unite(a, b) {
            const ra = find(a), rb = find(b);
            if (ra !== rb) parent[rb] = ra;
        }

        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                const idx = r * 9 + c;
                if (c < 8) {
                    const wall = hasInnerDashedEdge(gray, w, h, grid, cellBg, r, c, 'R') ||
                                 hasInnerDashedEdge(gray, w, h, grid, cellBg, r, c + 1, 'L');
                    if (!wall) unite(idx, idx + 1);
                }
                if (r < 8) {
                    const wall = hasInnerDashedEdge(gray, w, h, grid, cellBg, r, c, 'B') ||
                                 hasInnerDashedEdge(gray, w, h, grid, cellBg, r + 1, c, 'T');
                    if (!wall) unite(idx, idx + 9);
                }
            }
        }

        const cellDigits = new Array(81).fill(0);
        const cellSums = new Array(81).fill(0);
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                const idx = r * 9 + c;
                const res = recognizeKillerCell(gray, w, h, grid, cellBg[idx], r, c);
                cellDigits[idx] = res.digit;
                cellSums[idx] = res.sum;
            }
        }

        const groups = new Map();
        for (let i = 0; i < 81; i++) {
            const rootId = find(i);
            if (!groups.has(rootId)) groups.set(rootId, []);
            groups.get(rootId).push(i);
        }

        const cages = [];
        groups.forEach(function (cells) {
            cells.sort(function (a, b) { return a - b; });
            // Prefer the top-left cell's sum; fallback to any detected sum inside the cage
            let sum = cellSums[cells[0]];
            if (!sum) {
                for (let t = 1; t < cells.length; t++) {
                    if (cellSums[cells[t]]) { sum = cellSums[cells[t]]; break; }
                }
            }
            cages.push({ sum: sum, cells: cells });
        });
        cages.sort(function (a, b) { return a.cells[0] - b.cells[0]; });

        return { grid: cellDigits, cages: cages };
    }

    function loadImageData(file) {
        if (root.__sudokuOcrShared && root.__sudokuOcrShared.loadImageData) {
            return root.__sudokuOcrShared.loadImageData(file, MAX_SIDE);
        }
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

    /* =========================================================================
       3. KILLER SUDOKU UI CONTROLLER
       ========================================================================= */

    function createInitialCages() {
        return Array.from({ length: 81 }, function (_, i) {
            return { sum: 0, cells: [i] };
        });
    }

    /** Split any disconnected components inside a cage into separate cages. */
    function splitDisconnected(cells, oldSum) {
        const set = new Set(cells);
        const visited = new Set();
        const parts = [];
        cells.forEach(function (start) {
            if (visited.has(start)) return;
            const queue = [start];
            const comp = [];
            visited.add(start);
            while (queue.length) {
                const cur = queue.shift();
                comp.push(cur);
                const r = rowOf(cur), c = colOf(cur);
                const nbrs = [];
                if (r > 0) nbrs.push(cur - 9);
                if (r < 8) nbrs.push(cur + 9);
                if (c > 0) nbrs.push(cur - 1);
                if (c < 8) nbrs.push(cur + 1);
                nbrs.forEach(function (nb) {
                    if (set.has(nb) && !visited.has(nb)) {
                        visited.add(nb);
                        queue.push(nb);
                    }
                });
            }
            comp.sort(function (a, b) { return a - b; });
            parts.push(comp);
        });
        return parts.map(function (comp, idx) {
            return { sum: idx === 0 && parts.length === 1 ? oldSum : 0, cells: comp };
        });
    }

    const api = {
        solveKiller: solveKiller,
        findKillerConflicts: findKillerConflicts,
        recognizeKillerBoardFromImageData: recognizeKillerBoardFromImageData
    };
    root.KillerSolver = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }

    if (typeof document === 'undefined') return;

    document.addEventListener('DOMContentLoaded', function () {
        const panel = document.getElementById('panel-killer');
        if (!panel) return;

        const boardEl = document.getElementById('killer-board');
        const messageEl = document.getElementById('killer-message');
        const summaryEl = document.getElementById('killer-summary');
        const loadBtn = document.getElementById('killer-load-btn');
        const solveBtn = document.getElementById('killer-solve-btn');
        const fileInput = document.getElementById('killer-file-input');

        const modeDigitBtn = document.getElementById('killer-mode-digit');
        const modeCageBtn = document.getElementById('killer-mode-cage');
        const mergeBtn = document.getElementById('killer-merge-btn');
        const splitBtn = document.getElementById('killer-split-btn');
        const sumInput = document.getElementById('killer-sum-input');
        const applySumBtn = document.getElementById('killer-apply-sum-btn');

        let cages = createInitialCages();
        let cellToCage = new Int16Array(81);
        let editMode = 'digit'; // 'digit' | 'cage'
        let selectedCells = new Set();
        let activeCellIdx = 0;
        let isDraggingSelection = false;
        let activePointerId = null;
        let isLoading = false;
        let sumInputDirty = false;

        boardEl.insertAdjacentHTML('afterbegin', Array.from({ length: 81 }, function (_, i) {
            return '<div class="k-cell" data-index="' + i + '">' +
                '<div class="k-cage-box"></div>' +
                '<span class="k-sum"></span>' +
                '<input class="k-input" type="text" inputmode="numeric" maxlength="1" autocomplete="off" data-index="' + i + '">' +
                '</div>';
        }).join(''));

        const cellNodes = Array.from(boardEl.querySelectorAll('.k-cell'));
        const cageBoxes = Array.from(boardEl.querySelectorAll('.k-cage-box'));
        const sumNodes = Array.from(boardEl.querySelectorAll('.k-sum'));
        const inputs = Array.from(boardEl.querySelectorAll('.k-input'));

        function showMessage(text, isInfo) {
            messageEl.textContent = text;
            messageEl.classList.toggle('info', !!isInfo);
        }

        function rebuildCellToCage() {
            cellToCage.fill(-1);
            cages.forEach(function (cage, cid) {
                cage.cells.sort(function (a, b) { return a - b; });
                cage.cells.forEach(function (idx) { cellToCage[idx] = cid; });
            });
        }

        function renderSelectionState(syncSumInput) {
            const activeCid = cellToCage[activeCellIdx];
            const isCageMode = editMode === 'cage';
            for (let i = 0; i < 81; i++) {
                const selected = selectedCells.has(i);
                cellNodes[i].classList.toggle('is-selected', selected);
                cellNodes[i].classList.toggle('is-cage-active', isCageMode && cellToCage[i] === activeCid && !selected);
            }
            if (syncSumInput && !sumInputDirty && activeCid >= 0 && cages[activeCid]) {
                sumInput.value = cages[activeCid].sum > 0 ? String(cages[activeCid].sum) : '';
            }
        }

        function renderCageStructure(syncSumInput) {
            rebuildCellToCage();

            let totalSum = 0;
            let missingSum = 0;
            cages.forEach(function (c) {
                if (c.sum > 0) totalSum += c.sum;
                else missingSum++;
            });

            summaryEl.textContent = cages.length + ' lồng | Tổng: ' + totalSum + ' / 405' +
                (missingSum > 0 ? ' (còn ' + missingSum + ' lồng chưa nhập tổng)' : '');
            summaryEl.classList.toggle('is-valid', missingSum === 0 && totalSum === 405);

            for (let i = 0; i < 81; i++) {
                const cid = cellToCage[i];
                const cage = cid >= 0 ? cages[cid] : null;
                const r = rowOf(i), c = colOf(i);
                const box = cageBoxes[i];

                const sameTop = r > 0 && cellToCage[i - 9] === cid;
                const sameRight = c < 8 && cellToCage[i + 1] === cid;
                const sameBottom = r < 8 && cellToCage[i + 9] === cid;
                const sameLeft = c > 0 && cellToCage[i - 1] === cid;

                box.classList.toggle('wall-t', !sameTop);
                box.classList.toggle('wall-r', !sameRight);
                box.classList.toggle('wall-b', !sameBottom);
                box.classList.toggle('wall-l', !sameLeft);

                const isHead = cage && cage.cells[0] === i;
                sumNodes[i].textContent = isHead && cage.sum > 0 ? String(cage.sum) : '';
            }

            renderSelectionState(syncSumInput !== false);
        }

        function clearMarks() {
            cellNodes.forEach(function (node) { node.classList.remove('conflict'); });
            showMessage('');
        }

        function readGrid() {
            return inputs.map(function (inp) {
                if (inp.classList.contains('solved')) return 0;
                return inp.value ? parseInt(inp.value, 10) : 0;
            });
        }

        function clearSolvedInputs() {
            inputs.forEach(function (inp) {
                if (inp.classList.contains('solved')) {
                    inp.value = '';
                    inp.classList.remove('solved');
                }
            });
        }

        function setMode(mode) {
            editMode = mode;
            const isCage = mode === 'cage';
            modeDigitBtn.setAttribute('aria-pressed', isCage ? 'false' : 'true');
            modeCageBtn.setAttribute('aria-pressed', isCage ? 'true' : 'false');
            modeDigitBtn.classList.toggle('is-active', !isCage);
            modeCageBtn.classList.toggle('is-active', isCage);
            boardEl.classList.toggle('is-cage-mode', isCage);
            inputs.forEach(function (inp) { inp.readOnly = isCage; });
            if (!isCage) {
                selectedCells.clear();
                isDraggingSelection = false;
                activePointerId = null;
            }
            renderSelectionState(true);
        }

        function applySumToActiveCage() {
            const raw = sumInput.value.trim();
            const cid = cellToCage[activeCellIdx];
            if (cid < 0 || !cages[cid]) return;
            if (!raw) {
                cages[cid].sum = 0;
                sumInputDirty = false;
                renderCageStructure(true);
                return;
            }
            const val = parseInt(raw, 10);
            if (!Number.isInteger(val) || val < 1 || val > 45) {
                showMessage('Tổng lồng phải từ 1 đến 45.');
                return;
            }
            const cellCount = cages[cid].cells.length;
            if (cellCount <= 9 && COMBOS[cellCount][val].length === 0) {
                showMessage('Tổng ' + val + ' không thể tạo từ ' + cellCount + ' số khác nhau.');
                return;
            }
            cages[cid].sum = val;
            sumInputDirty = false;
            clearMarks();
            renderCageStructure(true);
        }

        function mergeSelectedCells() {
            if (selectedCells.size === 0) {
                showMessage('Hãy bấm/kéo chọn các ô muốn gộp thành lồng.');
                return;
            }
            if (selectedCells.size > 9) {
                showMessage('Một lồng tối đa 9 ô.');
                return;
            }
            const targetList = Array.from(selectedCells).sort(function (a, b) { return a - b; });
            // Ensure selected cells form one connected region
            if (splitDisconnected(targetList, 0).length > 1) {
                showMessage('Các ô trong cùng một lồng phải nối liền nhau theo cạnh.');
                return;
            }

            const newCages = [];
            cages.forEach(function (cage) {
                const remain = cage.cells.filter(function (idx) { return !selectedCells.has(idx); });
                if (remain.length === cage.cells.length) {
                    newCages.push(cage);
                } else if (remain.length > 0) {
                    // Cage cell count changed, so its previous sum is no longer valid
                    splitDisconnected(remain, 0).forEach(function (part) { newCages.push(part); });
                }
            });

            let sum = 0;
            if (sumInputDirty) {
                const enteredSum = parseInt(sumInput.value, 10);
                if (Number.isInteger(enteredSum) && enteredSum >= 1 && enteredSum <= 45 &&
                    COMBOS[targetList.length][enteredSum].length > 0) {
                    sum = enteredSum;
                }
            }
            sumInputDirty = false;
            newCages.push({ sum: sum, cells: targetList });
            newCages.sort(function (a, b) { return a.cells[0] - b.cells[0]; });
            cages = newCages;
            activeCellIdx = targetList[0];
            selectedCells.clear();
            clearMarks();
            renderCageStructure(true);
            sumInput.focus();
            sumInput.select();
        }

        function splitSelectedCells() {
            const targets = selectedCells.size > 0 ? selectedCells : new Set([activeCellIdx]);
            const newCages = [];
            cages.forEach(function (cage) {
                const remain = cage.cells.filter(function (idx) { return !targets.has(idx); });
                if (remain.length === cage.cells.length) {
                    newCages.push(cage);
                } else if (remain.length > 0) {
                    // Remaining piece lost cells, reset its sum to 0
                    splitDisconnected(remain, 0).forEach(function (part) { newCages.push(part); });
                }
            });
            targets.forEach(function (idx) {
                newCages.push({ sum: 0, cells: [idx] });
            });
            newCages.sort(function (a, b) { return a.cells[0] - b.cells[0]; });
            cages = newCages;
            selectedCells.clear();
            sumInputDirty = false;
            clearMarks();
            renderCageStructure(true);
        }

        function onSolve() {
            clearMarks();
            clearSolvedInputs();
            const original = readGrid();
            const conflicts = findKillerConflicts(original, cages);
            if (!conflicts.ok) {
                conflicts.badCells.forEach(function (i) { cellNodes[i].classList.add('conflict'); });
                conflicts.badCages.forEach(function (cid) {
                    if (cages[cid]) cages[cid].cells.forEach(function (i) { cellNodes[i].classList.add('conflict'); });
                });
                showMessage(conflicts.message);
                return;
            }

            solveBtn.disabled = true;
            showMessage('Đang giải Killer Sudoku...', true);
            setTimeout(function () {
                const res = solveKiller(original, cages);
                solveBtn.disabled = false;
                if (!res.solved) {
                    showMessage(res.aborted ? 'Vượt giới hạn tìm kiếm, kiểm tra lại tổng lồng.' : (res.error || 'Không có lời giải thỏa các lồng.'));
                    return;
                }
                inputs.forEach(function (inp, i) {
                    if (!original[i]) {
                        inp.value = String(res.grid[i]);
                        inp.classList.add('solved');
                    }
                });
                showMessage('Đã giải xong (' + res.nodes + ' bước tìm kiếm).', true);
            }, 15);
        }

        async function loadKillerImage(file) {
            if (isLoading) return;
            if (!file || file.type.indexOf('image/') !== 0) {
                showMessage('File không phải là hình ảnh.');
                return;
            }
            isLoading = true;
            loadBtn.disabled = true;
            solveBtn.disabled = true;
            showMessage('Đang nhận diện lưới, lồng và số...', true);
            try {
                await new Promise(function (resolve) { setTimeout(resolve, 20); });
                const imageData = await loadImageData(file);
                const result = recognizeKillerBoardFromImageData(imageData);
                cages = result.cages;
                selectedCells.clear();
                activeCellIdx = 0;
                sumInputDirty = false;

                let digitCount = 0;
                inputs.forEach(function (inp, i) {
                    const v = result.grid[i];
                    inp.value = v ? String(v) : '';
                    inp.classList.remove('solved');
                    cellNodes[i].classList.remove('conflict');
                    if (v) digitCount++;
                });

                renderCageStructure(true);

                let totalSum = 0;
                let missingSum = 0;
                cages.forEach(function (c) {
                    if (c.sum > 0) totalSum += c.sum;
                    else missingSum++;
                });
                const info = 'Đã nhận ' + digitCount + ' số, ' + cages.length + ' lồng (tổng ' + totalSum + '/405).';
                if (missingSum > 0 || totalSum !== 405) {
                    showMessage(info + ' Kiểm tra/sửa các lồng thiếu rồi bấm Giải.');
                } else {
                    showMessage(info + ' Sẵn sàng bấm Giải.', true);
                }
            } catch (err) {
                showMessage(err.message || 'Không đọc được hình.');
            } finally {
                isLoading = false;
                loadBtn.disabled = false;
                solveBtn.disabled = false;
            }
        }

        function endSelectionDrag() {
            isDraggingSelection = false;
            activePointerId = null;
        }

        // Delegated board interactions (5 listeners total instead of 405)
        boardEl.addEventListener('pointerdown', function (e) {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            const node = e.target.closest('.k-cell');
            if (!node) return;
            const i = parseInt(node.dataset.index, 10);
            if (!Number.isInteger(i)) return;
            activeCellIdx = i;
            if (editMode !== 'cage') return; // focusin handles selection sync in digit mode
            e.preventDefault();
            isDraggingSelection = true;
            activePointerId = e.pointerId;
            if (selectedCells.has(i)) selectedCells.delete(i);
            else selectedCells.add(i);
            renderSelectionState(true);
        });

        boardEl.addEventListener('pointermove', function (e) {
            if (editMode !== 'cage' || !isDraggingSelection) return;
            if (activePointerId !== null && e.pointerId !== activePointerId) return;
            const hit = document.elementFromPoint(e.clientX, e.clientY);
            const node = hit && hit.closest ? hit.closest('.k-cell') : null;
            if (!node || !boardEl.contains(node)) return;
            const i = parseInt(node.dataset.index, 10);
            if (!Number.isInteger(i)) return;
            if (!selectedCells.has(i) || activeCellIdx !== i) {
                selectedCells.add(i);
                activeCellIdx = i;
                renderSelectionState(false);
            }
        });

        document.addEventListener('pointerup', function (e) {
            if (activePointerId === null || e.pointerId === activePointerId) endSelectionDrag();
        });
        document.addEventListener('pointercancel', function (e) {
            if (activePointerId === null || e.pointerId === activePointerId) endSelectionDrag();
        });
        window.addEventListener('blur', endSelectionDrag);

        boardEl.addEventListener('focusin', function (e) {
            const inp = e.target.closest('.k-input');
            if (!inp) return;
            const i = parseInt(inp.dataset.index, 10);
            if (!Number.isInteger(i)) return;
            activeCellIdx = i;
            if (editMode === 'digit') inp.select();
            renderSelectionState(true);
        });

        boardEl.addEventListener('input', function (e) {
            if (editMode !== 'digit') return;
            const inp = e.target.closest('.k-input');
            if (!inp) return;
            inp.value = inp.value.replace(/[^1-9]/g, '').slice(0, 1);
            inp.classList.remove('solved');
            clearMarks();
        });

        boardEl.addEventListener('keydown', function (e) {
            if (editMode !== 'digit') return;
            const inp = e.target.closest('.k-input');
            if (!inp) return;
            const i = parseInt(inp.dataset.index, 10);
            if (!Number.isInteger(i)) return;
            const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 }[e.key];
            if (move !== undefined) {
                const target = inputs[i + move];
                const wrapsRow = Math.abs(move) === 1 && Math.floor((i + move) / 9) !== Math.floor(i / 9);
                if (target && !wrapsRow) target.focus();
                e.preventDefault();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                onSolve();
            }
        });

        modeDigitBtn.addEventListener('click', function () { setMode('digit'); });
        modeCageBtn.addEventListener('click', function () { setMode('cage'); });
        mergeBtn.addEventListener('click', mergeSelectedCells);
        splitBtn.addEventListener('click', splitSelectedCells);
        applySumBtn.addEventListener('click', applySumToActiveCage);
        sumInput.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                applySumToActiveCage();
            }
        });

        (function setupSumInputSelectAll() {
            let suppressMouseUp = false;

            function selectAllSum() {
                const len = sumInput.value.length;
                if (!len) return;
                try {
                    sumInput.select();
                    if (typeof sumInput.setSelectionRange === 'function') {
                        sumInput.setSelectionRange(0, len);
                    }
                } catch (_) {}
            }

            sumInput.addEventListener('focus', function () {
                suppressMouseUp = true;
                selectAllSum();
                setTimeout(selectAllSum, 0);
            });

            sumInput.addEventListener('mouseup', function (e) {
                if (suppressMouseUp) {
                    e.preventDefault();
                    suppressMouseUp = false;
                    selectAllSum();
                }
            });

            sumInput.addEventListener('blur', function () {
                suppressMouseUp = false;
            });

            sumInput.addEventListener('input', function () {
                const cleaned = sumInput.value.replace(/[^0-9]/g, '');
                if (sumInput.value !== cleaned) sumInput.value = cleaned;
                sumInputDirty = true;
            });
        })();

        solveBtn.addEventListener('click', onSolve);
        loadBtn.addEventListener('click', function () { fileInput.click(); });
        fileInput.addEventListener('change', function () {
            if (fileInput.files && fileInput.files.length) {
                loadKillerImage(fileInput.files[0]);
            }
            fileInput.value = '';
        });

        panel.addEventListener('killer:loadimage', function (e) {
            if (e.detail) loadKillerImage(e.detail);
        });

        renderCageStructure(true);
        setMode('digit');
    });
})(typeof window !== 'undefined' ? window : globalThis);
