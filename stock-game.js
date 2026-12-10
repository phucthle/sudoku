document.addEventListener('DOMContentLoaded', function () {
    'use strict';

    const panelStock = document.getElementById('panel-stock');
    if (!panelStock) return;

    const canvas = document.getElementById('stock-chart-canvas');
    const ctx = canvas.getContext('2d');

    const startBtn = document.getElementById('stock-start-btn');
    const resetBtn = document.getElementById('stock-reset-btn');
    const buyBtn = document.getElementById('stock-buy-btn');
    const sellBtn = document.getElementById('stock-sell-btn');
    const navInput = document.getElementById('stock-nav-input');
    const navRemainEl = document.getElementById('stock-nav-remain');
    const qtyEl = document.getElementById('stock-qty');
    const profitEl = document.getElementById('stock-profit');
    const winrateEl = document.getElementById('stock-winrate');
    const positionsBox = document.getElementById('stock-positions');
    const positionsBody = document.getElementById('stock-positions-body');
    const feedbackEl = document.getElementById('stock-feedback');
    const speedGroup = document.getElementById('stock-speed-group');
    const speedButtons = Array.from(panelStock.querySelectorAll('.stock-speed-btn'));
    const timerPill = document.getElementById('stock-timer-pill');
    const ppPill = document.getElementById('stock-pp-pill');
    const ftdPill = document.getElementById('stock-ftd-pill');
    const pctButtons = Array.from(panelStock.querySelectorAll('.stock-pct-btn'));

    const DEFAULT_NAV = 200000000;
    const MAX_NAV = 1e13;
    const LOT_SIZE = 100;
    const MAX_VISIBLE_BARS = 50;
    const WARMUP_BARS = 100;
    const MAX_BARS = 300;
    const TICKS_PER_CANDLE = 120;

    const state = {
        running: false,
        candleSeconds: 15,
        tickMs: 125,
        nav: DEFAULT_NAV,
        remainingNav: DEFAULT_NAV,
        holdingQty: 0,
        avgCostVnd: 0,
        lots: [],
        totalProfit: 0,
        buyCount: 0,
        sellCount: 0,
        winSellCount: 0,
        selectedPct: 1,
        bars: [],
        signals: null,
        timerId: null,
        tickInCandle: 0,
        livePlan: null,
        director: null,
        rafRenderId: 0
    };

    /* ===================== UTILITIES ===================== */
    function rand(min, max) {
        return min + Math.random() * (max - min);
    }

    function randInt(min, max) {
        return Math.floor(rand(min, max + 1));
    }

    function roundPrice(p) {
        const stepped = Math.round(p * 20) / 20;
        return Math.max(4.0, Number(stepped.toFixed(2)));
    }

    function calcCeilPrice(ref) {
        const stepped = Math.floor(ref * 1.07 * 20 + 1e-9) / 20;
        return Math.max(4.0, Number(stepped.toFixed(2)));
    }

    function calcFloorPrice(ref) {
        const stepped = Math.ceil(ref * 0.93 * 20 - 1e-9) / 20;
        return Math.max(4.0, Number(stepped.toFixed(2)));
    }

    function clampToLimit(p, floorP, ceilP) {
        const rounded = roundPrice(p);
        if (rounded > ceilP) return ceilP;
        if (rounded < floorP) return floorP;
        return rounded;
    }

    function formatVnd(val) {
        const rounded = Math.round(val);
        const sign = rounded < 0 ? '-' : '';
        const absStr = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        return sign + absStr;
    }

    function formatSignedVnd(val) {
        const rounded = Math.round(val);
        if (rounded > 0) return '+' + formatVnd(rounded);
        return formatVnd(rounded);
    }

    function formatQty(qty) {
        return formatVnd(qty) + ' cp';
    }

    function formatVol(v) {
        if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
        if (v >= 1e3) return (v / 1e3).toFixed(0) + 'K';
        return String(Math.round(v));
    }

    function parseNavInput(raw) {
        const digits = String(raw || '').replace(/[^\d]/g, '').slice(0, 14);
        const n = parseInt(digits, 10);
        if (!Number.isFinite(n) || n <= 0) return DEFAULT_NAV;
        return Math.min(n, MAX_NAV);
    }

    function setFeedback(text, kind) {
        feedbackEl.textContent = text || '';
        feedbackEl.classList.remove('is-error', 'is-ok');
        if (kind === 'error') feedbackEl.classList.add('is-error');
        else if (kind === 'ok') feedbackEl.classList.add('is-ok');
    }

    /* ===================== EXACT FTD FSM (Amibroker FTD.txt & decision_table.md) ===================== */
    function createFTDEngine(capacity) {
        const cap = Math.max(capacity || 320, 320);
        const O = new Float64Array(cap);
        const H = new Float64Array(cap);
        const L = new Float64Array(cap);
        const C = new Float64Array(cap);
        const V = new Float64Array(cap);

        const MA_V20 = new Float64Array(cap);
        const LLV30 = new Float64Array(cap);
        const MA20 = new Float64Array(cap);
        const BBTop = new Float64Array(cap);
        const BBBot = new Float64Array(cap);
        const MA50 = new Float64Array(cap);

        const FTD_Candle = new Uint8Array(cap);
        const Early_FTD_Candle = new Uint8Array(cap);
        const PriceThrust = new Uint8Array(cap);
        const VolThrust = new Uint8Array(cap);
        const RawDistDay = new Uint8Array(cap);

        const Day1 = new Uint8Array(cap);
        const IsSpecialDay1_2 = new Uint8Array(cap);
        const IsSpecialDay1_3 = new Uint8Array(cap);
        const Day1Bounce = new Float64Array(cap);

        const Buy = new Uint8Array(cap);
        const Sell = new Uint8Array(cap);
        const InTrade = new Uint8Array(cap);
        const StrongBuy = new Uint8Array(cap);
        const WeakBuy = new Uint8Array(cap);

        const IsPPValid = new Uint8Array(cap);
        const snapIsPPValid = new Uint8Array(cap);
        const DistCount = new Int32Array(cap);
        const ValidDay1 = new Uint8Array(cap);
        const ValidPP1 = new Uint8Array(cap);

        let len = 0;
        let last_sell_bar = -9999;
        let last_buy_bar = -9999;
        let active_day1_bar = -1;
        let active_day1_low = 0.0;
        let active_day1_is_special = 0;
        let da_tung_thung_day = 0;
        let last_ftd_low = 0.0;
        let in_trade_state = 0;

        const snap = {
            last_sell_bar: -9999,
            last_buy_bar: -9999,
            active_day1_bar: -1,
            active_day1_low: 0.0,
            active_day1_is_special: 0,
            da_tung_thung_day: 0,
            last_ftd_low: 0.0,
            in_trade_state: 0
        };

        // Track mutations made by the last bar and the end-of-chart epilogue for O(1) rollback
        let lastBarValidDay1Idx = -1;
        let lastBarValidPP1Idx = -1;
        let epDay1Idx = -1;
        let epPP1Idx = -1;

        const meta = {
            inTrade: false,
            activeDay1Bar: -1,
            activeDay1Low: 0.0,
            activeDay1IsSpecial: false,
            daTungThungDay: false,
            day1Bounce: 0,
            lastFtdLow: 0.0,
            lastBuyBar: -9999,
            lastSellBar: -9999,
            lastBuyWasStrong: false,
            currentDistCount: 0
        };

        const result = {
            Day1_Blue: ValidDay1,
            FTD_Green: WeakBuy,
            FTD_Violet: StrongBuy,
            PP1_Orange: ValidPP1,
            Sell_Red: Sell,
            DistCount: DistCount,
            InTrade: InTrade,
            MA20: MA20,
            BBTop: BBTop,
            BBBot: BBBot,
            MA50: MA50,
            MA_V20: MA_V20,
            meta: meta
        };

        function saveSnap(prefixCount) {
            snap.last_sell_bar = last_sell_bar;
            snap.last_buy_bar = last_buy_bar;
            snap.active_day1_bar = active_day1_bar;
            snap.active_day1_low = active_day1_low;
            snap.active_day1_is_special = active_day1_is_special;
            snap.da_tung_thung_day = da_tung_thung_day;
            snap.last_ftd_low = last_ftd_low;
            snap.in_trade_state = in_trade_state;
            if (prefixCount > 0) {
                snapIsPPValid.set(IsPPValid.subarray(0, prefixCount));
            }
        }

        function restoreSnap(prefixCount) {
            last_sell_bar = snap.last_sell_bar;
            last_buy_bar = snap.last_buy_bar;
            active_day1_bar = snap.active_day1_bar;
            active_day1_low = snap.active_day1_low;
            active_day1_is_special = snap.active_day1_is_special;
            da_tung_thung_day = snap.da_tung_thung_day;
            last_ftd_low = snap.last_ftd_low;
            in_trade_state = snap.in_trade_state;
            if (prefixCount > 0) {
                IsPPValid.set(snapIsPPValid.subarray(0, prefixCount));
            }
        }

        function clearEpilogue() {
            if (epDay1Idx >= 0) {
                ValidDay1[epDay1Idx] = 0;
                epDay1Idx = -1;
            }
            if (epPP1Idx >= 0) {
                ValidPP1[epPP1Idx] = 0;
                epPP1Idx = -1;
            }
        }

        function clearLastBarSideEffects() {
            clearEpilogue();
            if (lastBarValidDay1Idx >= 0) {
                ValidDay1[lastBarValidDay1Idx] = 0;
                lastBarValidDay1Idx = -1;
            }
            if (lastBarValidPP1Idx >= 0) {
                ValidPP1[lastBarValidPP1Idx] = 0;
                lastBarValidPP1Idx = -1;
            }
        }

        function computeIndicatorsAt(i) {
            // MA_V20
            if (i >= 19) {
                let sv = 0;
                for (let k = i - 19; k <= i; k++) sv += V[k];
                MA_V20[i] = sv / 20;
            } else {
                let sv = 0;
                for (let k = 0; k <= i; k++) sv += V[k];
                MA_V20[i] = sv / (i + 1);
            }

            // LLV(L, 30)
            let mn = L[i];
            const start30 = i > 29 ? i - 29 : 0;
            for (let k = start30; k <= i; k++) {
                if (L[k] < mn) mn = L[k];
            }
            LLV30[i] = mn;

            // MA20 & BBands (20, 2)
            if (i >= 19) {
                let sc = 0;
                for (let k = i - 19; k <= i; k++) sc += C[k];
                const mean = sc / 20;
                let sq = 0;
                for (let k = i - 19; k <= i; k++) {
                    const d = C[k] - mean;
                    sq += d * d;
                }
                const sd = Math.sqrt(sq / 20);
                MA20[i] = mean;
                BBTop[i] = mean + 2 * sd;
                BBBot[i] = mean - 2 * sd;
            } else {
                MA20[i] = NaN;
                BBTop[i] = NaN;
                BBBot[i] = NaN;
            }

            // MA50
            if (i >= 49) {
                let sc50 = 0;
                for (let k = i - 49; k <= i; k++) sc50 += C[k];
                MA50[i] = sc50 / 50;
            } else {
                MA50[i] = NaN;
            }

            if (i >= 1) {
                FTD_Candle[i] = (C[i] >= C[i - 1] * 1.015 && V[i] > V[i - 1] && V[i] > MA_V20[i]) ? 1 : 0;
                Early_FTD_Candle[i] = (C[i] >= C[i - 1] * 1.03 && V[i] > V[i - 1] && V[i] > MA_V20[i]) ? 1 : 0;
                PriceThrust[i] = (C[i] >= C[i - 1] * 1.02 && C[i] > (H[i] + L[i]) / 2) ? 1 : 0;
                VolThrust[i] = (V[i] >= 1.25 * MA_V20[i] && V[i] > V[i - 1]) ? 1 : 0;

                const condPP1 = (C[i] < C[i - 1] * 0.998) && (V[i] > V[i - 1]);
                const condPP2 = (C[i] < C[i - 1]) && (V[i] === V[i - 1]) && (V[i] >= MA_V20[i]);
                const condPP3 = (C[i] === C[i - 1]) && (V[i] > V[i - 1]) && (V[i] > MA_V20[i]);
                RawDistDay[i] = (condPP1 || condPP2 || condPP3) ? 1 : 0;
            } else {
                FTD_Candle[0] = 0;
                Early_FTD_Candle[0] = 0;
                PriceThrust[0] = 0;
                VolThrust[0] = 0;
                RawDistDay[0] = 0;
            }
            IsPPValid[i] = RawDistDay[i];
        }

        function stepFsmAt(i, trackRollback) {
            Day1[i] = 0;
            IsSpecialDay1_2[i] = 0;
            IsSpecialDay1_3[i] = 0;
            Day1Bounce[i] = 0;
            Buy[i] = 0;
            Sell[i] = 0;
            InTrade[i] = 0;
            StrongBuy[i] = 0;
            WeakBuy[i] = 0;
            DistCount[i] = 0;
            ValidDay1[i] = 0;
            ValidPP1[i] = 0;

            if (i < 2) return;

            let ref_low, ref_low_prev1, ref_low_prev2;
            if (!in_trade_state && last_sell_bar >= 0 && (i - last_sell_bar < 30)) {
                ref_low = L[last_sell_bar];
                for (let k = last_sell_bar + 1; k <= i; k++) if (L[k] < ref_low) ref_low = L[k];

                ref_low_prev1 = L[last_sell_bar];
                for (let k = last_sell_bar + 1; k < i; k++) if (L[k] < ref_low_prev1) ref_low_prev1 = L[k];

                ref_low_prev2 = ref_low_prev1;
                if (i - 1 > last_sell_bar) {
                    ref_low_prev2 = L[last_sell_bar];
                    for (let k = last_sell_bar + 1; k < i - 1; k++) if (L[k] < ref_low_prev2) ref_low_prev2 = L[k];
                }
            } else {
                ref_low = LLV30[i];
                ref_low_prev1 = LLV30[i];
                ref_low_prev2 = LLV30[i];
            }

            const rut_chan_don = 100 * (C[i] - L[i]) / L[i];
            const std_d1 = (L[i] === ref_low) && (rut_chan_don >= 1.5 || C[i] > (L[i] + H[i]) / 2 || C[i] > C[i - 1]);

            const nen_do_2 = (L[i - 1] === ref_low_prev1) && !Day1[i - 1] && !(C[i - 1] > (L[i - 1] + H[i - 1]) / 2) && (L[i - 1] <= L[i]);
            const nen_xanh_2 = C[i] > C[i - 1];
            const hoi_phuc_2 = 100 * (C[i] - L[i - 1]) / L[i - 1];
            const spec_2 = nen_do_2 && nen_xanh_2 && (hoi_phuc_2 >= 2.0);

            const nen_do_3 = (L[i - 2] === ref_low_prev2) && !Day1[i - 2] && !Day1[i - 1] && !IsSpecialDay1_2[i - 1] && !(C[i - 2] > (L[i - 2] + H[i - 2]) / 2) && (L[i - 2] <= L[i - 1]) && (L[i - 2] <= L[i]);
            const nen_xanh_3 = C[i] > C[i - 1];
            const hoi_phuc_3 = 100 * (C[i] - L[i - 2]) / L[i - 2];
            const spec_3 = nen_do_3 && nen_xanh_3 && (hoi_phuc_3 >= 2.0);

            if (!in_trade_state) {
                if (std_d1 || spec_2 || spec_3) {
                    Day1[i] = 1;
                    IsSpecialDay1_2[i] = spec_2 ? 1 : 0;
                    IsSpecialDay1_3[i] = spec_3 ? 1 : 0;
                    active_day1_bar = i;
                    active_day1_is_special = (spec_2 || spec_3) ? 1 : 0;
                    if (spec_3) {
                        active_day1_low = Math.min(L[i - 2], L[i - 1], L[i]);
                        Day1Bounce[i] = hoi_phuc_3;
                    } else if (spec_2) {
                        active_day1_low = Math.min(L[i - 1], L[i]);
                        Day1Bounce[i] = hoi_phuc_2;
                    } else {
                        active_day1_low = L[i];
                        Day1Bounce[i] = rut_chan_don;
                    }
                    da_tung_thung_day = 0;
                } else if (active_day1_bar >= 0) {
                    if (C[i] < active_day1_low || L[i] < active_day1_low) {
                        da_tung_thung_day = 1;
                    }
                    const bars_since_d1 = i - active_day1_bar;
                    const max_d1_bars = active_day1_is_special ? 23 : 24;
                    if (bars_since_d1 > max_d1_bars) {
                        active_day1_bar = -1;
                        da_tung_thung_day = 0;
                    }
                }

                if (active_day1_bar >= 0 && !da_tung_thung_day) {
                    const bars_since_d1 = i - active_day1_bar;
                    let e_win, s_win;
                    if (active_day1_is_special) {
                        e_win = (bars_since_d1 === 1);
                        s_win = (bars_since_d1 >= 2 && bars_since_d1 <= 23);
                    } else {
                        e_win = (bars_since_d1 === 2);
                        s_win = (bars_since_d1 >= 3 && bars_since_d1 <= 24);
                    }

                    const e_sig = e_win && Early_FTD_Candle[i] === 1;
                    const s_sig = s_win && FTD_Candle[i] === 1;

                    if (e_sig || s_sig) {
                        Buy[i] = 1;
                        in_trade_state = 1;
                        last_buy_bar = i;
                        last_ftd_low = L[i];
                        if (trackRollback && ValidDay1[active_day1_bar] === 0) {
                            lastBarValidDay1Idx = active_day1_bar;
                        }
                        ValidDay1[active_day1_bar] = 1;

                        const sup_check = Day1Bounce[active_day1_bar] >= 2.0;
                        const is_strong = e_sig || (PriceThrust[i] === 1 && VolThrust[i] === 1 && sup_check);
                        if (is_strong) StrongBuy[i] = 1;
                        else WeakBuy[i] = 1;

                        IsPPValid.fill(0, 0, i + 1);
                        DistCount[i] = 0;
                        InTrade[i] = 1;
                        return;
                    }
                }
            }

            if (in_trade_state) {
                InTrade[i] = 1;

                const winStart = i > 24 ? i - 24 : 0;
                for (let j = winStart; j < i; j++) {
                    if (IsPPValid[j] && C[i] > C[j] * 1.05) {
                        IsPPValid[j] = 0;
                    }
                }

                let act_pp = 0;
                let first_pp = -1;
                for (let j = winStart; j <= i; j++) {
                    if (IsPPValid[j] && j > last_buy_bar) {
                        act_pp++;
                        if (first_pp === -1) first_pp = j;
                    }
                }
                DistCount[i] = act_pp;

                const ftd_that_bai = (C[i] < active_day1_low) || (L[i] < active_day1_low) || (C[i] < last_ftd_low);
                const pp5 = (DistCount[i] >= 5 && DistCount[i - 1] < 5);

                if (ftd_that_bai || pp5) {
                    Sell[i] = 1;
                    in_trade_state = 0;
                    last_sell_bar = i;
                    active_day1_bar = -1;
                    da_tung_thung_day = 0;

                    if (pp5 && first_pp >= 0) {
                        if (trackRollback && ValidPP1[first_pp] === 0) {
                            lastBarValidPP1Idx = first_pp;
                        }
                        ValidPP1[first_pp] = 1;
                    } else {
                        for (let j = last_buy_bar + 1; j < i; j++) {
                            if (RawDistDay[j]) {
                                if (trackRollback && ValidPP1[j] === 0) {
                                    lastBarValidPP1Idx = j;
                                }
                                ValidPP1[j] = 1;
                                break;
                            }
                        }
                    }
                }
            }
        }

        function applyEpilogue() {
            const lastBar = len - 1;
            if (lastBar >= 0) {
                if (!in_trade_state && active_day1_bar >= 0 && !da_tung_thung_day) {
                    if (ValidDay1[active_day1_bar] === 0) {
                        ValidDay1[active_day1_bar] = 1;
                        epDay1Idx = active_day1_bar;
                    }
                }
                if (in_trade_state && DistCount[lastBar] >= 1) {
                    const winStart = lastBar > 24 ? lastBar - 24 : 0;
                    for (let j = winStart; j <= lastBar; j++) {
                        if (IsPPValid[j] && j > last_buy_bar) {
                            if (ValidPP1[j] === 0) {
                                ValidPP1[j] = 1;
                                epPP1Idx = j;
                            }
                            break;
                        }
                    }
                }
            }
            meta.inTrade = in_trade_state === 1;
            meta.activeDay1Bar = active_day1_bar;
            meta.activeDay1Low = active_day1_low;
            meta.activeDay1IsSpecial = active_day1_is_special === 1;
            meta.daTungThungDay = da_tung_thung_day === 1;
            meta.day1Bounce = active_day1_bar >= 0 ? Day1Bounce[active_day1_bar] : 0;
            meta.lastFtdLow = last_ftd_low;
            meta.lastBuyBar = last_buy_bar;
            meta.lastSellBar = last_sell_bar;
            meta.lastBuyWasStrong = last_buy_bar >= 0 ? StrongBuy[last_buy_bar] === 1 : false;
            meta.currentDistCount = lastBar >= 0 ? DistCount[lastBar] : 0;
            return result;
        }

        function rebuild(bars) {
            len = bars.length;
            last_sell_bar = -9999;
            last_buy_bar = -9999;
            active_day1_bar = -1;
            active_day1_low = 0.0;
            active_day1_is_special = 0;
            da_tung_thung_day = 0;
            last_ftd_low = 0.0;
            in_trade_state = 0;
            lastBarValidDay1Idx = -1;
            lastBarValidPP1Idx = -1;
            epDay1Idx = -1;
            epPP1Idx = -1;

            for (let i = 0; i < len; i++) {
                const b = bars[i];
                O[i] = b.o;
                H[i] = b.h;
                L[i] = b.l;
                C[i] = b.c;
                V[i] = b.v;
                computeIndicatorsAt(i);
            }

            if (len === 0) return applyEpilogue();

            for (let i = 0; i < len - 1; i++) {
                stepFsmAt(i, false);
            }
            saveSnap(len - 1);
            stepFsmAt(len - 1, true);
            return applyEpilogue();
        }

        function appendBar(bar) {
            if (len >= cap) {
                throw new Error('FTD engine capacity exceeded');
            }
            // Commit previous last bar permanently (undo only the temporary end-of-chart epilogue)
            clearEpilogue();
            lastBarValidDay1Idx = -1;
            lastBarValidPP1Idx = -1;
            saveSnap(len);

            const idx = len;
            len += 1;
            O[idx] = bar.o;
            H[idx] = bar.h;
            L[idx] = bar.l;
            C[idx] = bar.c;
            V[idx] = bar.v;
            computeIndicatorsAt(idx);
            stepFsmAt(idx, true);
            return applyEpilogue();
        }

        function updateLastBar(bar) {
            if (len === 0) return applyEpilogue();
            clearLastBarSideEffects();
            restoreSnap(len - 1);

            const idx = len - 1;
            O[idx] = bar.o;
            H[idx] = bar.h;
            L[idx] = bar.l;
            C[idx] = bar.c;
            V[idx] = bar.v;
            computeIndicatorsAt(idx);
            stepFsmAt(idx, true);
            return applyEpilogue();
        }

        return {
            rebuild: rebuild,
            appendBar: appendBar,
            updateLastBar: updateLastBar
        };
    }

    const ftdEngine = createFTDEngine(MAX_BARS + 20);

    function computeFTDSignals(bars) {
        return ftdEngine.rebuild(bars);
    }

    /* ===================== STOCHASTIC CYCLE DIRECTOR + MA50 S/R ===================== */
    function createDirector() {
        return {
            phase: 'DOWNTREND',
            phaseBarsLeft: randInt(4, 8),
            rallyOutcome: null,
            rallyTriggerOffset: 4,
            tradeOutcome: null,
            tradeBarsToAct: 4,
            impulseBars: 6,
            sub: 'IMPULSE',
            subLen: 6,
            subBars: 0,
            legsLeft: 0,
            legBase: 0,
            legPeak: 0,
            shakeTarget: 0,
            baseRef: 0,
            kick: false,
            topBars: 0,
            topWarm: 4,
            baseVol: rand(10e6, 18e6),
            spec3Step: 0
        };
    }

    function pickRallyOutcome(prevClose) {
        const r = Math.random();
        if (prevClose < 10.0) {
            if (r < 0.14) return 'DAY1_FAIL_BREAK';
            if (r < 0.17) return 'DAY1_FAIL_TIMEOUT';
            if (r < 0.67) return 'FTD_WEAK';
            if (r < 0.79) return 'FTD_EARLY_STRONG';
            return 'FTD_STRONG';
        }
        if (prevClose > 45.0) {
            if (r < 0.40) return 'DAY1_FAIL_BREAK';
            if (r < 0.45) return 'DAY1_FAIL_TIMEOUT';
            if (r < 0.78) return 'FTD_WEAK';
            if (r < 0.86) return 'FTD_EARLY_STRONG';
            return 'FTD_STRONG';
        }
        if (r < 0.24) return 'DAY1_FAIL_BREAK';
        if (r < 0.28) return 'DAY1_FAIL_TIMEOUT';
        if (r < 0.72) return 'FTD_WEAK';
        if (r < 0.82) return 'FTD_EARLY_STRONG';
        return 'FTD_STRONG';
    }

    function pickTradeOutcome(wasStrong, prevClose) {
        let failProb = wasStrong ? 0.18 : 0.32;
        if (prevClose < 10.0) failProb *= 0.45;
        else if (prevClose > 45.0) failProb = Math.min(0.65, failProb + 0.25);
        return Math.random() < failProb ? 'FTD_FAIL' : 'UPTREND_TO_PP5';
    }

    function planNextCandle(bars, signals, dir) {
        const prev = bars[bars.length - 1];
        const prevIdx = bars.length - 1;
        const meta = signals.meta;
        const ma50 = signals.MA50[prevIdx];
        const maV20 = signals.MA_V20[prevIdx] || dir.baseVol;
        const baseVol = dir.baseVol;
        const volRef = 0.35 * maV20 + 0.65 * baseVol;
        const maxSurgeVol = Math.round(baseVol * 3.6);
        const surgeVol = function (prevMin, prevMax, maMin, maMax) {
            const raw = Math.max(prev.v * rand(prevMin, prevMax), maV20 * rand(maMin, maMax));
            if (raw <= maxSurgeVol) return Math.round(raw);
            // Keep strict > prev.v and > maV20 when needed for FTD/PP without exponential compounding
            const minRequired = Math.max(prev.v * 1.04, maV20 * 1.06);
            return Math.round(Math.min(Math.max(maxSurgeVol, minRequired), baseVol * 4.5));
        };
        const ceilP = calcCeilPrice(prev.c);
        const floorP = calcFloorPrice(prev.c);
        let limitMode = 0; // 1 = ceiling (+7%), -1 = floor (-7%), 0 = normal

        let open = clampToLimit(prev.c * (1 + rand(-0.008, 0.008)), floorP, ceilP);
        let close = open;
        let high = open;
        let low = open;
        let vol = Math.round(volRef * rand(0.60, 1.10));
        let guardLowFloor = floorP;
        let preserveUpperHalfClose = false;
        let isTightBase = false;

        // Detect near MA50 zone (hard resistance / support)
        const nearMA50 = Number.isFinite(ma50) && Math.abs(prev.c - ma50) / ma50 <= 0.020;
        const belowMA50 = Number.isFinite(ma50) && prev.c < ma50;

        if (!meta.inTrade) {
            // Case A: We have an active valid Day 1 and not yet broken
            if (meta.activeDay1Bar >= 0 && !meta.daTungThungDay) {
                const barsSinceD1 = (prevIdx + 1) - meta.activeDay1Bar;
                if (dir.phase !== 'RALLY_ATTEMPT') {
                    dir.phase = 'RALLY_ATTEMPT';
                    dir.rallyOutcome = pickRallyOutcome(prev.c);
                    if (dir.rallyOutcome === 'FTD_EARLY_STRONG') {
                        dir.rallyTriggerOffset = meta.activeDay1IsSpecial ? 1 : 2;
                    } else if (dir.rallyOutcome === 'FTD_WEAK' || dir.rallyOutcome === 'FTD_STRONG') {
                        dir.rallyTriggerOffset = meta.activeDay1IsSpecial ? randInt(2, 5) : randInt(3, 6);
                    } else if (dir.rallyOutcome === 'DAY1_FAIL_BREAK') {
                        dir.rallyTriggerOffset = randInt(1, 4);
                    } else {
                        // DAY1_FAIL_TIMEOUT: exceeds 24-bar (or 23-bar special) FTD window
                        dir.rallyTriggerOffset = 26;
                    }
                }

                const minSafeLow = roundPrice(meta.activeDay1Low * 1.003);

                if (dir.rallyOutcome === 'DAY1_FAIL_BREAK' && barsSinceD1 >= dir.rallyTriggerOffset) {
                    // Break below Day 1 low -> cancels blue arrow! (~14% floor -7% washout)
                    if (prev.c >= 7.5 && floorP < meta.activeDay1Low && Math.random() < 0.14) {
                        open = clampToLimit(prev.c * rand(0.988, 1.004), floorP, ceilP);
                        low = floorP;
                        close = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(0.996, 1.010)), floorP, ceilP);
                        vol = surgeVol(1.18, 1.48, 1.30, 1.85);
                        limitMode = -1;
                    } else {
                        const breakLow = clampToLimit(meta.activeDay1Low * rand(0.962, 0.992), floorP, ceilP);
                        low = breakLow;
                        close = clampToLimit(Math.min(meta.activeDay1Low * rand(0.970, 0.995), open * 0.982), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.016), floorP, ceilP);
                        vol = surgeVol(1.05, 1.28, 1.02, 1.38);
                    }
                    dir.phase = 'DOWNTREND';
                    dir.phaseBarsLeft = prev.c > 35 ? randInt(5, 9) : randInt(3, 6);
                } else if (dir.rallyOutcome === 'FTD_EARLY_STRONG' && barsSinceD1 === dir.rallyTriggerOffset) {
                    // Early FTD (Day 3): +3.2% to +7% ceiling (~20% ceiling), Vol > prev & > MA_V20 -> Violet
                    guardLowFloor = minSafeLow;
                    preserveUpperHalfClose = true;
                    if (Math.random() < 0.20) {
                        open = clampToLimit(prev.c * rand(1.000, 1.016), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.993, 1.005))), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        vol = surgeVol(1.22, 1.55, 1.40, 1.95);
                        limitMode = 1;
                    } else {
                        close = clampToLimit(prev.c * rand(1.032, 1.052), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.992, 1.004))), floorP, ceilP);
                        high = clampToLimit(close * rand(1.003, 1.012), floorP, ceilP);
                        vol = surgeVol(1.15, 1.42, 1.30, 1.72);
                    }
                } else if (dir.rallyOutcome === 'FTD_STRONG' && barsSinceD1 >= dir.rallyTriggerOffset) {
                    // Standard Strong FTD (Violet if day1Bounce >= 2.0%), ~16% ceiling (+7%)
                    guardLowFloor = minSafeLow;
                    preserveUpperHalfClose = true;
                    if (Math.random() < 0.16) {
                        open = clampToLimit(prev.c * rand(0.998, 1.014), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.993, 1.004))), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        vol = surgeVol(1.20, 1.52, 1.38, 1.90);
                        limitMode = 1;
                    } else {
                        close = clampToLimit(prev.c * rand(1.024, 1.050), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.992, 1.004))), floorP, ceilP);
                        high = clampToLimit(close * rand(1.003, 1.010), floorP, ceilP);
                        if (close <= (high + low) / 2) high = clampToLimit(close * 1.003, floorP, ceilP);
                        vol = surgeVol(1.14, 1.38, 1.28, 1.65);
                    }
                } else if (dir.rallyOutcome === 'FTD_WEAK' && barsSinceD1 >= dir.rallyTriggerOffset) {
                    // Standard Weak FTD (Green): >= 1.5% & V > prevV & V > MA_V20, strictly guarded against Violet upgrade
                    guardLowFloor = minSafeLow;
                    const canLowVolStrongPrice = Math.max(prev.v, maV20) < maV20 * 1.16;
                    if (canLowVolStrongPrice && Math.random() < 0.35) {
                        // Price >= +2.0% but Volume < 1.25 * MA_V20 -> VolThrust = 0 -> guaranteed FTD Green
                        close = clampToLimit(prev.c * rand(1.020, 1.032), floorP, ceilP);
                        const minV = Math.max(prev.v * 1.04, maV20 * 1.05);
                        const maxV = Math.max(minV, Math.floor(maV20 * 1.22));
                        vol = Math.round(rand(minV, maxV));
                    } else {
                        // Price strictly in [1.5%, 2.0%) -> PriceThrust = 0 -> guaranteed FTD Green
                        let weakClose = clampToLimit(prev.c * rand(1.0155, 1.0194), floorP, ceilP);
                        if (weakClose >= prev.c * 1.02 && roundPrice(weakClose - 0.05) >= prev.c * 1.015) {
                            weakClose = roundPrice(weakClose - 0.05);
                        }
                        close = weakClose;
                        vol = Math.round(Math.max(prev.v * rand(1.05, 1.18), maV20 * rand(1.06, 1.20)));
                    }
                    low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.992, 1.003))), floorP, ceilP);
                    high = clampToLimit(close * rand(1.005, 1.016), floorP, ceilP);
                    // Extra guard if 0.05 step rounding pushed close >= 2.0% with high prev.v: upper wick keeps PriceThrust=0
                    if (close >= prev.c * 1.02 && vol >= maV20 * 1.23) {
                        high = clampToLimit(Math.max(high, 2 * close - low + 0.05), floorP, ceilP);
                    }
                } else {
                    // Intermediate rally attempt / timeout box: 55% tight dry-up base, 45% shakeout swing (no accidental FTD)
                    guardLowFloor = minSafeLow;
                    const tightRoll = dir.rallyOutcome === 'DAY1_FAIL_TIMEOUT' ? 0.50 : 0.55;
                    if (Math.random() < tightRoll) {
                        isTightBase = true;
                        const pct = rand(-0.010, 0.010);
                        close = clampToLimit(Math.max(minSafeLow * 1.004, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, close) * rand(0.991, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.010), floorP, ceilP);
                        vol = Math.round(Math.min(maV20 * rand(0.50, 0.80), baseVol * rand(0.45, 0.78)));
                    } else {
                        const upBias = Math.random() < 0.52;
                        let pct = upBias ? rand(0.011, 0.026) : rand(-0.026, -0.011);
                        if (nearMA50) {
                            if (belowMA50 && Math.random() < 0.55) {
                                pct = rand(-0.028, -0.012);
                            } else if (!belowMA50 && Math.random() < 0.55) {
                                pct = rand(0.012, 0.026);
                            }
                        }
                        close = clampToLimit(Math.max(minSafeLow * 1.005, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, close) * rand(0.986, 0.996)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.006, 1.016), floorP, ceilP);
                        if (close >= prev.c * 1.012) {
                            // Keep vol strictly below prev.v and MA_V20 so FTD_Candle stays false
                            vol = Math.round(Math.min(prev.v * rand(0.68, 0.90), maV20 * rand(0.58, 0.85), baseVol * rand(0.58, 0.95)));
                        } else {
                            vol = Math.round(volRef * rand(0.55, 0.95));
                        }
                    }
                }
            } else {
                // Case B: No valid Day 1 -> Downtrend until creating a fresh Day 1
                if (dir.phase !== 'DOWNTREND' && dir.phase !== 'DAY1_SPEC2' && dir.phase !== 'DAY1_SPEC3') {
                    dir.phase = 'DOWNTREND';
                    dir.phaseBarsLeft = prev.c > 35 ? randInt(6, 10) : randInt(4, 7);
                }

                if (dir.phase === 'DAY1_SPEC2') {
                    // Second bar of 2-bar special Day 1: bounce >= 2.0% from prev.l
                    low = clampToLimit(prev.l * rand(1.002, 1.012), floorP, ceilP);
                    close = clampToLimit(Math.max(prev.c * 1.016, prev.l * rand(1.024, 1.045)), floorP, ceilP);
                    high = clampToLimit(close * rand(1.004, 1.015), floorP, ceilP);
                    vol = Math.round(volRef * rand(0.85, 1.28));
                    dir.phase = 'RALLY_ATTEMPT';
                } else if (dir.phase === 'DAY1_SPEC3') {
                    dir.spec3Step++;
                    if (dir.spec3Step === 1) {
                        // Middle bar: holds above prev.l, tight pause
                        isTightBase = true;
                        low = clampToLimit(prev.l * rand(1.002, 1.010), floorP, ceilP);
                        close = clampToLimit(prev.c * rand(0.990, 1.006), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.004, 1.012), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.52, 0.85));
                    } else {
                        // Bar 3: bounces >= 2.0% from L[i-2]
                        const baseL = bars[prevIdx - 1].l;
                        low = clampToLimit(baseL * rand(1.003, 1.014), floorP, ceilP);
                        close = clampToLimit(Math.max(prev.c * 1.015, baseL * rand(1.024, 1.045)), floorP, ceilP);
                        high = clampToLimit(close * rand(1.004, 1.015), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.85, 1.28));
                        dir.phase = 'RALLY_ATTEMPT';
                        dir.spec3Step = 0;
                    }
                } else if (dir.phaseBarsLeft > 0) {
                    dir.phaseBarsLeft--;
                    // Downtrend bar: realistic drops (-4.2%..-1.0%), ~9% floor -7%, occasional pause/bounce
                    const dtRoll = Math.random();
                    let pct = dtRoll < 0.18
                        ? rand(0.010, 0.028)
                        : (dtRoll < 0.34 ? rand(-0.010, 0.004) : rand(-0.042, -0.012));
                    let floorHit = false;
                    if (dtRoll >= 0.18 && dtRoll < 0.34) isTightBase = true;
                    if (prev.c < 7.5) {
                        dir.phaseBarsLeft = 0; // force bottoming near low boundary
                        pct = rand(-0.018, -0.006);
                    } else if (nearMA50 && !belowMA50) {
                        if (Math.random() < 0.55) {
                            if (prev.c >= 8.0 && Math.random() < 0.18) {
                                floorHit = true;
                            } else {
                                pct = rand(-0.044, -0.018);
                                vol = Math.round(volRef * rand(1.05, 1.45));
                                isTightBase = false;
                            }
                        } else {
                            dir.phaseBarsLeft = 0;
                        }
                    } else if (prev.c >= 8.0 && pct < -0.012 && Math.random() < 0.09) {
                        floorHit = true;
                    }

                    if (floorHit) {
                        isTightBase = false;
                        open = clampToLimit(prev.c * rand(0.985, 1.005), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(0.996, 1.012)), floorP, ceilP);
                        vol = surgeVol(1.12, 1.42, 1.25, 1.75);
                        limitMode = -1;
                    } else if (isTightBase) {
                        close = clampToLimit(prev.c * (1 + pct), floorP, ceilP);
                        low = clampToLimit(Math.min(open, close) * rand(0.992, 0.998), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.010), floorP, ceilP);
                        vol = Math.round(baseVol * rand(0.48, 0.80));
                    } else {
                        close = clampToLimit(prev.c * (1 + pct), floorP, ceilP);
                        low = clampToLimit(Math.min(open, close) * rand(0.986, 0.996), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.016), floorP, ceilP);
                        vol = Math.round(volRef * (pct < 0 ? rand(0.70, 1.20) : rand(0.55, 0.92)));
                    }
                } else {
                    // Create a fresh Day 1 at a new 30-bar / post-sell low!
                    let refLow = prev.l;
                    const startLook = (meta.lastSellBar >= 0 && (prevIdx + 1 - meta.lastSellBar < 30))
                        ? meta.lastSellBar
                        : Math.max(0, prevIdx - 28);
                    for (let k = startLook; k <= prevIdx; k++) {
                        if (bars[k].l < refLow) refLow = bars[k].l;
                    }
                    const newLow = clampToLimit(Math.min(refLow * rand(0.972, 0.993), prev.c * rand(0.955, 0.986)), floorP, ceilP);
                    const patternRoll = Math.random();
                    if (patternRoll < 0.62) {
                        // Single-bar Day 1 (std_d1): balanced bounce (~55% >= 2.0%, ~45% 1.55%..1.95%, ~6% reversal to ceiling)
                        low = newLow;
                        const bRoll = Math.random();
                        const bouncePct = bRoll < 0.06
                            ? rand(0.055, 0.085)
                            : (bRoll < 0.55 ? rand(0.021, 0.042) : rand(0.0155, 0.0195));
                        close = clampToLimit(low * (1 + bouncePct), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.012), floorP, ceilP);
                        if (close === ceilP) {
                            high = ceilP;
                            limitMode = 1;
                        }
                        vol = Math.round(volRef * (limitMode === 1 ? rand(1.30, 1.80) : rand(0.80, 1.30)));
                    } else if (patternRoll < 0.85) {
                        // Start 2-bar spec_2: weak red bar at bottom
                        low = newLow;
                        high = clampToLimit(Math.max(open, prev.c * rand(1.005, 1.015)), floorP, ceilP);
                        close = clampToLimit(low + (high - low) * rand(0.10, 0.35), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.80, 1.18));
                        dir.phase = 'DAY1_SPEC2';
                    } else {
                        // Start 3-bar spec_3: weak red bar at bottom
                        low = newLow;
                        high = clampToLimit(Math.max(open, prev.c * rand(1.005, 1.015)), floorP, ceilP);
                        close = clampToLimit(low + (high - low) * rand(0.10, 0.35), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.80, 1.18));
                        dir.phase = 'DAY1_SPEC3';
                        dir.spec3Step = 0;
                    }
                }
            }
        } else {
            // IN TRADE: 2-phase Uptrend (IMPULSE with tight pause bases -> DISTRIBUTION) OR Early FTD Failure
            const barsInTrade = (prevIdx + 1) - meta.lastBuyBar;
            if (dir.phase !== 'IN_TRADE') {
                dir.phase = 'IN_TRADE';
                dir.tradeOutcome = pickTradeOutcome(meta.lastBuyWasStrong, prev.c);
                if (dir.tradeOutcome === 'FTD_FAIL') {
                    dir.impulseBars = 0;
                    dir.tradeBarsToAct = randInt(2, 5);
                } else {
                    dir.impulseBars = prev.c < 12.0
                        ? randInt(8, 13)
                        : (prev.c > 42.0 ? randInt(4, 7) : randInt(6, 11));
                    dir.tradeBarsToAct = dir.impulseBars + 1;
                    // Multi-leg uptrend: IMPULSE -> SHAKE -> BASE(test) -> KICK/IMPULSE ... -> TOP
                    dir.sub = 'IMPULSE';
                    dir.subLen = dir.impulseBars;
                    dir.subBars = 0;
                    dir.legsLeft = prev.c < 12.0
                        ? randInt(1, 2)
                        : (prev.c > 42.0 ? (Math.random() < 0.6 ? 0 : 1) : (Math.random() < 0.15 ? 0 : randInt(1, 2)));
                    dir.legBase = prev.c;
                    dir.legPeak = prev.c;
                    dir.kick = false;
                    dir.topBars = 0;
                    dir.topWarm = randInt(4, 8);
                }
            }

            const isUp = dir.tradeOutcome === 'UPTREND_TO_PP5';
            let kickBar = false;
            if (isUp) {
                if (prev.c > dir.legPeak) dir.legPeak = prev.c;
                if (dir.sub !== 'TOP' && dir.subBars >= dir.subLen) {
                    if (dir.sub === 'IMPULSE') {
                        if (dir.legsLeft > 0) {
                            dir.legsLeft--;
                            dir.sub = 'SHAKE';
                            dir.subLen = randInt(2, 4);
                        } else {
                            dir.sub = 'TOP';
                            dir.topBars = 0;
                            dir.topWarm = randInt(4, 8);
                        }
                    } else if (dir.sub === 'SHAKE') {
                        dir.sub = 'BASE';
                        dir.subLen = randInt(3, 6);
                    } else {
                        dir.sub = 'IMPULSE';
                        dir.subLen = randInt(4, 8);
                        dir.legBase = prev.c;
                        dir.legPeak = prev.c;
                        dir.kick = true;
                    }
                    dir.subBars = 0;
                }
                dir.subBars++;
                if (dir.sub === 'TOP') dir.topBars++;
                if (dir.kick) {
                    kickBar = true;
                    dir.kick = false;
                }
            }
            const inImpulse = isUp && dir.sub === 'IMPULSE' && !kickBar;
            const inShake = isUp && dir.sub === 'SHAKE';
            const inBase = isUp && dir.sub === 'BASE';
            const inTop = isUp && dir.sub === 'TOP';

            if (dir.tradeOutcome === 'FTD_FAIL' && barsInTrade >= dir.tradeBarsToAct && prev.c > meta.lastFtdLow * 1.035) {
                // Gradual fade toward lastFtdLow instead of a single-bar collapse
                close = clampToLimit(Math.max(meta.lastFtdLow * 1.006, prev.c * (1 - rand(0.012, 0.030))), floorP, ceilP);
                low = clampToLimit(Math.min(open, close) * rand(0.988, 0.996), floorP, ceilP);
                high = clampToLimit(Math.max(open, close) * rand(1.004, 1.012), floorP, ceilP);
                vol = Math.round(volRef * rand(0.85, 1.25));
            } else if (dir.tradeOutcome === 'FTD_FAIL' && barsInTrade >= dir.tradeBarsToAct) {
                // FTD fails: close drops below lastFtdLow or activeDay1Low -> Red arrow! (~18% floor -7% crash)
                if (prev.c >= 8.0 && floorP < meta.lastFtdLow && Math.random() < 0.26) {
                    open = clampToLimit(prev.c * rand(0.988, 1.005), floorP, ceilP);
                    close = floorP;
                    low = floorP;
                    high = clampToLimit(Math.max(open, prev.c * rand(0.998, 1.012)), floorP, ceilP);
                    vol = surgeVol(1.18, 1.48, 1.30, 1.85);
                    limitMode = -1;
                } else {
                    const targetBreak = Math.min(meta.lastFtdLow, prev.c) * rand(0.960, 0.992);
                    close = clampToLimit(Math.min(meta.lastFtdLow * 0.990, targetBreak), floorP, ceilP);
                    low = clampToLimit(close * rand(0.986, 0.997), floorP, ceilP);
                    high = clampToLimit(Math.max(open, prev.c * rand(1.003, 1.014)), floorP, ceilP);
                    vol = surgeVol(1.08, 1.32, 1.12, 1.48);
                }
                dir.phase = 'DOWNTREND';
                dir.phaseBarsLeft = prev.c > 35 ? randInt(6, 9) : randInt(4, 7);
            } else {
                // Normal uptrend & distribution cycle
                const distCount = meta.currentDistCount;
                const distProb = isUp ? (prev.c > 42.0 ? 0.46 : 0.36) : (prev.c > 42.0 ? 0.56 : 0.44);
                let wantDist;
                if (isUp) {
                    wantDist = inTop && dir.topBars > dir.topWarm && (
                        Math.random() < distProb ||
                        (distCount >= 1 && Math.random() < 0.26)
                    );
                } else {
                    wantDist = (barsInTrade >= 2) && (
                        (barsInTrade >= dir.tradeBarsToAct && Math.random() < distProb) ||
                        (distCount >= 1 && Math.random() < 0.38)
                    );
                }

                // Check MA50 interaction while in trade (disabled during kick/shake/base: shake target already respects MA50 support)
                let ma50Action = 'NONE';
                if (nearMA50 && !kickBar && !inShake && !inBase) {
                    if (belowMA50) {
                        ma50Action = Math.random() < (inImpulse ? 0.22 : 0.55) ? 'REJECT_MA50' : 'BREAK_ABOVE_MA50';
                    } else {
                        ma50Action = Math.random() < (inImpulse ? 0.90 : 0.45) ? 'BOUNCE_MA50' : 'BREAK_BELOW_MA50';
                    }
                }

                const safeFloor = roundPrice(Math.max(meta.activeDay1Low, meta.lastFtdLow) * 1.006);
                if (dir.tradeOutcome !== 'FTD_FAIL' && distCount < 4) {
                    guardLowFloor = safeFloor;
                }

                if (ma50Action === 'BREAK_ABOVE_MA50') {
                    // Breakout above MA50 resistance! (~16% ceiling +7%)
                    if (prev.c < 65 && Math.random() < 0.16) {
                        open = clampToLimit(prev.c * rand(0.998, 1.014), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * 0.993)), floorP, ceilP);
                        vol = surgeVol(1.15, 1.45, 1.30, 1.80);
                        limitMode = 1;
                    } else {
                        close = clampToLimit(Math.max(ma50 * rand(1.014, 1.036), prev.c * rand(1.018, 1.044)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * 0.993)), floorP, ceilP);
                        high = clampToLimit(close * rand(1.004, 1.014), floorP, ceilP);
                        vol = Math.round(volRef * rand(1.05, 1.48));
                    }
                } else if (ma50Action === 'REJECT_MA50') {
                    // Rejected at MA50 resistance -> creates a distribution day
                    high = clampToLimit(ma50 * rand(1.002, 1.012), floorP, ceilP);
                    close = clampToLimit(Math.max(safeFloor, prev.c * rand(0.968, 0.992)), floorP, ceilP);
                    low = clampToLimit(Math.min(close, open) * rand(0.988, 0.997), floorP, ceilP);
                    vol = surgeVol(1.05, 1.25, 1.00, 1.32);
                } else if (ma50Action === 'BOUNCE_MA50') {
                    // Bounced cleanly off MA50 support
                    low = clampToLimit(Math.max(safeFloor, ma50 * rand(0.993, 1.004)), floorP, ceilP);
                    close = clampToLimit(Math.max(prev.c * rand(1.014, 1.038), ma50 * 1.016), floorP, ceilP);
                    high = clampToLimit(close * rand(1.004, 1.014), floorP, ceilP);
                    vol = Math.round(volRef * rand(0.90, 1.35));
                } else if (ma50Action === 'BREAK_BELOW_MA50') {
                    // Sliced down through MA50 support (~14% floor -7%)
                    if (prev.c >= 8.0 && Math.random() < 0.14) {
                        open = clampToLimit(prev.c * rand(0.988, 1.004), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, ma50 * 1.005, prev.c * 1.003), floorP, ceilP);
                        vol = surgeVol(1.15, 1.45, 1.30, 1.80);
                        limitMode = -1;
                    } else {
                        close = clampToLimit(ma50 * rand(0.964, 0.988), floorP, ceilP);
                        low = clampToLimit(close * rand(0.988, 0.997), floorP, ceilP);
                        high = clampToLimit(Math.max(open, ma50 * 1.006), floorP, ceilP);
                        vol = surgeVol(1.06, 1.30, 1.10, 1.45);
                    }
                } else if (wantDist) {
                    // Distribution day (CondPP1: C < prevC * 0.998 AND V > prevV); ~8% floor -7% dump
                    const canFloorDist = prev.c >= 8.0 && (
                        dir.tradeOutcome === 'FTD_FAIL' || distCount >= 4 || floorP >= safeFloor
                    );
                    if (canFloorDist && Math.random() < 0.11) {
                        open = clampToLimit(prev.c * rand(0.988, 1.006), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(1.002, 1.014)), floorP, ceilP);
                        vol = surgeVol(1.15, 1.45, 1.30, 1.80);
                        limitMode = -1;
                    } else {
                        const mildDist = isUp && Math.random() < 0.70;
                        close = clampToLimit(prev.c * (mildDist ? rand(0.980, 0.997) : rand(0.964, 0.992)), floorP, ceilP);
                        if (dir.tradeOutcome !== 'FTD_FAIL' && distCount < 4 && close < safeFloor) {
                            close = clampToLimit(Math.max(safeFloor, prev.c * 0.994), floorP, ceilP);
                        }
                        low = clampToLimit(Math.min(open, close) * rand(0.988, 0.997), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.016), floorP, ceilP);
                        vol = surgeVol(1.05, 1.28, 0.98, 1.38);
                    }
                } else if (kickBar) {
                    // KICK: breakout bar out of the short base (+2.0%..+4.2%) with expanding volume
                    close = clampToLimit(Math.max(safeFloor, prev.c * rand(1.020, 1.042)), floorP, ceilP);
                    low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, prev.c * rand(0.994, 1.004))), floorP, ceilP);
                    high = clampToLimit(close * rand(1.004, 1.012), floorP, ceilP);
                    vol = Math.round(Math.min(volRef * rand(1.15, 1.60), maxSurgeVol));
                } else if (inShake) {
                    // SHAKE: 2-4 bar washout toward 30-50% retrace of the last leg (min 3%), holding MA50 support
                    if (dir.subBars === 1) {
                        const depth = Math.min(Math.max((dir.legPeak - dir.legBase) * rand(0.30, 0.50), dir.legPeak * 0.03), dir.legPeak * 0.12);
                        let tgt = dir.legPeak - depth;
                        if (Number.isFinite(ma50) && prev.c > ma50) tgt = Math.max(tgt, ma50 * 1.003);
                        dir.shakeTarget = Math.max(tgt, safeFloor * 1.01);
                    }
                    const remainPct = Math.max(0, (prev.c - dir.shakeTarget) / prev.c);
                    let pct;
                    if (remainPct < 0.004) {
                        pct = -rand(0.000, 0.008);
                    } else if (dir.subBars >= dir.subLen) {
                        pct = -Math.min(remainPct, 0.05);
                    } else {
                        pct = -Math.min(remainPct, rand(0.012, 0.030));
                    }
                    close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                    low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.988, 0.996)), floorP, ceilP);
                    high = clampToLimit(Math.max(open, close) * rand(1.004, 1.012), floorP, ceilP);
                    if (dir.subBars === 1 && Math.random() < 0.35) {
                        vol = Math.round(Math.min(Math.max(prev.v * rand(1.03, 1.18), maV20 * rand(0.98, 1.08)), maxSurgeVol));
                    } else {
                        vol = Math.round(Math.min(prev.v * rand(0.68, 0.94), baseVol * rand(0.55, 0.95)));
                    }
                } else if (inBase) {
                    if (dir.subBars === 1) {
                        // Test bar: hammer with dry volume
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + rand(-0.004, 0.012))), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.002, 1.006), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.972, 0.988)), floorP, ceilP);
                        vol = Math.round(Math.min(prev.v * rand(0.62, 0.92), baseVol * rand(0.50, 0.85)));
                        dir.baseRef = close;
                    } else {
                        // Tight base around the test close
                        isTightBase = true;
                        const dev = (dir.baseRef - prev.c) / prev.c;
                        const pct = Math.max(-0.010, Math.min(0.010, rand(-0.008, 0.008) + dev * 0.4));
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.992, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.010), floorP, ceilP);
                        vol = Math.round(Math.min(prev.v * rand(0.72, 0.97), baseVol * rand(0.45, 0.80)));
                    }
                } else if (inImpulse) {
                    // Phase 1 (IMPULSE): 7% ceiling, 43% trend up (+1.2%..+3.8%), 28% tight pause base, 22% low-vol pullback
                    const roll = Math.random();
                    if (prev.c < 65 && roll < 0.07) {
                        open = clampToLimit(prev.c * rand(0.996, 1.015), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, prev.c * rand(0.992, 1.004))), floorP, ceilP);
                        vol = surgeVol(1.12, 1.40, 1.25, 1.75);
                        limitMode = 1;
                    } else if (roll < 0.35) {
                        // Tight pause base (VCP dry-up: -0.8%..+1.0%, low vol < prev.v to avoid premature PP)
                        isTightBase = true;
                        const pct = rand(-0.008, 0.010);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.992, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.010), floorP, ceilP);
                        vol = Math.round(Math.min(prev.v * rand(0.60, 0.88), baseVol * rand(0.48, 0.82)));
                    } else if (roll < 0.57) {
                        // Healthy low-vol shakeout pullback (vol < prev.v so it won't prematurely count as PP)
                        const pct = rand(-0.025, -0.008);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.988, 0.996)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.015), floorP, ceilP);
                        vol = Math.round(Math.min(prev.v * rand(0.62, 0.86), baseVol * rand(0.52, 0.90)));
                    } else {
                        // Steady HOSE uptrend bar
                        const pct = rand(0.012, 0.038);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.988, 0.997)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.015), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.80, 1.28));
                    }
                } else {
                    // Phase 2 (DISTRIBUTION TOP): 4% blow-off ceiling, 30% tight top chop, 42% bull-trap bounce, 24% low-vol dip
                    const roll = Math.random();
                    if (prev.c < 60 && roll < 0.04) {
                        open = clampToLimit(prev.c * rand(0.996, 1.014), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, prev.c * rand(0.992, 1.004))), floorP, ceilP);
                        vol = surgeVol(1.10, 1.38, 1.22, 1.70);
                        limitMode = 1;
                    } else if (roll < 0.34) {
                        isTightBase = true;
                        const pct = rand(-0.009, 0.009);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.992, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.010), floorP, ceilP);
                        vol = Math.round(Math.min(prev.v * rand(0.65, 0.90), baseVol * rand(0.55, 0.92)));
                    } else if (roll < 0.76) {
                        const pct = rand(0.012, 0.036);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.988, 0.996)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.016), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.75, 1.22));
                    } else {
                        const pct = rand(-0.024, -0.009);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor * 0.998, Math.min(open, close) * rand(0.988, 0.996)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.005, 1.016), floorP, ceilP);
                        vol = Math.round(Math.min(prev.v * rand(0.65, 0.88), baseVol * rand(0.55, 0.92)));
                    }
                }
            }
        }

        // Enforce OHLC consistency within HOSE +-7% daily limits (preserve tight base contraction)
        open = clampToLimit(open, floorP, ceilP);
        close = clampToLimit(close, floorP, ceilP);
        high = clampToLimit(Math.max(high, open, close), floorP, ceilP);
        low = clampToLimit(Math.min(low, open, close), floorP, ceilP);

        const absCloseMovePct = Math.abs(close - prev.c) / prev.c;
        const minIntradaySpan = Math.max(0.15, prev.c * 0.018);
        if (limitMode === 0 && !isTightBase && absCloseMovePct >= 0.012 && (high - low) < minIntradaySpan) {
            const need = minIntradaySpan - (high - low);
            const lowFloor = Math.max(floorP, guardLowFloor);
            const targetLow = clampToLimit(Math.max(lowFloor, low - need * 0.5), floorP, ceilP);
            low = Math.min(low, targetLow);
            let targetHigh = clampToLimit(high + (minIntradaySpan - (high - low)), floorP, ceilP);
            if (preserveUpperHalfClose && targetHigh >= 2 * close - low) {
                targetHigh = clampToLimit(Math.max(high, 2 * close - low - 0.05), floorP, ceilP);
            }
            high = Math.max(high, targetHigh);
        }

        vol = Math.max(500000, Math.round(vol));

        return {
            o: open,
            h: high,
            l: low,
            c: close,
            v: vol,
            floorP: floorP,
            ceilP: ceilP,
            limitMode: limitMode
        };
    }

    function generateWarmupHistory() {
        const dir = createDirector();
        // Start price strictly in 10..20
        const startPrice = roundPrice(rand(12.0, 18.0));
        const bars = [];
        let p = startPrice;
        let v = Math.round(dir.baseVol * rand(0.8, 1.2));

        // First 5 bars seed
        for (let i = 0; i < 5; i++) {
            const o = p;
            const c = roundPrice(p * (1 + rand(-0.015, 0.015)));
            const h = roundPrice(Math.max(o, c) * rand(1.003, 1.012));
            const l = roundPrice(Math.min(o, c) * rand(0.988, 0.997));
            v = Math.round(dir.baseVol * rand(0.7, 1.3));
            bars.push({ o: o, h: h, l: l, c: c, v: v });
            p = c;
        }

        // Remaining warmup bars guided by FTD director (incremental O(1) per bar)
        let sig = ftdEngine.rebuild(bars);
        for (let i = 5; i < WARMUP_BARS; i++) {
            const nextBar = planNextCandle(bars, sig, dir);
            bars.push(nextBar);
            sig = ftdEngine.appendBar(nextBar);
        }

        // Normalize all warmup bars so the last bar's price is strictly in [10.00, 20.00]
        const lastClose = bars[bars.length - 1].c;
        if (lastClose < 10.0 || lastClose > 20.0) {
            const targetStart = rand(11.5, 18.5);
            const scale = targetStart / lastClose;
            for (let i = 0; i < bars.length; i++) {
                bars[i].o = roundPrice(bars[i].o * scale);
                bars[i].h = roundPrice(bars[i].h * scale);
                bars[i].l = roundPrice(bars[i].l * scale);
                bars[i].c = roundPrice(bars[i].c * scale);
                if (i > 0) {
                    const fP = calcFloorPrice(bars[i - 1].c);
                    const cP = calcCeilPrice(bars[i - 1].c);
                    bars[i].o = clampToLimit(bars[i].o, fP, cP);
                    bars[i].c = clampToLimit(bars[i].c, fP, cP);
                    bars[i].h = clampToLimit(Math.max(bars[i].h, bars[i].o, bars[i].c), fP, cP);
                    bars[i].l = clampToLimit(Math.min(bars[i].l, bars[i].o, bars[i].c), fP, cP);
                } else {
                    bars[i].h = roundPrice(Math.max(bars[i].h, bars[i].o, bars[i].c));
                    bars[i].l = roundPrice(Math.min(bars[i].l, bars[i].o, bars[i].c));
                }
            }
            sig = ftdEngine.rebuild(bars);
        }

        state.director = dir;
        state.bars = bars;
        state.signals = sig;
    }

    /* ===================== LIVE CANDLE SIMULATION ===================== */
    function startNewLiveCandle() {
        const target = planNextCandle(state.bars, state.signals, state.director);
        state.livePlan = target;
        state.tickInCandle = 0;

        const liveBar = {
            o: target.o,
            h: target.o,
            l: target.o,
            c: target.o,
            v: Math.max(100000, Math.round(target.v * 0.02))
        };
        state.bars.push(liveBar);
        // Keep internal buffer bounded to MAX_BARS (enough for all indicators + FSM history, while chart renders max 50)
        if (state.bars.length > MAX_BARS) {
            state.bars.shift();
            state.signals = ftdEngine.rebuild(state.bars);
        } else {
            state.signals = ftdEngine.appendBar(liveBar);
        }
    }

    function stepLiveCandle() {
        if (!state.running || state.bars.length === 0) return;

        state.tickInCandle++;
        const bar = state.bars[state.bars.length - 1];
        const plan = state.livePlan;
        const progress = Math.min(1, state.tickInCandle / TICKS_PER_CANDLE);

        if (state.tickInCandle >= TICKS_PER_CANDLE) {
            // Lock final OHLCV on candle close & advance T+2 -> T+1 -> T0 settlement
            bar.h = clampToLimit(Math.max(bar.h, plan.h, plan.c), plan.floorP, plan.ceilP);
            bar.l = clampToLimit(Math.min(bar.l, plan.l, plan.c), plan.floorP, plan.ceilP);
            bar.c = plan.c;
            bar.v = plan.v;
            state.signals = ftdEngine.updateLastBar(bar);
            advanceSettlement();
            startNewLiveCandle();
            updateAccountUI();
        } else {
            // Fast, high-energy random walk guided toward target path within HOSE +-7% limits
            let waypoint = plan.c;
            if (progress < 0.26) {
                waypoint = (plan.c >= plan.o) ? plan.l : plan.h;
            } else if (progress < 0.66) {
                waypoint = (plan.c >= plan.o) ? plan.h : plan.l;
            }
            const prevLiveC = bar.c;
            const range = Math.max(0.10, plan.h - plan.l);
            let pull;
            let jitter;
            if (progress >= 0.75) {
                if (plan.limitMode !== 0) {
                    // Ceiling (+7%) / Floor (-7%) lock-in push near close
                    pull = (plan.c - bar.c) * rand(0.28, 0.52);
                    jitter = rand(-0.10, 0.10) * range * (1 - progress);
                } else {
                    pull = (plan.c - bar.c) * rand(0.22, 0.42);
                    jitter = rand(-0.18, 0.18) * range * (1 - progress * 0.75);
                }
            } else {
                pull = (waypoint - bar.c) * rand(0.16, 0.34);
                jitter = rand(-0.26, 0.26) * range * (1 - progress * 0.55);
            }

            const minBound = Math.max(plan.floorP, plan.l * 0.996);
            const maxBound = Math.min(plan.ceilP, plan.h * 1.004);
            let nextC = clampToLimit(bar.c + pull + jitter, plan.floorP, plan.ceilP);
            nextC = clampToLimit(Math.max(minBound, Math.min(maxBound, nextC)), plan.floorP, plan.ceilP);

            bar.c = nextC;
            if (nextC > bar.h) bar.h = nextC;
            if (nextC < bar.l) bar.l = nextC;

            const remainingTicks = Math.max(1, TICKS_PER_CANDLE - state.tickInCandle);
            const remainingVol = Math.max(0, plan.v - bar.v);
            const baseVolStep = remainingVol / remainingTicks;
            const priceJumpBoost = (Math.abs(nextC - prevLiveC) >= 0.10 || plan.limitMode !== 0)
                ? rand(1.15, 1.65)
                : 1.0;
            const volStep = baseVolStep * rand(0.55, 1.85) * priceJumpBoost;
            bar.v = Math.min(plan.v, Math.round(bar.v + volStep));

            state.signals = ftdEngine.updateLastBar(bar);
            updateSettlementUI();
        }

        updateStatusPills();
        if (!panelStock.hidden && !document.hidden) {
            renderChart();
        }
    }

    /* ===================== CHART RENDERING (MAX 50 BARS, FIXED, NO PAN) ===================== */
    function resizeCanvas() {
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(rect.width * dpr);
        const h = Math.round(rect.height * dpr);
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { w: rect.width, h: rect.height };
    }

    function drawArrow(x, y, isUp, color, halfW) {
        const hw = halfW || 5.5;
        const stem = hw * 0.4;
        const headH = Math.max(5, hw * 1.27);
        const totalH = headH * 2;
        ctx.fillStyle = color;
        ctx.beginPath();
        if (isUp) {
            // Up arrow pointing to (x, y)
            ctx.moveTo(x, y);
            ctx.lineTo(x - hw, y + headH);
            ctx.lineTo(x - stem, y + headH);
            ctx.lineTo(x - stem, y + totalH);
            ctx.lineTo(x + stem, y + totalH);
            ctx.lineTo(x + stem, y + headH);
            ctx.lineTo(x + hw, y + headH);
        } else {
            // Down arrow pointing to (x, y)
            ctx.moveTo(x, y);
            ctx.lineTo(x - hw, y - headH);
            ctx.lineTo(x - stem, y - headH);
            ctx.lineTo(x - stem, y - totalH);
            ctx.lineTo(x + stem, y - totalH);
            ctx.lineTo(x + stem, y - headH);
            ctx.lineTo(x + hw, y - headH);
        }
        ctx.closePath();
        ctx.fill();
    }

    function drawAxisTag(x, y, w, text, bgColor, textColor, minY, maxY) {
        const h = 18;
        let cy = y;
        if (typeof minY === 'number' && cy < minY + h / 2) cy = minY + h / 2;
        if (typeof maxY === 'number' && cy > maxY - h / 2) cy = maxY - h / 2;
        ctx.fillStyle = bgColor;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x + 2, cy - h / 2, w - 4, h, 3);
        else ctx.rect(x + 2, cy - h / 2, w - 4, h);
        ctx.fill();
        ctx.fillStyle = textColor || '#ffffff';
        ctx.font = 'bold 11px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + w / 2, cy + 0.5);
    }

    function renderChart() {
        const size = resizeCanvas();
        if (!size) return;
        const W = size.w;
        const H = size.h;

        // Background
        ctx.fillStyle = '#131722';
        ctx.fillRect(0, 0, W, H);

        if (!state.bars.length || !state.signals) {
            ctx.fillStyle = '#787b86';
            ctx.font = 'bold 14px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('Chọn 15s / 30s rồi bấm Start để bắt đầu', W / 2, H / 2);
            return;
        }

        const axisW = 62;
        const padLeft = 8;
        const padTop = 14;
        const padBottom = 10;
        const plotW = W - axisW - padLeft;
        const priceH = Math.round((H - padTop - padBottom) * 0.70);
        const volTop = padTop + priceH + 8;
        const volH = H - volTop - padBottom;

        const total = state.bars.length;
        const startIdx = Math.max(0, total - MAX_VISIBLE_BARS);
        const visCount = total - startIdx;
        const sig = state.signals;

        // Price range over visible 50 bars (including MA50 & BBands)
        let minP = Infinity;
        let maxP = -Infinity;
        let maxV = 0;

        for (let idx = startIdx; idx < total; idx++) {
            const b = state.bars[idx];
            if (b.l < minP) minP = b.l;
            if (b.h > maxP) maxP = b.h;
            if (Number.isFinite(sig.MA50[idx])) {
                if (sig.MA50[idx] < minP) minP = sig.MA50[idx];
                if (sig.MA50[idx] > maxP) maxP = sig.MA50[idx];
            }
            if (Number.isFinite(sig.BBTop[idx]) && sig.BBTop[idx] > maxP) maxP = sig.BBTop[idx];
            if (Number.isFinite(sig.BBBot[idx]) && sig.BBBot[idx] < minP) minP = sig.BBBot[idx];
            if (b.v > maxV) maxV = b.v;
            if (sig.MA_V20[idx] > maxV) maxV = sig.MA_V20[idx];
        }

        const pSpan = Math.max(0.5, maxP - minP);
        minP -= pSpan * 0.14;
        maxP += pSpan * 0.14;
        const VOL_UNIT = 5e6;
        const paddedMaxV = Math.max(VOL_UNIT, maxV * 1.08);
        maxV = Math.ceil(paddedMaxV / VOL_UNIT) * VOL_UNIT;
        const volStep = Math.max(VOL_UNIT, Math.ceil((maxV / 3) / VOL_UNIT) * VOL_UNIT);

        const yOfP = function (p) {
            return padTop + ((maxP - p) / (maxP - minP)) * priceH;
        };
        const yOfV = function (v) {
            return volTop + volH - (v / maxV) * volH;
        };

        // Fixed 50-slot layout horizontally
        const slotW = plotW / MAX_VISIBLE_BARS;
        const xOfVis = function (visIdx) {
            return padLeft + (visIdx + 0.5) * slotW;
        };

        // Grid lines (Price) with nice step divisible by 0.05 (batched stroke)
        ctx.strokeStyle = '#1f2433';
        ctx.lineWidth = 1;
        ctx.font = '11px Arial, sans-serif';
        ctx.fillStyle = '#787b86';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        const niceSteps = [0.10, 0.20, 0.25, 0.50, 1.00, 1.50, 2.00, 2.50, 5.00];
        const rawStep = (maxP - minP) / 5;
        let priceStep = Math.max(0.05, Math.ceil(rawStep / 0.05) * 0.05);
        for (let k = 0; k < niceSteps.length; k++) {
            if (niceSteps[k] >= rawStep) {
                priceStep = niceSteps[k];
                break;
            }
        }
        const firstTick = Math.ceil(minP / priceStep) * priceStep;
        ctx.beginPath();
        for (let val = firstTick; val <= maxP + 1e-9; val += priceStep) {
            const cleanVal = Number((Math.round(val * 20) / 20).toFixed(2));
            const y = Math.round(yOfP(cleanVal)) + 0.5;
            if (y < padTop - 2 || y > padTop + priceH + 2) continue;
            ctx.moveTo(padLeft, y);
            ctx.lineTo(W - axisW, y);
            ctx.fillText(cleanVal.toFixed(2), W - 6, y);
        }
        ctx.stroke();

        // Divider between Price and Volume
        ctx.strokeStyle = '#2a2e39';
        ctx.beginPath();
        ctx.moveTo(0, volTop - 4);
        ctx.lineTo(W, volTop - 4);
        ctx.stroke();

        // Grid lines (Volume) with step divisible by 5M (batched stroke)
        ctx.strokeStyle = '#1f2433';
        ctx.fillStyle = '#787b86';
        ctx.beginPath();
        for (let val = volStep; val <= maxV + 1; val += volStep) {
            const y = Math.round(yOfV(val)) + 0.5;
            if (y < volTop - 2 || y > volTop + volH - 4) continue;
            ctx.moveTo(padLeft, y);
            ctx.lineTo(W - axisW, y);
            ctx.fillText(Math.round(val / 1e6) + 'M', W - 6, y);
        }
        ctx.stroke();

        // Vertical axis separator
        ctx.strokeStyle = '#2a2e39';
        ctx.beginPath();
        ctx.moveTo(W - axisW + 0.5, 0);
        ctx.lineTo(W - axisW + 0.5, H);
        ctx.stroke();

        // Bollinger Bands Cloud + Lines
        ctx.beginPath();
        let startedCloud = false;
        for (let vi = 0; vi < visCount; vi++) {
            const idx = startIdx + vi;
            if (!Number.isFinite(sig.BBTop[idx])) continue;
            const x = xOfVis(vi);
            const y = yOfP(sig.BBTop[idx]);
            if (!startedCloud) { ctx.moveTo(x, y); startedCloud = true; }
            else ctx.lineTo(x, y);
        }
        for (let vi = visCount - 1; vi >= 0; vi--) {
            const idx = startIdx + vi;
            if (!Number.isFinite(sig.BBBot[idx])) continue;
            ctx.lineTo(xOfVis(vi), yOfP(sig.BBBot[idx]));
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(41, 98, 255, 0.06)';
        ctx.fill();

        function drawLineSeries(arr, color, width) {
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.beginPath();
            let started = false;
            for (let vi = 0; vi < visCount; vi++) {
                const idx = startIdx + vi;
                if (!Number.isFinite(arr[idx])) continue;
                const x = xOfVis(vi);
                const y = yOfP(arr[idx]);
                if (!started) { ctx.moveTo(x, y); started = true; }
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }

        drawLineSeries(sig.BBTop, 'rgba(41, 98, 255, 0.55)', 1.1);
        drawLineSeries(sig.BBBot, 'rgba(41, 98, 255, 0.55)', 1.1);
        drawLineSeries(sig.MA20, '#4caf50', 1.4);
        drawLineSeries(sig.MA50, '#f06292', 2.0);

        // CHL Bars (batched into 3 strokes by color) & Volume Bars
        const tickW = Math.max(2.5, Math.min(5.5, slotW * 0.42));
        const volBarW = Math.max(2, slotW * 0.68);
        const arrowHalfW = Math.min(5.5, Math.max(3, slotW * 0.45));
        const chlColors = ['#26a69a', '#ef5350', '#8c96a8'];

        ctx.lineWidth = 1.8;
        for (let cPass = 0; cPass < 3; cPass++) {
            ctx.strokeStyle = chlColors[cPass];
            ctx.beginPath();
            for (let vi = 0; vi < visCount; vi++) {
                const b = state.bars[startIdx + vi];
                const dirIdx = b.c > b.o ? 0 : (b.c < b.o ? 1 : 2);
                if (dirIdx !== cPass) continue;
                const x = xOfVis(vi);
                const yH = yOfP(b.h);
                const yL = yOfP(b.l);
                const yC = yOfP(b.c);
                ctx.moveTo(x, yH);
                ctx.lineTo(x, yL);
                ctx.moveTo(x, yC);
                ctx.lineTo(x + tickW, yC);
            }
            ctx.stroke();
        }

        // Volume Bars & 5 FTD Arrows
        for (let vi = 0; vi < visCount; vi++) {
            const idx = startIdx + vi;
            const b = state.bars[idx];
            const x = xOfVis(vi);
            const isUp = b.c > b.o;
            const isDown = b.c < b.o;
            const yH = yOfP(b.h);
            const yL = yOfP(b.l);

            const yV = yOfV(b.v);
            ctx.fillStyle = isUp ? 'rgba(38, 166, 154, 0.78)' : (isDown ? 'rgba(239, 83, 80, 0.78)' : 'rgba(140, 150, 168, 0.7)');
            ctx.fillRect(x - volBarW / 2, yV, volBarW, Math.max(1, (volTop + volH) - yV));

            if (sig.Day1_Blue[idx]) {
                drawArrow(x, Math.min(padTop + priceH - 16, yL + 5), true, '#2196f3', arrowHalfW);
            }
            if (sig.FTD_Green[idx]) {
                drawArrow(x, Math.min(padTop + priceH - 16, yL + 5), true, '#00e676', arrowHalfW);
            }
            if (sig.FTD_Violet[idx]) {
                drawArrow(x, Math.min(padTop + priceH - 16, yL + 5), true, '#c04eff', arrowHalfW);
            }
            if (sig.PP1_Orange[idx]) {
                drawArrow(x, Math.max(padTop + 16, yH - 5), false, '#ff9800', arrowHalfW);
            }
            if (sig.Sell_Red[idx]) {
                drawArrow(x, Math.max(padTop + 16, yH - 5), false, '#ff3d57', arrowHalfW);
            }
        }

        // MA_V20 Line on Volume Pane
        ctx.strokeStyle = '#2962ff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let vi = 0; vi < visCount; vi++) {
            const idx = startIdx + vi;
            const x = xOfVis(vi);
            const y = yOfV(sig.MA_V20[idx]);
            if (vi === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // Current price dotted line & Right-axis pills
        const lastIdx = total - 1;
        const lastBar = state.bars[lastIdx];
        const lastY = yOfP(lastBar.c);
        const lastColor = lastBar.c >= lastBar.o ? '#26a69a' : '#ef5350';

        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = lastColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, lastY);
        ctx.lineTo(W - axisW, lastY);
        ctx.stroke();
        ctx.restore();

        // MA50 Right-axis pill
        if (Number.isFinite(sig.MA50[lastIdx])) {
            drawAxisTag(W - axisW, yOfP(sig.MA50[lastIdx]), axisW, sig.MA50[lastIdx].toFixed(2), '#d81b60', '#fff', padTop, padTop + priceH);
        }
        // Current Price Right-axis pill (drawn after MA50 so price is always on top)
        drawAxisTag(W - axisW, lastY, axisW, lastBar.c.toFixed(2), lastColor, '#fff', padTop, padTop + priceH);

        // Volume & MA_V20 Right-axis pills
        drawAxisTag(W - axisW, yOfV(sig.MA_V20[lastIdx]), axisW, formatVol(sig.MA_V20[lastIdx]), '#2962ff', '#fff', volTop, volTop + volH);
        drawAxisTag(W - axisW, yOfV(lastBar.v), axisW, formatVol(lastBar.v), lastColor, '#fff', volTop, volTop + volH);
    }

    function scheduleRender() {
        if (state.rafRenderId) return;
        state.rafRenderId = requestAnimationFrame(function () {
            state.rafRenderId = 0;
            if (!panelStock.hidden && !document.hidden) {
                renderChart();
            }
        });
    }

    /* ===================== SETTLEMENT (T2 -> T1 -> T0) & TRADING LOGIC ===================== */
    function getSettlementTotals() {
        let t0 = 0, t1 = 0, t2 = 0;
        for (let i = 0; i < state.lots.length; i++) {
            const lot = state.lots[i];
            if (lot.settle <= 0) t0 += lot.qty;
            else if (lot.settle === 1) t1 += lot.qty;
            else t2 += lot.qty;
        }
        return { t0: t0, t1: t1, t2: t2 };
    }

    function advanceSettlement() {
        for (let i = 0; i < state.lots.length; i++) {
            if (state.lots[i].settle > 0) {
                state.lots[i].settle -= 1;
            }
        }
    }

    function getGroupedPositions() {
        const buckets = {
            0: { settle: 0, qty: 0, totalCost: 0 },
            1: { settle: 1, qty: 0, totalCost: 0 },
            2: { settle: 2, qty: 0, totalCost: 0 }
        };
        for (let i = 0; i < state.lots.length; i++) {
            const lot = state.lots[i];
            const key = lot.settle <= 0 ? 0 : (lot.settle === 1 ? 1 : 2);
            buckets[key].qty += lot.qty;
            buckets[key].totalCost += lot.qty * lot.priceVnd;
        }
        const rows = [];
        [0, 1, 2].forEach(function (k) {
            if (buckets[k].qty > 0) {
                rows.push({
                    settle: k,
                    qty: buckets[k].qty,
                    avgPriceVnd: buckets[k].totalCost / buckets[k].qty,
                    totalCost: buckets[k].totalCost
                });
            }
        });
        return rows;
    }

    function createPositionRow(settle) {
        const tr = document.createElement('tr');
        const tdQty = document.createElement('td');
        const wrap = document.createElement('span');
        wrap.className = 'stock-pos-qty-cell';
        const badge = document.createElement('span');
        const badgeCls = settle === 0 ? 'is-t0' : (settle === 1 ? 'is-t1' : 'is-t2');
        badge.className = 'stock-t-badge ' + badgeCls;
        badge.textContent = 'T' + settle;
        const qtyText = document.createElement('span');
        qtyText.className = 'stock-pos-qty-val';
        wrap.appendChild(badge);
        wrap.appendChild(qtyText);
        tdQty.appendChild(wrap);

        const tdPrice = document.createElement('td');
        tdPrice.className = 'stock-pos-price';

        const tdPnl = document.createElement('td');
        tdPnl.className = 'stock-pos-pnl';

        tr.appendChild(tdQty);
        tr.appendChild(tdPrice);
        tr.appendChild(tdPnl);
        return { tr: tr, qtyText: qtyText, tdPrice: tdPrice, tdPnl: tdPnl, lastQty: '', lastPrice: '', lastPnl: '', lastPnlCls: '' };
    }

    const posRowPool = {
        0: createPositionRow(0),
        1: createPositionRow(1),
        2: createPositionRow(2)
    };
    let lastActiveSettleKey = '';

    function updateSettlementUI() {
        const totals = getSettlementTotals();
        const rows = getGroupedPositions();

        if (state.running && rows.length > 0) {
            const curPriceVnd = Math.round(getCurrentPrice() * 1000);
            const activeKey = rows.map(function (r) { return r.settle; }).join(',');
            if (activeKey !== lastActiveSettleKey) {
                lastActiveSettleKey = activeKey;
                positionsBody.textContent = '';
                for (let i = 0; i < rows.length; i++) {
                    positionsBody.appendChild(posRowPool[rows[i].settle].tr);
                }
            }
            for (let i = 0; i < rows.length; i++) {
                const row = rows[i];
                const pooled = posRowPool[row.settle];
                const qtyStr = formatQty(row.qty);
                if (pooled.lastQty !== qtyStr) {
                    pooled.lastQty = qtyStr;
                    pooled.qtyText.textContent = qtyStr;
                }
                const priceStr = (row.avgPriceVnd / 1000).toFixed(2);
                if (pooled.lastPrice !== priceStr) {
                    pooled.lastPrice = priceStr;
                    pooled.tdPrice.textContent = priceStr;
                }
                const pnl = Math.round(curPriceVnd * row.qty - row.totalCost);
                const pnlPct = row.totalCost > 0 ? (pnl / row.totalCost) * 100 : 0;
                const pnlCls = pnl > 0 ? 'stock-pos-pnl is-profit' : (pnl < 0 ? 'stock-pos-pnl is-loss' : 'stock-pos-pnl');
                const pctSign = pnlPct > 0 ? '+' : '';
                const pnlStr = formatSignedVnd(pnl) + ' (' + pctSign + pnlPct.toFixed(1) + '%)';
                if (pooled.lastPnl !== pnlStr) {
                    pooled.lastPnl = pnlStr;
                    pooled.tdPnl.textContent = pnlStr;
                }
                if (pooled.lastPnlCls !== pnlCls) {
                    pooled.lastPnlCls = pnlCls;
                    pooled.tdPnl.className = pnlCls;
                }
            }
            if (positionsBox.hidden) positionsBox.hidden = false;
        } else {
            if (lastActiveSettleKey !== '') {
                lastActiveSettleKey = '';
                positionsBody.textContent = '';
            }
            if (!positionsBox.hidden) positionsBox.hidden = true;
        }

        // Sell button stays visible and is only disabled (inactive) until T0 shares are available
        const nextSellDisabled = !(state.running && totals.t0 > 0);
        if (sellBtn.disabled !== nextSellDisabled) {
            sellBtn.disabled = nextSellDisabled;
        }
    }

    const pillMemo = {
        running: null,
        timer: '',
        pp: '',
        ftd: '',
        ftdIn: null
    };

    function updateStatusPills() {
        if (pillMemo.running !== state.running) {
            pillMemo.running = state.running;
            speedGroup.hidden = state.running;
            timerPill.hidden = !state.running;
        }

        const secsLeft = state.running
            ? Math.max(0, Math.ceil((TICKS_PER_CANDLE - state.tickInCandle) * (state.tickMs / 1000)))
            : state.candleSeconds;
        const mm = String(Math.floor(secsLeft / 60)).padStart(2, '0');
        const ss = String(secsLeft % 60).padStart(2, '0');
        const timerStr = mm + ':' + ss;
        if (pillMemo.timer !== timerStr) {
            pillMemo.timer = timerStr;
            timerPill.textContent = timerStr;
        }

        let ppStr = 'PP: 0';
        let ftdStr = 'FTD: Chờ';
        let isIn = false;

        if (state.signals) {
            const meta = state.signals.meta;
            ppStr = 'PP: ' + meta.currentDistCount;
            if (meta.inTrade) {
                ftdStr = 'FTD: Hiệu lực';
                isIn = true;
            } else if (meta.activeDay1Bar >= 0 && !meta.daTungThungDay) {
                ftdStr = 'FTD: Đếm Day 1';
            } else {
                ftdStr = 'FTD: Đứng ngoài';
            }
        }

        if (pillMemo.pp !== ppStr) {
            pillMemo.pp = ppStr;
            ppPill.textContent = ppStr;
        }
        if (pillMemo.ftd !== ftdStr) {
            pillMemo.ftd = ftdStr;
            ftdPill.textContent = ftdStr;
        }
        if (pillMemo.ftdIn !== isIn) {
            pillMemo.ftdIn = isIn;
            ftdPill.classList.toggle('is-in', isIn);
            ftdPill.classList.toggle('is-out', !isIn);
        }
    }

    function updateAccountUI() {
        navInput.value = formatVnd(state.nav);
        navRemainEl.textContent = formatVnd(state.remainingNav);
        qtyEl.textContent = formatQty(state.holdingQty);

        profitEl.textContent = formatSignedVnd(state.totalProfit);
        profitEl.classList.remove('is-profit', 'is-loss');
        if (state.totalProfit > 0) profitEl.classList.add('is-profit');
        else if (state.totalProfit < 0) profitEl.classList.add('is-loss');

        const winRate = state.sellCount > 0 ? (state.winSellCount / state.sellCount) * 100 : 0;
        winrateEl.textContent = winRate.toFixed(1) + '%';

        updateSettlementUI();
    }

    function getCurrentPrice() {
        if (!state.bars.length) return 0;
        return state.bars[state.bars.length - 1].c;
    }

    function pauseLoop() {
        if (state.timerId) {
            clearInterval(state.timerId);
            state.timerId = null;
        }
    }

    function resumeLoop() {
        if (!state.running || state.timerId || panelStock.hidden || document.hidden) return;
        state.timerId = setInterval(stepLiveCandle, state.tickMs);
    }

    function onStart() {
        if (state.running) return;
        const parsedNav = parseNavInput(navInput.value);
        state.nav = parsedNav;
        state.remainingNav = parsedNav;
        state.holdingQty = 0;
        state.avgCostVnd = 0;
        state.lots = [];
        state.totalProfit = 0;
        state.buyCount = 0;
        state.sellCount = 0;
        state.winSellCount = 0;
        state.tickMs = Math.round((state.candleSeconds * 1000) / TICKS_PER_CANDLE);
        state.running = true;

        navInput.disabled = true;
        startBtn.disabled = true;
        buyBtn.disabled = false;

        generateWarmupHistory();
        startNewLiveCandle();
        updateAccountUI();
        updateStatusPills();
        renderChart();
        setFeedback('Game đã bắt đầu (' + state.candleSeconds + 's/nến)! Giá khởi điểm: ' + getCurrentPrice().toFixed(2), 'ok');

        resumeLoop();
    }

    function onReset() {
        pauseLoop();
        state.running = false;
        state.nav = DEFAULT_NAV;
        state.remainingNav = DEFAULT_NAV;
        state.holdingQty = 0;
        state.avgCostVnd = 0;
        state.lots = [];
        state.totalProfit = 0;
        state.buyCount = 0;
        state.sellCount = 0;
        state.winSellCount = 0;
        state.bars = [];
        state.signals = null;
        state.livePlan = null;
        state.director = null;
        state.tickInCandle = 0;

        navInput.disabled = false;
        startBtn.disabled = false;
        buyBtn.disabled = true;

        updateAccountUI();
        updateStatusPills();
        renderChart();
        setFeedback('Đã reset. Chọn 15s/30s, nhập NAV và bấm Start để chơi ván mới.');
    }

    function onBuy() {
        if (!state.running || !state.bars.length) return;
        const curPrice = getCurrentPrice();
        const priceVnd = Math.round(curPrice * 1000);
        const lotCost = priceVnd * LOT_SIZE;

        // % of NAV, capped at remaining NAV
        const budget = Math.min(state.nav * state.selectedPct, state.remainingNav);
        const buyQty = Math.floor(budget / lotCost) * LOT_SIZE;

        if (buyQty <= 0) {
            setFeedback('NAV còn lại không đủ mua tối thiểu 1 lô (100 cp = ' + formatVnd(lotCost) + ' đ).', 'error');
            return;
        }

        const actualCost = buyQty * priceVnd;
        const newTotalCost = state.holdingQty * state.avgCostVnd + actualCost;
        state.holdingQty += buyQty;
        state.avgCostVnd = newTotalCost / state.holdingQty;
        state.lots.push({ qty: buyQty, priceVnd: priceVnd, settle: 2 });
        state.remainingNav = Math.max(0, Math.round(state.remainingNav - actualCost));
        state.buyCount += 1;

        updateAccountUI();
        setFeedback('Mua ' + formatQty(buyQty) + ' (T2) giá ' + curPrice.toFixed(2) + ' (' + formatVnd(actualCost) + ' đ).', 'ok');
    }

    function onSell() {
        if (!state.running || !state.bars.length) return;
        const totals = getSettlementTotals();
        const sellableQty = totals.t0;
        if (sellableQty <= 0) {
            setFeedback('Chưa có cổ phiếu đạt T0 để bán.', 'error');
            return;
        }

        let sellQty;
        if (state.selectedPct >= 1) {
            sellQty = sellableQty;
        } else {
            sellQty = Math.floor((sellableQty * state.selectedPct) / LOT_SIZE) * LOT_SIZE;
            if (sellQty === 0) {
                sellQty = sellableQty >= LOT_SIZE ? LOT_SIZE : sellableQty;
            }
        }

        // Deduct FIFO from settled T0 lots only using exact lot purchase cost (consistent with positions table)
        let remainingToSell = sellQty;
        let costBasis = 0;
        let remainQty = 0;
        let remainCost = 0;
        const nextLots = [];
        for (let i = 0; i < state.lots.length; i++) {
            const lot = state.lots[i];
            if (lot.settle === 0 && remainingToSell > 0) {
                const take = Math.min(lot.qty, remainingToSell);
                costBasis += take * lot.priceVnd;
                remainingToSell -= take;
                const leftQty = lot.qty - take;
                if (leftQty > 0) {
                    nextLots.push({ qty: leftQty, priceVnd: lot.priceVnd, settle: 0 });
                    remainQty += leftQty;
                    remainCost += leftQty * lot.priceVnd;
                }
            } else {
                nextLots.push(lot);
                remainQty += lot.qty;
                remainCost += lot.qty * lot.priceVnd;
            }
        }
        state.lots = nextLots;

        const curPrice = getCurrentPrice();
        const priceVnd = Math.round(curPrice * 1000);
        const proceeds = sellQty * priceVnd;
        const orderProfit = Math.round(proceeds - costBasis);

        state.totalProfit += orderProfit;
        state.nav = Math.max(0, Math.round(state.nav + orderProfit));
        state.remainingNav = Math.max(0, Math.round(state.remainingNav + proceeds));
        state.holdingQty = remainQty;
        state.avgCostVnd = remainQty > 0 ? remainCost / remainQty : 0;

        if (state.holdingQty <= 0) {
            state.holdingQty = 0;
            state.avgCostVnd = 0;
            state.lots = [];
            state.remainingNav = state.nav;
        }

        state.sellCount += 1;
        if (orderProfit > 0) {
            state.winSellCount += 1;
        }

        updateAccountUI();
        setFeedback(
            'Bán ' + formatQty(sellQty) + ' (T0) giá ' + curPrice.toFixed(2) + ' | Lời/Lỗ: ' + formatSignedVnd(orderProfit) + ' đ.',
            orderProfit >= 0 ? 'ok' : 'error'
        );
    }

    /* ===================== EVENTS ===================== */
    speedButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
            if (state.running) return;
            const sec = parseInt(btn.dataset.sec, 10);
            if (sec !== 15 && sec !== 30) return;
            state.candleSeconds = sec;
            state.tickMs = Math.round((sec * 1000) / TICKS_PER_CANDLE);
            speedButtons.forEach(function (b) {
                const active = b === btn;
                b.classList.toggle('is-active', active);
                b.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            updateStatusPills();
        });
    });
    navInput.addEventListener('blur', function () {
        if (state.running) return;
        const parsed = parseNavInput(navInput.value);
        state.nav = parsed;
        state.remainingNav = parsed;
        updateAccountUI();
    });

    navInput.addEventListener('input', function () {
        if (state.running) return;
        const digits = navInput.value.replace(/[^\d]/g, '').slice(0, 14);
        if (!digits) {
            navRemainEl.textContent = formatVnd(DEFAULT_NAV);
            return;
        }
        const parsed = Math.min(parseInt(digits, 10), MAX_NAV);
        if (Number.isFinite(parsed) && parsed > 0) {
            state.nav = parsed;
            state.remainingNav = parsed;
            navRemainEl.textContent = formatVnd(parsed);
        }
    });

    pctButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
            const pct = parseFloat(btn.dataset.pct);
            if (!Number.isFinite(pct)) return;
            state.selectedPct = pct;
            pctButtons.forEach(function (b) {
                const active = b === btn;
                b.classList.toggle('is-active', active);
                b.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
        });
    });

    startBtn.addEventListener('click', onStart);
    resetBtn.addEventListener('click', onReset);
    buyBtn.addEventListener('click', onBuy);
    sellBtn.addEventListener('click', onSell);

    panelStock.addEventListener('stock:shown', function () {
        resumeLoop();
        updateSettlementUI();
        updateStatusPills();
        scheduleRender();
    });

    panelStock.addEventListener('stock:hidden', function () {
        pauseLoop();
    });

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
            pauseLoop();
        } else if (!panelStock.hidden) {
            resumeLoop();
            scheduleRender();
        }
    });

    window.addEventListener('resize', function () {
        if (!panelStock.hidden) scheduleRender();
    });

    // Initial UI sync (skip canvas draw while panel is hidden)
    updateAccountUI();
    updateStatusPills();
    if (!panelStock.hidden) {
        renderChart();
    }
});
