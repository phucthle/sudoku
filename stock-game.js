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
    const profileGroup = document.getElementById('stock-profile-group');
    const profileButtons = profileGroup ? Array.from(profileGroup.querySelectorAll('.stock-profile-btn')) : [];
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
        profile: 'BANK',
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

    /* ===================== DUAL-REGIME AUTO-MIX DIRECTOR + SECTOR PROFILES + MA50 S/R ===================== */
    // Empirical sector profiles calibrated on HOSE data:
    // - BANK: blend of VN-Index (2013+) and HDB (2018+)
    // - CHUNG: calibrated directly on SSI (2018+ primary, 2013+ cross-checked)
    // - THEP: calibrated directly on HPG (2018+ primary, 2013+ cross-checked)
    const AMP_STREAK_MIN = 6;
    const AMP_STREAK_P = 0.22;
    const AMP_SV_PHI = 0.94;
    const AMP_SV_SIGMA = 0.16;
    const AMP_TRUEGAP = 0.95;

    const STOCK_PROFILES = {
        BANK: {
            key: 'BANK',
            label: 'Bank',
            baseVolMin: 4e6,
            baseVolMax: 10e6,
            minVolAbs: 200000,
            startMin: 14.0,
            startMax: 19.5,
            normMin: 13.5,
            normMax: 20.5,
            anchor: 18.5,
            lowGuard: 9.5,
            highGuard: 34.0,
            startCalmProb: 0.42,
            calmDur: [30, 66],
            hotDur: [28, 60],
            shockDur: [8, 16],
            calmToHot: 0.84,
            hotToCalm: 0.50,
            shockToCalm: 0.48,
            bodyUpCalm: 1.05,
            bodyUpHot: 1.07,
            bodyUpShock: 1.12,
            bodyDnCalm: 0.98,
            bodyDnHot: 0.94,
            bodyDnShock: 0.98,
            flip: 0.38,
            svNorm: 0.08,
            dnSoft: 0.025,
            dnSoftK: 0.75,
            wickCalm: 0.78,
            wickHot: 0.74,
            wickShock: 0.78,
            drift: 0.0010,
            revert: 0.0032,
            gapMult: 1.18,
            gapTailBoost: 1.18,
            ceilMult: 1.80,
            floorMult: 2.10,
            calmLimitFloor: 0.003,
            calmLimitCeil: 0.003,
            ftdShareCalm: 0.27,
            ftdShareHot: 0.31,
            ftdShareShock: 0.25,
            timeoutCalm: 0.08,
            timeoutHot: 0.05,
            timeoutShock: 0.04,
            ftdWeakShare: 0.53,
            ftdEarlyShare: 0.22,
            offsetEarly: 0.46,
            offsetMid: 0.62,
            offsetLate: 0.85,
            failStrong: 0.43,
            failWeak: 0.53,
            failSlowProb: 0.62,
            chopCalm: 0.16,
            chopHot: 0.10,
            chopShock: 0.06,
            waveS: 0.28,
            waveM: 0.64,
            megaProb: 0.22,
            smallBodyScale: 1.15,
            hammerCut: 0.38,
            shootCut: 0.46,
            dojiCut: 0.60,
            closeEqLowExtra: 0.0,
            maruCut: 0.24
        },
        CHUNG: {
            key: 'CHUNG',
            label: 'Chứng',
            baseVolMin: 6e6,
            baseVolMax: 16e6,
            minVolAbs: 300000,
            startMin: 14.0,
            startMax: 19.5,
            normMin: 13.5,
            normMax: 20.5,
            anchor: 19.5,
            lowGuard: 8.5,
            highGuard: 33.0,
            startCalmProb: 0.20,
            calmDur: [14, 30],
            hotDur: [32, 64],
            shockDur: [10, 20],
            calmToHot: 0.78,
            hotToCalm: 0.32,
            shockToCalm: 0.26,
            bodyUpCalm: 1.10,
            bodyUpHot: 1.24,
            bodyUpShock: 1.30,
            bodyDnCalm: 1.06,
            bodyDnHot: 1.20,
            bodyDnShock: 1.26,
            flip: 0.02,
            svNorm: 0.04,
            dnSoft: 0.044,
            dnSoftK: 0.88,
            wickCalm: 0.88,
            wickHot: 0.90,
            wickShock: 0.94,
            drift: 0.001,
            revert: 0.02,
            gapMult: 1.15,
            gapTailBoost: 1.20,
            ceilMult: 3.65,
            floorMult: 3.45,
            calmLimitFloor: 0.007,
            calmLimitCeil: 0.008,
            ftdShareCalm: 0.34,
            ftdShareHot: 0.39,
            ftdShareShock: 0.34,
            timeoutCalm: 0.03,
            timeoutHot: 0.02,
            timeoutShock: 0.02,
            ftdWeakShare: 0.27,
            ftdEarlyShare: 0.35,
            offsetEarly: 0.68,
            offsetMid: 0.82,
            offsetLate: 0.94,
            failStrong: 0.66,
            failWeak: 0.77,
            failSlowProb: 0.38,
            chopCalm: 0.06,
            chopHot: 0.04,
            chopShock: 0.03,
            waveS: 0.50,
            waveM: 0.84,
            megaProb: 0.14,
            smallBodyScale: 1.35,
            hammerCut: 0.16,
            shootCut: 0.38,
            dojiCut: 0.54,
            closeEqLowExtra: 0.08,
            maruCut: 0.12,
            levelUp: 0.01,
            flatProb: 0.3,
            failDryAfter: 1
        },
        THEP: {
            key: 'THEP',
            label: 'Thép',
            baseVolMin: 8e6,
            baseVolMax: 20e6,
            minVolAbs: 400000,
            startMin: 14.0,
            startMax: 19.5,
            normMin: 13.5,
            normMax: 20.5,
            anchor: 19.0,
            lowGuard: 9.0,
            highGuard: 33.0,
            startCalmProb: 0.22,
            calmDur: [16, 32],
            hotDur: [32, 64],
            shockDur: [9, 18],
            calmToHot: 0.80,
            hotToCalm: 0.32,
            shockToCalm: 0.28,
            bodyUpCalm: 1.12,
            bodyUpHot: 1.24,
            bodyUpShock: 1.28,
            bodyDnCalm: 1.06,
            bodyDnHot: 1.16,
            bodyDnShock: 1.20,
            flip: 0.02,
            svNorm: 0.04,
            dnSoft: 0.038,
            dnSoftK: 0.84,
            wickCalm: 0.84,
            wickHot: 0.86,
            wickShock: 0.90,
            drift: 0.0012,
            revert: 0.0034,
            gapMult: 1.00,
            gapTailBoost: 1.00,
            ceilMult: 1.45,
            floorMult: 1.48,
            calmLimitFloor: 0.002,
            calmLimitCeil: 0.002,
            ftdShareCalm: 0.35,
            ftdShareHot: 0.40,
            ftdShareShock: 0.34,
            timeoutCalm: 0.04,
            timeoutHot: 0.03,
            timeoutShock: 0.02,
            ftdWeakShare: 0.33,
            ftdEarlyShare: 0.30,
            offsetEarly: 0.68,
            offsetMid: 0.82,
            offsetLate: 0.94,
            failStrong: 0.56,
            failWeak: 0.68,
            failSlowProb: 0.44,
            chopCalm: 0.09,
            chopHot: 0.06,
            chopShock: 0.04,
            waveS: 0.42,
            waveM: 0.78,
            megaProb: 0.14,
            smallBodyScale: 1.30,
            hammerCut: 0.16,
            shootCut: 0.36,
            dojiCut: 0.52,
            closeEqLowExtra: 0.08,
            maruCut: 0.14
        }
    };

    function getProfileConfig(profileKey) {
        return STOCK_PROFILES[profileKey] || STOCK_PROFILES.BANK;
    }

    function pickVolTargetForRegime(regime) {
        if (regime === 'CALM_INDEX') return rand(0.52, 0.86);
        if (regime === 'SHOCK_CRISIS') return rand(1.35, 2.15);
        return rand(0.98, 1.72);
    }

    function pickRegimeDuration(regime, prof) {
        const p = prof || STOCK_PROFILES.BANK;
        if (regime === 'CALM_INDEX') return randInt(p.calmDur[0], p.calmDur[1]);
        if (regime === 'SHOCK_CRISIS') return randInt(p.shockDur[0], p.shockDur[1]);
        return randInt(p.hotDur[0], p.hotDur[1]);
    }

    function createDirector(profileKey) {
        const prof = getProfileConfig(profileKey || state.profile);
        const startRegime = Math.random() < prof.startCalmProb ? 'CALM_INDEX' : 'HOT_HOSE';
        const startVolMult = pickVolTargetForRegime(startRegime);
        return {
            profile: prof,
            regime: startRegime,
            prevRegime: startRegime,
            volState: 0,
            rampTotal: 0,
            rampLeft: 0,
            regimeBarsLeft: pickRegimeDuration(startRegime, prof),
            volRegimeMult: startVolMult,
            volTargetMult: startVolMult,
            phase: 'DOWNTREND',
            phaseBarsLeft: randInt(4, 8),
            driftMode: 'SLOW_UP',
            driftAnchor: 0,
            lastHandledSellBar: -9999,
            rallyOutcome: null,
            rallyTriggerOffset: 4,
            tradeOutcome: null,
            tradeBarsToAct: 4,
            entryClose: 0,
            impulseBars: 6,
            sub: 'IMPULSE',
            subLen: 6,
            subBars: 0,
            legsLeft: 0,
            isMegaWave: false,
            waveTier: 'L',
            legBase: 0,
            legPeak: 0,
            shakeTarget: 0,
            baseRef: 0,
            kick: false,
            topBars: 0,
            topWarm: 4,
            chopAnchor: 0,
            chopCap: 0,
            baseVol: rand(prof.baseVolMin, prof.baseVolMax),
            spec3Step: 0
        };
    }

    function advanceDirectorRegime(dir, prevClose) {
        const prof = dir.profile || STOCK_PROFILES.BANK;
        // Hold the current regime through IMPULSE / SHAKE / BASE of an uptrend so multi-leg waves keep their amplitude (TOP and SHOCK may still switch)
        const lockWave = dir.phase === 'IN_TRADE' && dir.tradeOutcome === 'UPTREND_TO_PP5' && dir.sub !== 'TOP' && dir.regime !== 'SHOCK_CRISIS';
        if (!lockWave) dir.regimeBarsLeft--;
        if (dir.regimeBarsLeft <= 0) {
            const r = Math.random();
            let next;
            if (prevClose < prof.lowGuard * 0.78) {
                next = r < 0.65 ? 'HOT_HOSE' : 'CALM_INDEX';
            } else if (dir.regime === 'CALM_INDEX') {
                next = r < prof.calmToHot ? 'HOT_HOSE' : 'SHOCK_CRISIS';
            } else if (dir.regime === 'HOT_HOSE') {
                next = r < prof.hotToCalm ? 'CALM_INDEX' : 'SHOCK_CRISIS';
            } else {
                next = r < prof.shockToCalm ? 'CALM_INDEX' : 'HOT_HOSE';
            }
            // Gradual hand-over: for the next bars each candle randomly uses the old regime with a decaying probability (crisis onset stays abrupt)
            dir.prevRegime = dir.regime;
            dir.regime = next;
            dir.rampTotal = next === 'SHOCK_CRISIS' ? 2 : 8;
            dir.rampLeft = dir.rampTotal;
            dir.regimeBarsLeft = pickRegimeDuration(next, prof);
            dir.volTargetMult = pickVolTargetForRegime(next);
        }
        // Persistent AR(1) volatility state (volatility clustering independent of the regime switch), multiplier applied to general bar amplitude
        dir.volState = AMP_SV_PHI * dir.volState + AMP_SV_SIGMA * (rand(0, 1) + rand(0, 1) + rand(0, 1) - 1.5) * 2;
        if (dir.volState > 1.0) dir.volState = 1.0;
        if (dir.volState < -1.0) dir.volState = -1.0;
        // Smooth O(1) mean-reverting liquidity regime drift in [0.55, 2.00] (paced slowly so MA_V20 tracks smoothly)
        dir.volRegimeMult += (dir.volTargetMult - dir.volRegimeMult) * 0.035 + rand(-0.014, 0.014);
        if (dir.volRegimeMult < 0.55) dir.volRegimeMult = 0.55;
        if (dir.volRegimeMult > 2.00) dir.volRegimeMult = 2.00;
    }

    function sampleOvernightGapPct(regime, prof) {
        const p = prof || STOCK_PROFILES.BANK;
        const r = Math.random();
        const mult = p.gapMult;
        const tail = p.gapTailBoost;
        let g;
        if (regime === 'CALM_INDEX') {
            const pMed = Math.max(0.70, 1 - 0.07 * tail);
            const pBig = Math.max(pMed + 0.01, 1 - 0.008 * tail);
            if (r < pMed) g = rand(-0.0038, 0.0040) * mult;
            else if (r < pBig) g = (Math.random() < 0.52 ? 1 : -1) * rand(0.0055, 0.0125) * Math.min(1.5, mult);
            else g = (Math.random() < 0.50 ? 1 : -1) * rand(0.0145, 0.0270) * Math.min(1.4, mult);
        } else if (regime === 'SHOCK_CRISIS') {
            const pMed = Math.max(0.45, 1 - 0.30 * Math.min(1.8, tail));
            const pBig = Math.max(pMed + 0.05, 1 - 0.06 * Math.min(2.2, tail));
            if (r < pMed) g = rand(-0.0080, 0.0080) * Math.min(1.7, mult);
            else if (r < pBig) g = (Math.random() < 0.44 ? 1 : -1) * rand(0.0110, 0.0225) * Math.min(1.5, mult);
            else g = (Math.random() < 0.42 ? 1 : -1) * rand(0.0220, 0.0560);
        } else {
            const pMed = Math.max(0.58, 1 - 0.12 * tail);
            const pBig = Math.max(pMed + 0.02, 1 - 0.016 * tail);
            if (r < pMed) g = rand(-0.0062, 0.0065) * Math.min(1.7, mult);
            else if (r < pBig) g = (Math.random() < 0.53 ? 1 : -1) * rand(0.0085, 0.0185) * Math.min(1.45, mult);
            else g = (Math.random() < 0.52 ? 1 : -1) * rand(0.0205, 0.0440);
        }
        return Math.max(-0.065, Math.min(0.065, g));
    }

    function pickRallyOutcome(prevClose, regime, prof) {
        const p = prof || STOCK_PROFILES.BANK;
        const r = Math.random();
        let ftdShare;
        let timeoutShare;
        if (prevClose < p.lowGuard) {
            ftdShare = Math.min(0.50, p.ftdShareHot + 0.08);
            timeoutShare = p.timeoutHot;
        } else if (prevClose > p.highGuard) {
            ftdShare = Math.max(0.14, p.ftdShareCalm - 0.08);
            timeoutShare = p.timeoutCalm;
        } else if (regime === 'CALM_INDEX') {
            ftdShare = p.ftdShareCalm;
            timeoutShare = p.timeoutCalm;
        } else if (regime === 'SHOCK_CRISIS') {
            ftdShare = p.ftdShareShock;
            timeoutShare = p.timeoutShock;
        } else {
            ftdShare = p.ftdShareHot;
            timeoutShare = p.timeoutHot;
        }
        const breakShare = Math.max(0.10, 1 - ftdShare - timeoutShare);
        if (r < breakShare) return 'DAY1_FAIL_BREAK';
        if (r < breakShare + timeoutShare) return 'DAY1_FAIL_TIMEOUT';
        const f = (r - breakShare - timeoutShare) / Math.max(0.01, ftdShare);
        if (f < p.ftdWeakShare) return 'FTD_WEAK';
        if (f < p.ftdWeakShare + p.ftdEarlyShare) return 'FTD_EARLY_STRONG';
        return 'FTD_STRONG';
    }

    function pickRallyOffset(isSpecial, regime, prof) {
        const p = prof || STOCK_PROFILES.BANK;
        const r = Math.random();
        const maxLate = isSpecial ? 21 : 22;
        if (r < p.offsetEarly) return isSpecial ? randInt(2, 5) : randInt(3, 6);
        if (r < p.offsetMid) return randInt(7, 9);
        if (r < p.offsetLate) return randInt(10, 15);
        return randInt(16, maxLate);
    }

    function pickTradeOutcome(wasStrong, prevClose, regime, prof) {
        const p = prof || STOCK_PROFILES.BANK;
        let failProb = wasStrong ? p.failStrong : p.failWeak;
        if (regime === 'SHOCK_CRISIS') failProb += 0.06;
        else if (regime === 'CALM_INDEX') failProb -= 0.03;
        if (prevClose < p.lowGuard) failProb *= 0.65;
        else if (prevClose > p.highGuard) failProb = Math.min(0.86, failProb + 0.14);

        if (Math.random() < failProb) {
            return Math.random() < p.failSlowProb ? 'FTD_FAIL_SLOW' : 'FTD_FAIL_FAST';
        }
        const chopProb = regime === 'CALM_INDEX'
            ? p.chopCalm
            : (regime === 'SHOCK_CRISIS' ? p.chopShock : p.chopHot);
        if (prevClose >= p.lowGuard && Math.random() < chopProb) {
            return 'CHOP_TO_PP5';
        }
        return 'UPTREND_TO_PP5';
    }

    function computeCurrentRefLow(bars, prevIdx, lastSellBar) {
        const nextIdx = prevIdx + 1;
        const startLook = (lastSellBar >= 0 && (nextIdx - lastSellBar < 30))
            ? lastSellBar
            : Math.max(0, nextIdx - 29);
        let refLow = bars[startLook].l;
        for (let k = startLook + 1; k <= prevIdx; k++) {
            if (bars[k].l < refLow) refLow = bars[k].l;
        }
        return refLow;
    }

    function planNextCandle(bars, signals, dir) {
        const prof = dir.profile || STOCK_PROFILES.BANK;
        const prev = bars[bars.length - 1];
        const prevIdx = bars.length - 1;
        const meta = signals.meta;
        const ma50 = signals.MA50[prevIdx];
        const maV20 = signals.MA_V20[prevIdx] || dir.baseVol;

        advanceDirectorRegime(dir, prev.c);
        let regime = dir.regime;
        if (dir.rampLeft > 0) {
            if (Math.random() < dir.rampLeft / (dir.rampTotal + 1)) regime = dir.prevRegime;
            dir.rampLeft--;
        }
        const isCalm = regime === 'CALM_INDEX';
        const isShock = regime === 'SHOCK_CRISIS';
        const isHot = regime === 'HOT_HOSE';

        const baseVol = dir.baseVol;
        const minVolAbs = prof.minVolAbs || 200000;
        const effBaseVol = baseVol * dir.volRegimeMult;
        // Blend MA_V20 and effBaseVol evenly so volume never deflates to 0 nor jumps 2x on quiet bars
        const rawVolRef = 0.50 * maV20 + 0.50 * effBaseVol;
        const volRef = Math.max(maV20 * 0.80, Math.min(maV20 * 1.25, rawVolRef));
        const maxBarVolCap = isCalm
            ? Math.round(Math.min(maV20 * 2.12, baseVol * 4.5))
            : Math.round(Math.min(maV20 * 2.50, baseVol * 5.0));
        const maxSurgeVol = Math.max(Math.round(maV20 * 1.38), maxBarVolCap);
        const minDryVolFloor = Math.max(minVolAbs, Math.round(Math.max(effBaseVol * 0.45, maV20 * 0.48)));

        const dryVol = function (avoidAbovePrev, lowMult, highMult) {
            let v = Math.round(volRef * rand(Math.max(0.60, lowMult || 0.62), Math.max(0.86, highMult || 0.90)));
            if (avoidAbovePrev && prev.v > minDryVolFloor) {
                const capBelowPrev = Math.round(prev.v * rand(0.85, 0.96));
                if (capBelowPrev < v) v = capBelowPrev;
            }
            if (v < minDryVolFloor) {
                v = avoidAbovePrev
                    ? Math.max(Math.round(maV20 * 0.45), Math.min(minDryVolFloor, Math.max(minVolAbs, prev.v - 5000)))
                    : Math.round(Math.max(minDryVolFloor, maV20 * rand(0.50, 0.66)));
            }
            return Math.max(minVolAbs, v);
        };

        const surgeVol = function (prevMin, prevMax, maMin, maMax) {
            const raw = Math.max(prev.v * rand(prevMin, prevMax), maV20 * rand(maMin, maMax));
            const capped = Math.min(raw, maxSurgeVol);
            // Keep strict > prev.v and > maV20 when needed for FTD/PP without exponential compounding or unrealistic spikes
            const prevStep = prev.v > baseVol * 3.8 ? (prev.v + 5000) : (prev.v * 1.04);
            const minRequired = Math.max(prevStep, maV20 * 1.05);
            if (capped >= minRequired) return Math.round(capped);
            const hardCap = Math.round(Math.min(maV20 * (isCalm ? 2.22 : 2.65), baseVol * 5.2));
            return Math.round(Math.min(Math.max(maxSurgeVol, minRequired), Math.max(hardCap, minRequired)));
        };

        const ceilP = calcCeilPrice(prev.c);
        const floorP = calcFloorPrice(prev.c);
        let limitMode = 0; // 1 = ceiling (+7%), -1 = floor (-7%), 0 = normal

        let open = clampToLimit(prev.c * (1 + sampleOvernightGapPct(regime, prof)), floorP, ceilP);
        let close = open;
        let high = open;
        let low = open;
        let vol = Math.round(volRef * rand(isCalm ? 0.72 : 0.66, isCalm ? 1.06 : 1.12));
        let guardLowFloor = floorP;
        let preserveUpperHalfClose = false;
        let isTightBase = false;
        let skipShapeStyle = false;
        let preserveTrueGap = false;
        let mustKeepVolAbovePrev = false;
        let isWeakFtdBar = false;

        // Detect near MA50 zone (hard resistance / support)
        const nearMA50 = Number.isFinite(ma50) && Math.abs(prev.c - ma50) / ma50 <= (isCalm ? 0.014 : 0.020);
        const belowMA50 = Number.isFinite(ma50) && prev.c < ma50;

        if (!meta.inTrade) {
            // Case A: Active valid Day 1 and not yet broken
            if (meta.activeDay1Bar >= 0 && !meta.daTungThungDay) {
                const barsSinceD1 = (prevIdx + 1) - meta.activeDay1Bar;
                if (dir.phase !== 'RALLY_ATTEMPT') {
                    dir.phase = 'RALLY_ATTEMPT';
                    dir.rallyOutcome = pickRallyOutcome(prev.c, regime, prof);
                    if (dir.rallyOutcome === 'FTD_EARLY_STRONG') {
                        dir.rallyTriggerOffset = meta.activeDay1IsSpecial ? 1 : 2;
                    } else if (dir.rallyOutcome === 'FTD_WEAK' || dir.rallyOutcome === 'FTD_STRONG') {
                        dir.rallyTriggerOffset = pickRallyOffset(meta.activeDay1IsSpecial, regime, prof);
                    } else if (dir.rallyOutcome === 'DAY1_FAIL_BREAK') {
                        dir.rallyTriggerOffset = isCalm ? randInt(1, 7) : randInt(1, 4);
                    } else {
                        // DAY1_FAIL_TIMEOUT: exceeds 24-bar (or 23-bar special) FTD window
                        dir.rallyTriggerOffset = 26;
                    }
                }

                const minSafeLow = Math.max(roundPrice(meta.activeDay1Low + 0.05), roundPrice(meta.activeDay1Low * 1.003));

                if (dir.rallyOutcome === 'DAY1_FAIL_BREAK' && barsSinceD1 >= dir.rallyTriggerOffset) {
                    let day1BreakPending = false;
                    skipShapeStyle = true;
                    mustKeepVolAbovePrev = true;
                    const floorProb = Math.min(0.45, isCalm ? prof.calmLimitFloor : ((isShock ? 0.09 : 0.03) * prof.floorMult));
                    if (prev.c >= 7.5 && floorP < meta.activeDay1Low && Math.random() < floorProb) {
                        open = clampToLimit(prev.c * rand(isShock ? 0.962 : 0.985, 1.002), floorP, ceilP);
                        low = floorP;
                        close = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(0.994, 1.008)), floorP, ceilP);
                        vol = surgeVol(1.18, 1.48, 1.30, 1.85);
                        limitMode = -1;
                    } else {
                        if (floorP >= meta.activeDay1Low) {
                            // The +-7% floor sits above Day 1 low, so this bar cannot break it: fade toward Day 1 low and keep the break pending
                            // (breaking Day 1 low on a later bar), instead of flipping to DOWNTREND with Day 1 still intact (re-rolled FTD)
                            skipShapeStyle = false;
                            mustKeepVolAbovePrev = false;
                            const fadeFloor = Math.max(floorP, minSafeLow);
                            guardLowFloor = fadeFloor;
                            open = clampToLimit(Math.max(fadeFloor, open), floorP, ceilP);
                            close = clampToLimit(Math.max(fadeFloor, prev.c * (1 - rand(isCalm ? 0.006 : 0.014, isCalm ? 0.016 : 0.032))), floorP, ceilP);
                            low = clampToLimit(Math.max(fadeFloor, Math.min(open, close) * rand(0.992, 0.998)), floorP, ceilP);
                            high = clampToLimit(Math.max(open, close) * rand(1.002, 1.010), floorP, ceilP);
                            vol = Math.round(volRef * rand(0.84, 1.18));
                            day1BreakPending = true;
                        } else {
                            const wantGapBreak = !isCalm && floorP < prev.l - 0.10 && Math.random() < (isShock ? 0.22 : 0.09);
                            if (wantGapBreak) {
                                open = clampToLimit(Math.min(prev.l - 0.05, prev.c * rand(0.955, 0.982)), floorP, ceilP);
                            }
                            const breakLow = clampToLimit(Math.min(meta.activeDay1Low - 0.05, meta.activeDay1Low * rand(isCalm ? 0.986 : (isShock ? 0.962 : 0.975), 0.996)), floorP, ceilP);
                            low = breakLow;
                            close = clampToLimit(Math.min(meta.activeDay1Low - 0.05, Math.max(low, open * rand(0.982, 0.996))), floorP, ceilP);
                            if (wantGapBreak && Math.random() < 0.58 && Math.max(open, close) <= prev.l - 0.05) {
                                high = clampToLimit(Math.min(prev.l - 0.05, Math.max(open, close) * rand(1.000, 1.006)), floorP, ceilP);
                                preserveTrueGap = true;
                            } else {
                                high = clampToLimit(Math.max(open, close) * rand(1.003, 1.014), floorP, ceilP);
                            }
                            vol = surgeVol(1.05, 1.28, 1.02, 1.38);
                        }
                    }
                    if (!day1BreakPending) {
                        dir.phase = 'DOWNTREND';
                        dir.phaseBarsLeft = prev.c > prof.highGuard * 0.9 ? randInt(5, 9) : randInt(3, 7);
                    }
                } else if (dir.rallyOutcome === 'FTD_EARLY_STRONG' && barsSinceD1 === dir.rallyTriggerOffset) {
                    guardLowFloor = minSafeLow;
                    preserveUpperHalfClose = true;
                    skipShapeStyle = true;
                    mustKeepVolAbovePrev = true;
                    const ceilProb = Math.min(0.48, isCalm ? prof.calmLimitCeil : ((isShock ? 0.08 : 0.05) * prof.ceilMult));
                    if (Math.random() < ceilProb) {
                        open = clampToLimit(Math.max(minSafeLow, prev.c * rand(1.000, 1.024)), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.995, 1.012))), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        vol = surgeVol(1.22, 1.55, 1.40, 1.95);
                        limitMode = 1;
                    } else {
                        const wantGapUp = ceilP > prev.h + 0.15 && Math.random() < (isCalm ? 0.06 : 0.11);
                        close = clampToLimit(prev.c * rand(isCalm ? 1.031 : 1.033, isCalm ? 1.042 : 1.054), floorP, ceilP);
                        if (close < prev.c * 1.03 && roundPrice(close + 0.05) <= ceilP) close = roundPrice(close + 0.05);
                        if (wantGapUp) {
                            open = clampToLimit(Math.min(close, Math.max(prev.h + 0.05, prev.c * rand(1.014, 1.028))), floorP, ceilP);
                            low = clampToLimit(Math.max(minSafeLow, Math.min(open, Math.max(prev.h + 0.05, open * 0.997))), floorP, ceilP);
                            preserveTrueGap = low > prev.h;
                        } else {
                            open = clampToLimit(Math.max(minSafeLow, open), floorP, ceilP);
                            low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.993, 1.004))), floorP, ceilP);
                        }
                        high = clampToLimit(close * rand(1.000, 1.010), floorP, ceilP);
                        vol = surgeVol(1.15, 1.42, 1.32, 1.72);
                    }
                } else if (dir.rallyOutcome === 'FTD_STRONG' && barsSinceD1 >= dir.rallyTriggerOffset) {
                    guardLowFloor = minSafeLow;
                    preserveUpperHalfClose = true;
                    skipShapeStyle = true;
                    mustKeepVolAbovePrev = true;
                    const ceilProb = Math.min(0.45, isCalm ? prof.calmLimitCeil : ((isShock ? 0.07 : 0.04) * prof.ceilMult));
                    if (Math.random() < ceilProb) {
                        open = clampToLimit(Math.max(minSafeLow, prev.c * rand(0.998, 1.022)), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.994, 1.008))), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        vol = surgeVol(1.20, 1.52, 1.38, 1.90);
                        limitMode = 1;
                    } else {
                        const wantGapUp = ceilP > prev.h + 0.15 && Math.random() < (isCalm ? 0.05 : 0.10);
                        close = clampToLimit(prev.c * rand(isCalm ? 1.021 : 1.024, isCalm ? 1.034 : 1.052), floorP, ceilP);
                        if (close < prev.c * 1.02 && roundPrice(close + 0.05) <= ceilP) close = roundPrice(close + 0.05);
                        if (wantGapUp) {
                            open = clampToLimit(Math.min(close, Math.max(prev.h + 0.05, prev.c * rand(1.012, 1.026))), floorP, ceilP);
                            low = clampToLimit(Math.max(minSafeLow, Math.min(open, Math.max(prev.h + 0.05, open * 0.997))), floorP, ceilP);
                            preserveTrueGap = low > prev.h;
                        } else {
                            open = clampToLimit(Math.max(minSafeLow, open), floorP, ceilP);
                            low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.993, 1.004))), floorP, ceilP);
                        }
                        high = clampToLimit(close * rand(1.000, 1.009), floorP, ceilP);
                        if (close <= (high + low) / 2) high = clampToLimit(close + 0.05, floorP, ceilP);
                        if (close <= (high + low) / 2) high = close;
                        vol = surgeVol(1.14, 1.38, 1.32, 1.68);
                    }
                } else if (dir.rallyOutcome === 'FTD_WEAK' && barsSinceD1 >= dir.rallyTriggerOffset) {
                    guardLowFloor = minSafeLow;
                    skipShapeStyle = true;
                    mustKeepVolAbovePrev = true;
                    isWeakFtdBar = true;
                    open = clampToLimit(Math.max(minSafeLow, open), floorP, ceilP);
                    const canLowVolStrongPrice = Math.max(prev.v, maV20) < maV20 * 1.16;
                    if (canLowVolStrongPrice && Math.random() < 0.35) {
                        close = clampToLimit(prev.c * rand(1.020, isCalm ? 1.026 : 1.032), floorP, ceilP);
                        if (close < prev.c * 1.015 && roundPrice(close + 0.05) <= ceilP) close = roundPrice(close + 0.05);
                        const minV = Math.max(prev.v * 1.04, maV20 * 1.05);
                        const maxV = Math.max(minV, Math.floor(maV20 * 1.21));
                        vol = Math.round(rand(minV, maxV));
                    } else {
                        let weakClose = clampToLimit(prev.c * rand(1.0155, 1.0194), floorP, ceilP);
                        if (weakClose < prev.c * 1.015 && roundPrice(weakClose + 0.05) <= ceilP) {
                            weakClose = roundPrice(weakClose + 0.05);
                        }
                        if (weakClose >= prev.c * 1.02 && roundPrice(weakClose - 0.05) >= prev.c * 1.015) {
                            weakClose = roundPrice(weakClose - 0.05);
                        }
                        close = weakClose;
                        vol = Math.round(Math.max(prev.v * rand(1.05, 1.18), maV20 * rand(1.06, 1.20)));
                    }
                    low = clampToLimit(Math.max(minSafeLow, Math.min(open, prev.c * rand(0.993, 1.003))), floorP, ceilP);
                    high = clampToLimit(close * rand(1.003, 1.014), floorP, ceilP);
                    if (close >= prev.c * 1.02 && vol >= maV20 * 1.23) {
                        high = clampToLimit(Math.max(high, 2 * close - low + 0.05), floorP, ceilP);
                    }
                } else {
                    // Intermediate rally attempt / W-bottom retest / 24-bar timeout box (supports late Day 7..22 FTDs)
                    guardLowFloor = minSafeLow;
                    open = clampToLimit(Math.max(minSafeLow, open), floorP, ceilP);
                    const boxTarget = meta.activeDay1Low * (dir.rallyOutcome === 'DAY1_FAIL_BREAK' ? (isCalm ? 1.010 : 1.016) : (isCalm ? 1.026 : 1.040));
                    const driftPull = (boxTarget - prev.c) / prev.c * 0.24;
                    const tightRoll = isCalm ? 0.72 : (dir.rallyOutcome === 'DAY1_FAIL_TIMEOUT' ? 0.54 : 0.55);
                    if (Math.random() < tightRoll) {
                        isTightBase = true;
                        const span = isCalm ? 0.0048 : 0.0095;
                        const pct = Math.max(-0.010, Math.min(0.010, rand(-span, span) + driftPull));
                        close = clampToLimit(Math.max(minSafeLow, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, close) * rand(isCalm ? 0.996 : 0.992, 0.999)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, isCalm ? 1.005 : 1.009), floorP, ceilP);
                        vol = dryVol(false, 0.54, 0.80);
                    } else {
                        const upBias = prev.c < boxTarget ? (Math.random() < 0.62) : (Math.random() < 0.38);
                        let pct = isCalm
                            ? (upBias ? rand(0.004, 0.012) : rand(-0.012, -0.004))
                            : (upBias ? rand(0.009, 0.023) : rand(-0.024, -0.009));
                        if (nearMA50) {
                            if (belowMA50 && Math.random() < 0.55) pct = isCalm ? rand(-0.013, -0.005) : rand(-0.026, -0.011);
                            else if (!belowMA50 && Math.random() < 0.55) pct = isCalm ? rand(0.005, 0.012) : rand(0.011, 0.024);
                        }
                        close = clampToLimit(Math.max(minSafeLow, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(minSafeLow, Math.min(open, close) * rand(isCalm ? 0.993 : 0.987, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, isCalm ? 1.008 : 1.015), floorP, ceilP);
                        vol = dryVol(false, 0.60, 0.92);
                    }
                    if (close >= prev.c * 1.014) {
                        // Keep strictly below MA_V20 (sufficient to prevent premature FTD without crushing volume below 0.5x MA_V20)
                        vol = Math.round(Math.min(maV20 * rand(0.62, 0.88), volRef * rand(0.62, 0.90)));
                        if (vol >= Math.min(prev.v, maV20) && vol >= maV20 * 0.95) {
                            vol = Math.max(minDryVolFloor, Math.round(maV20 * 0.88));
                        }
                        if (vol >= maV20) {
                            close = clampToLimit(Math.max(minSafeLow, roundPrice(prev.c * 1.012)), floorP, ceilP);
                        }
                    }
                }
            } else {
                // Case B: Out-of-trade & no active Day 1 -> DRIFT_NO_FTD (quiet bull/sideways) OR DOWNTREND to fresh Day 1
                if (meta.lastSellBar >= 0 && dir.lastHandledSellBar !== meta.lastSellBar) {
                    dir.lastHandledSellBar = meta.lastSellBar;
                    const driftProb = (prev.c <= 52.0)
                        ? (isCalm ? 0.40 : (isHot ? 0.22 : 0.0))
                        : 0.0;
                    if (Math.random() < driftProb) {
                        dir.phase = 'DRIFT_NO_FTD';
                        dir.driftMode = (prev.c < 45.0 && Math.random() < 0.64) ? 'SLOW_UP' : 'SIDEWAYS';
                        // SLOW_UP runs 31..55 bars so LLV30 rides up with the bull drift (>30 bars past lastSellBar)
                        dir.phaseBarsLeft = dir.driftMode === 'SLOW_UP' ? randInt(31, 55) : randInt(16, 42);
                        dir.driftAnchor = prev.c;
                    } else {
                        dir.phase = 'DOWNTREND';
                        dir.phaseBarsLeft = prev.c > 38 ? randInt(6, 11) : randInt(4, 8);
                    }
                } else if (
                    dir.phase !== 'DOWNTREND' &&
                    dir.phase !== 'DRIFT_NO_FTD' &&
                    dir.phase !== 'DAY1_SPEC2' &&
                    dir.phase !== 'DAY1_SPEC3'
                ) {
                    dir.phase = 'DOWNTREND';
                    dir.phaseBarsLeft = prev.c > 38 ? randInt(6, 10) : randInt(4, 8);
                }

                if (dir.phase === 'DRIFT_NO_FTD') {
                    if (dir.phaseBarsLeft > 0) {
                        dir.phaseBarsLeft--;
                        const curRefLow = computeCurrentRefLow(bars, prevIdx, meta.lastSellBar);
                        const safeNoD1 = Math.min(ceilP, Math.max(floorP, roundPrice(curRefLow + 0.05)));
                        guardLowFloor = safeNoD1;
                        open = clampToLimit(Math.max(safeNoD1, open), floorP, ceilP);

                        const barsSinceSell = meta.lastSellBar >= 0 ? ((prevIdx + 1) - meta.lastSellBar) : 99;
                        let pct;
                        if (barsSinceSell <= 2) {
                            isTightBase = true;
                            pct = rand(-0.004, 0.004);
                        } else if (dir.driftMode === 'SLOW_UP') {
                            const upRoll = Math.random();
                            if (upRoll < 0.40) {
                                isTightBase = true;
                                pct = rand(-0.0035, 0.0050);
                            } else if (upRoll < 0.74) {
                                pct = isCalm ? rand(0.0045, 0.0135) : rand(0.0065, 0.0195);
                            } else {
                                pct = isCalm ? rand(-0.0070, -0.0015) : rand(-0.0110, -0.0025);
                            }
                        } else {
                            isTightBase = Math.random() < 0.62;
                            const pull = (dir.driftAnchor * 1.015 - prev.c) / prev.c * 0.25;
                            const span = isCalm ? 0.0065 : 0.0115;
                            pct = Math.max(-0.016, Math.min(0.016, rand(-span, span) + pull));
                        }
                        close = clampToLimit(Math.max(safeNoD1, prev.c * (1 + pct)), floorP, ceilP);
                        if (barsSinceSell <= 2 && meta.lastSellBar >= 0) {
                            const maxNoSpec = roundPrice(bars[meta.lastSellBar].l * 1.017);
                            if (close > maxNoSpec && maxNoSpec >= safeNoD1) {
                                close = clampToLimit(maxNoSpec, floorP, ceilP);
                            }
                        }
                        low = clampToLimit(Math.max(safeNoD1, Math.min(open, close) * rand(0.995, 0.999)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, isCalm ? 1.006 : 1.011), floorP, ceilP);
                        vol = Math.round(volRef * rand(isTightBase ? 0.50 : 0.65, isTightBase ? 0.82 : 1.05));
                    } else {
                        dir.phase = 'DOWNTREND';
                        // After SLOW_UP (>30 bars), a shallow 2-4 bar pullback creates a higher-low Day 1 preserving the rally
                        dir.phaseBarsLeft = dir.driftMode === 'SLOW_UP' ? randInt(2, 4) : randInt(4, 8);
                    }
                }

                if (dir.phase === 'DAY1_SPEC2') {
                    skipShapeStyle = true;
                    low = clampToLimit(prev.l * rand(1.002, 1.012), floorP, ceilP);
                    close = clampToLimit(Math.max(prev.c * 1.015, prev.l * rand(1.023, isCalm ? 1.034 : 1.045)), floorP, ceilP);
                    high = clampToLimit(close * rand(1.002, 1.012), floorP, ceilP);
                    vol = Math.round(volRef * rand(0.85, 1.28));
                    dir.phase = 'RALLY_ATTEMPT';
                } else if (dir.phase === 'DAY1_SPEC3') {
                    skipShapeStyle = true;
                    dir.spec3Step++;
                    if (dir.spec3Step === 1) {
                        isTightBase = true;
                        low = clampToLimit(prev.l * rand(1.002, 1.010), floorP, ceilP);
                        close = clampToLimit(prev.c * rand(0.992, 1.005), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.002, 1.009), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.52, 0.85));
                    } else {
                        const baseL = bars[prevIdx - 1].l;
                        low = clampToLimit(baseL * rand(1.003, 1.014), floorP, ceilP);
                        close = clampToLimit(Math.max(prev.c * 1.014, baseL * rand(1.023, isCalm ? 1.034 : 1.045)), floorP, ceilP);
                        high = clampToLimit(close * rand(1.002, 1.012), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.85, 1.28));
                        dir.phase = 'RALLY_ATTEMPT';
                        dir.spec3Step = 0;
                    }
                } else if (dir.phase === 'DOWNTREND' && dir.phaseBarsLeft > 0) {
                    dir.phaseBarsLeft--;
                    const dtRoll = Math.random();
                    let pct;
                    if (isCalm) {
                        pct = dtRoll < 0.30
                            ? rand(0.002, 0.009)
                            : (dtRoll < 0.62 ? rand(-0.005, 0.002) : rand(-0.016, -0.005));
                        if (dtRoll >= 0.30 && dtRoll < 0.62) isTightBase = true;
                    } else if (isShock) {
                        pct = dtRoll < 0.24
                            ? rand(0.010, 0.032)
                            : (dtRoll < 0.36 ? rand(-0.008, 0.004) : rand(-0.044, -0.014));
                    } else {
                        pct = dtRoll < 0.32
                            ? rand(0.004, 0.018)
                            : (dtRoll < 0.54 ? rand(-0.006, 0.004) : rand(-0.030, -0.008));
                        if (dtRoll >= 0.32 && dtRoll < 0.54) isTightBase = true;
                    }

                    let floorHit = false;
                    const baseFloorProb = Math.min(0.40, isCalm ? (prof.calmLimitFloor * 0.5) : ((isShock ? 0.09 : 0.03) * prof.floorMult));
                    if (prev.c < 7.5) {
                        dir.phaseBarsLeft = 0;
                        pct = rand(-0.014, -0.005);
                    } else if (nearMA50 && !belowMA50) {
                        if (Math.random() < 0.52) {
                            if (prev.c >= 8.0 && !isCalm && Math.random() < Math.min(0.45, (isShock ? 0.28 : 0.14) * Math.sqrt(prof.floorMult))) {
                                floorHit = true;
                            } else {
                                pct = isCalm ? rand(-0.018, -0.008) : rand(-0.042, -0.016);
                                vol = Math.round(volRef * rand(1.05, 1.42));
                                isTightBase = false;
                            }
                        } else {
                            dir.phaseBarsLeft = 0;
                        }
                    } else if (prev.c >= 8.0 && pct < -0.012 && Math.random() < baseFloorProb) {
                        floorHit = true;
                    }

                    if (floorHit) {
                        isTightBase = false;
                        skipShapeStyle = true;
                        open = clampToLimit(prev.c * rand(isShock ? 0.958 : 0.984, 1.004), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(0.995, 1.008)), floorP, ceilP);
                        vol = surgeVol(1.12, 1.42, 1.25, 1.75);
                        limitMode = -1;
                    } else if (isTightBase) {
                        close = clampToLimit(prev.c * (1 + pct), floorP, ceilP);
                        low = clampToLimit(Math.min(open, close) * rand(isCalm ? 0.996 : 0.993, 0.999), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, isCalm ? 1.005 : 1.009), floorP, ceilP);
                        vol = dryVol(false, 0.56, 0.84);
                    } else {
                        const wantGapDn = pct < -0.015 && !isCalm && floorP < prev.l - 0.10 && Math.random() < (isShock ? 0.18 : 0.06);
                        if (wantGapDn) {
                            open = clampToLimit(Math.min(prev.l - 0.05, prev.c * rand(0.956, 0.984)), floorP, ceilP);
                        }
                        close = clampToLimit(prev.c * (1 + pct), floorP, ceilP);
                        low = clampToLimit(Math.min(open, close) * rand(isCalm ? 0.994 : 0.988, 0.998), floorP, ceilP);
                        if (wantGapDn && Math.max(open, close) <= prev.l - 0.05 && Math.random() < 0.55) {
                            high = clampToLimit(Math.min(prev.l - 0.05, Math.max(open, close) * rand(1.000, 1.005)), floorP, ceilP);
                            preserveTrueGap = true;
                            skipShapeStyle = true;
                        } else {
                            high = clampToLimit(Math.max(open, close) * rand(1.003, isCalm ? 1.008 : 1.015), floorP, ceilP);
                        }
                        vol = Math.round(volRef * (pct < 0 ? rand(0.70, 1.18) : rand(0.55, 0.92)));
                    }
                } else if (dir.phase === 'DOWNTREND') {
                    // Create a fresh Day 1 at a new 30-bar / post-sell low
                    skipShapeStyle = true;
                    const refLow = computeCurrentRefLow(bars, prevIdx, meta.lastSellBar);
                    const newLow = clampToLimit(
                        Math.min(refLow - 0.05, refLow * rand(isCalm ? 0.988 : 0.980, 0.996), prev.c * rand(isCalm ? 0.982 : 0.968, 0.992)),
                        floorP,
                        ceilP
                    );
                    if (!isCalm && Math.random() < (isShock ? 0.42 : 0.16)) {
                        open = clampToLimit(Math.max(newLow, prev.c * rand(0.958, 0.982)), floorP, ceilP);
                    }
                    const patternRoll = Math.random();
                    if (patternRoll < 0.66) {
                        low = newLow;
                        const bRoll = Math.random();
                        const bouncePct = (!isCalm && bRoll < 0.05)
                            ? rand(0.055, 0.085)
                            : (bRoll < 0.54 ? rand(0.021, isCalm ? 0.030 : 0.042) : rand(0.0155, 0.0195));
                        close = clampToLimit(low * (1 + bouncePct), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.002, 1.011), floorP, ceilP);
                        if (!isCalm && close === ceilP) {
                            high = ceilP;
                            limitMode = 1;
                        }
                        vol = Math.round(volRef * (limitMode === 1 ? rand(1.30, 1.80) : rand(0.82, 1.32)));
                    } else if (patternRoll < 0.86) {
                        low = newLow;
                        high = clampToLimit(Math.max(open, prev.c * rand(1.003, 1.012)), floorP, ceilP);
                        close = clampToLimit(low + (high - low) * rand(0.10, 0.35), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.80, 1.18));
                        dir.phase = 'DAY1_SPEC2';
                    } else {
                        low = newLow;
                        high = clampToLimit(Math.max(open, prev.c * rand(1.003, 1.012)), floorP, ceilP);
                        close = clampToLimit(low + (high - low) * rand(0.10, 0.35), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.80, 1.18));
                        dir.phase = 'DAY1_SPEC3';
                        dir.spec3Step = 0;
                    }
                }
            }
        } else {
            // IN TRADE: UPTREND_TO_PP5 (including 100+ bar Mega-Waves), CHOP_TO_PP5 (flat/low-gain PP5), FTD_FAIL_FAST, or FTD_FAIL_SLOW
            const barsInTrade = (prevIdx + 1) - meta.lastBuyBar;
            if (dir.phase !== 'IN_TRADE') {
                dir.phase = 'IN_TRADE';
                dir.entryClose = bars[meta.lastBuyBar] ? bars[meta.lastBuyBar].c : prev.c;
                dir.tradeOutcome = pickTradeOutcome(meta.lastBuyWasStrong, prev.c, regime, prof);
                dir.isMegaWave = false;
                if (dir.tradeOutcome === 'FTD_FAIL_FAST') {
                    dir.impulseBars = 0;
                    dir.tradeBarsToAct = randInt(2, 6);
                } else if (dir.tradeOutcome === 'FTD_FAIL_SLOW') {
                    dir.impulseBars = 0;
                    dir.tradeBarsToAct = randInt(10, 24);
                } else if (dir.tradeOutcome === 'CHOP_TO_PP5') {
                    dir.impulseBars = 0;
                    dir.chopAnchor = dir.entryClose;
                    dir.chopCap = roundPrice(dir.entryClose * rand(1.018, 1.044));
                    dir.topBars = 0;
                    dir.topWarm = randInt(6, 14);
                } else {
                    const tierRoll = Math.random();
                    dir.waveTier = tierRoll < prof.waveS ? 'S' : (tierRoll < prof.waveM ? 'M' : 'L');
                    dir.isMegaWave = dir.waveTier === 'L' && prev.c < prof.highGuard * 0.92 && Math.random() < prof.megaProb;
                    if (dir.waveTier === 'S') {
                        dir.impulseBars = randInt(3, 7);
                        dir.legsLeft = 0;
                    } else if (dir.waveTier === 'M') {
                        dir.impulseBars = randInt(6, 12);
                        dir.legsLeft = Math.random() < 0.5 ? 0 : 1;
                    } else {
                        dir.impulseBars = dir.isMegaWave
                            ? randInt(9, 14)
                            : (prev.c < prof.lowGuard * 1.2 ? randInt(8, 13) : (prev.c > prof.highGuard ? randInt(4, 7) : randInt(6, 11)));
                        dir.legsLeft = dir.isMegaWave
                            ? randInt(3, 5)
                            : (prev.c < prof.lowGuard * 1.2
                                ? randInt(1, 2)
                                : (prev.c > prof.highGuard ? (Math.random() < 0.6 ? 0 : 1) : (Math.random() < 0.15 ? 0 : randInt(1, 2))));
                    }
                    dir.tradeBarsToAct = dir.impulseBars + 1;
                    dir.sub = 'IMPULSE';
                    dir.subLen = dir.impulseBars;
                    dir.subBars = 0;
                    dir.legBase = prev.c;
                    dir.legPeak = prev.c;
                    dir.kick = false;
                    dir.topBars = 0;
                    dir.topWarm = dir.isMegaWave ? randInt(6, 12) : (dir.waveTier === 'S' ? randInt(2, 5) : (dir.waveTier === 'M' ? randInt(4, 9) : randInt(5, 12)));
                }
            }

            const isFailPath = dir.tradeOutcome === 'FTD_FAIL_FAST' || dir.tradeOutcome === 'FTD_FAIL_SLOW';
            const isChopPP5 = dir.tradeOutcome === 'CHOP_TO_PP5';
            const isUp = dir.tradeOutcome === 'UPTREND_TO_PP5';
            const safeFloor = Math.max(
                roundPrice(Math.max(meta.activeDay1Low, meta.lastFtdLow) + 0.05),
                roundPrice(Math.max(meta.activeDay1Low, meta.lastFtdLow) * 1.006)
            );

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
                            dir.topWarm = dir.isMegaWave ? randInt(6, 12) : randInt(4, 8);
                        }
                    } else if (dir.sub === 'SHAKE') {
                        dir.sub = 'BASE';
                        dir.subLen = dir.isMegaWave ? randInt(4, 8) : randInt(3, 6);
                    } else {
                        dir.sub = 'IMPULSE';
                        dir.subLen = dir.isMegaWave ? randInt(7, 12) : randInt(4, 8);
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

            if (isFailPath) {
                if (barsInTrade < dir.tradeBarsToAct) {
                    guardLowFloor = safeFloor;
                    open = clampToLimit(Math.max(safeFloor, open), floorP, ceilP);
                    const capClose = roundPrice(Math.max(safeFloor + 0.05, dir.entryClose * (isCalm ? 1.028 : 1.042)));
                    const midTarget = (safeFloor + capClose) * 0.5;
                    const pull = (midTarget - prev.c) / prev.c * 0.28;
                    isTightBase = Math.random() < (isCalm ? 0.68 : 0.48);
                    const span = isCalm ? 0.0065 : 0.0135;
                    const pct = rand(-span, span) + pull;
                    close = clampToLimit(Math.min(capClose, Math.max(safeFloor, prev.c * (1 + pct))), floorP, ceilP);
                    low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(0.993, 0.999)), floorP, ceilP);
                    high = clampToLimit(Math.min(capClose * 1.004, Math.max(open, close) * rand(1.002, 1.010)), floorP, ceilP);
                    if (close < prev.c * 0.998 && meta.currentDistCount >= (prof.failDryAfter !== undefined ? prof.failDryAfter : 2)) {
                        vol = dryVol(true, 0.54, 0.84);
                    } else {
                        vol = Math.round(volRef * rand(0.68, 1.06));
                    }
                } else if (prev.c > meta.lastFtdLow * (isCalm ? 1.020 : 1.035)) {
                    const fadeFloor = roundPrice(meta.lastFtdLow * 1.005);
                    guardLowFloor = fadeFloor;
                    open = clampToLimit(Math.max(fadeFloor, open), floorP, ceilP);
                    close = clampToLimit(Math.max(fadeFloor, prev.c * (1 - rand(isCalm ? 0.006 : 0.012, isCalm ? 0.016 : 0.028))), floorP, ceilP);
                    low = clampToLimit(Math.max(fadeFloor, Math.min(open, close) * rand(0.992, 0.998)), floorP, ceilP);
                    high = clampToLimit(Math.max(open, close) * rand(1.002, 1.010), floorP, ceilP);
                    if (prof.failDryAfter !== undefined && close < prev.c * 0.998 && meta.currentDistCount >= prof.failDryAfter) {
                        vol = dryVol(true, 0.54, 0.84);
                    } else {
                        vol = Math.round(volRef * rand(0.84, 1.18));
                    }
                } else {
                    skipShapeStyle = true;
                    mustKeepVolAbovePrev = true;
                    const floorProb = Math.min(0.45, isCalm ? prof.calmLimitFloor : ((isShock ? 0.09 : 0.03) * prof.floorMult));
                    if (prev.c >= 8.0 && floorP < meta.lastFtdLow && Math.random() < floorProb) {
                        open = clampToLimit(prev.c * rand(isShock ? 0.960 : 0.985, 1.003), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(0.996, 1.010)), floorP, ceilP);
                        vol = surgeVol(1.18, 1.48, 1.30, 1.85);
                        limitMode = -1;
                    } else {
                        const aboveD1Floor = roundPrice(meta.activeDay1Low + 0.05);
                        const maxBreakClose = roundPrice(meta.lastFtdLow - 0.05);
                        if (maxBreakClose >= Math.max(floorP, aboveD1Floor) && Math.random() < 0.82) {
                            close = clampToLimit(
                                Math.max(aboveD1Floor, Math.min(maxBreakClose, meta.lastFtdLow * rand(isCalm ? 0.988 : 0.976, 0.997))),
                                floorP,
                                ceilP
                            );
                            if (close >= meta.lastFtdLow && roundPrice(close - 0.05) >= floorP) close = roundPrice(close - 0.05);
                            open = clampToLimit(Math.max(aboveD1Floor, open), floorP, ceilP);
                            low = clampToLimit(Math.max(aboveD1Floor, close * rand(0.993, 0.999)), floorP, ceilP);
                        } else {
                            const targetBreak = Math.min(meta.lastFtdLow - 0.05, prev.c * rand(0.965, 0.990));
                            close = clampToLimit(targetBreak, floorP, ceilP);
                            low = clampToLimit(close * rand(0.988, 0.998), floorP, ceilP);
                        }
                        high = clampToLimit(Math.max(open, close, prev.c * rand(0.998, 1.010)), floorP, ceilP);
                        vol = surgeVol(1.06, 1.30, 1.08, 1.45);
                    }
                    dir.phase = 'DOWNTREND';
                    dir.phaseBarsLeft = prev.c > 35 ? randInt(6, 9) : randInt(4, 7);
                }
            } else if (isChopPP5) {
                dir.topBars++;
                const distCount = meta.currentDistCount;
                if (distCount < 4) guardLowFloor = safeFloor;
                const minChopLow = distCount < 4 ? safeFloor : Math.max(floorP, safeFloor);
                open = clampToLimit(Math.max(minChopLow, Math.min(dir.chopCap, open)), floorP, ceilP);

                const wantChopDist = dir.topBars > dir.topWarm && (
                    Math.random() < 0.25 || (distCount >= 1 && Math.random() < 0.18)
                );
                if (wantChopDist && prev.c * 0.997 >= minChopLow) {
                    mustKeepVolAbovePrev = true;
                    close = clampToLimit(Math.max(minChopLow, prev.c * rand(isCalm ? 0.989 : 0.982, 0.997)), floorP, ceilP);
                    if (close >= prev.c * 0.998 && roundPrice(close - 0.05) >= minChopLow) {
                        close = roundPrice(close - 0.05);
                    }
                    low = clampToLimit(Math.max(minChopLow, Math.min(open, close) * rand(0.994, 0.999)), floorP, ceilP);
                    high = clampToLimit(Math.min(dir.chopCap, Math.max(open, close) * rand(1.001, 1.008)), floorP, ceilP);
                    vol = surgeVol(1.04, 1.24, 0.98, 1.32);
                } else {
                    isTightBase = Math.random() < 0.65;
                    const midChop = Math.max(minChopLow + 0.10, Math.min(dir.chopCap, dir.chopAnchor * 1.016));
                    const pull = (midChop - prev.c) / prev.c * 0.30;
                    const span = isCalm ? 0.0055 : 0.0095;
                    close = clampToLimit(
                        Math.min(dir.chopCap, Math.max(minChopLow, prev.c * (1 + rand(-span, span) + pull))),
                        floorP,
                        ceilP
                    );
                    low = clampToLimit(Math.max(minChopLow, Math.min(open, close) * rand(0.994, 0.999)), floorP, ceilP);
                    high = clampToLimit(Math.min(dir.chopCap, Math.max(open, close) * rand(1.001, 1.007)), floorP, ceilP);
                    if (close < prev.c) {
                        vol = dryVol(true, 0.54, 0.84);
                    } else {
                        vol = Math.round(volRef * rand(0.66, 1.02));
                    }
                }
            } else {
                const distCount = meta.currentDistCount;
                const distProb = prev.c > prof.highGuard ? 0.44 : (isCalm ? 0.30 : 0.36);
                const wantDist = inTop && dir.topBars > dir.topWarm && (
                    Math.random() < distProb ||
                    (distCount >= 1 && Math.random() < 0.24)
                );

                let ma50Action = 'NONE';
                if (nearMA50 && !kickBar && !inShake && !inBase) {
                    if (belowMA50) {
                        ma50Action = Math.random() < (inImpulse ? 0.22 : 0.55) ? 'REJECT_MA50' : 'BREAK_ABOVE_MA50';
                    } else {
                        ma50Action = Math.random() < (inImpulse ? 0.90 : 0.45) ? 'BOUNCE_MA50' : 'BREAK_BELOW_MA50';
                    }
                }

                if (distCount < 4) {
                    guardLowFloor = safeFloor;
                }
                open = clampToLimit(Math.max(guardLowFloor, open), floorP, ceilP);

                if (ma50Action === 'BREAK_ABOVE_MA50') {
                    const ceilProb = Math.min(0.45, isCalm ? prof.calmLimitCeil : ((isHot ? 0.05 : 0.06) * prof.ceilMult));
                    if (prev.c < 65 && Math.random() < ceilProb) {
                        skipShapeStyle = true;
                        mustKeepVolAbovePrev = true;
                        open = clampToLimit(Math.max(safeFloor, prev.c * rand(0.998, 1.016)), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * 0.994)), floorP, ceilP);
                        vol = surgeVol(1.15, 1.45, 1.30, 1.80);
                        limitMode = 1;
                    } else {
                        close = clampToLimit(
                            Math.max(ma50 * rand(1.008, isCalm ? 1.020 : 1.034), prev.c * rand(isCalm ? 1.009 : 1.018, isCalm ? 1.022 : 1.042)),
                            floorP,
                            ceilP
                        );
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * 0.994)), floorP, ceilP);
                        high = clampToLimit(close * rand(1.002, 1.012), floorP, ceilP);
                        vol = Math.round(volRef * rand(1.05, 1.42));
                    }
                } else if (ma50Action === 'REJECT_MA50') {
                    mustKeepVolAbovePrev = true;
                    high = clampToLimit(ma50 * rand(1.002, 1.010), floorP, ceilP);
                    close = clampToLimit(Math.max(safeFloor, prev.c * rand(isCalm ? 0.984 : 0.968, 0.994)), floorP, ceilP);
                    low = clampToLimit(Math.max(guardLowFloor, Math.min(close, open) * rand(0.990, 0.998)), floorP, ceilP);
                    vol = surgeVol(1.05, 1.25, 1.00, 1.32);
                } else if (ma50Action === 'BOUNCE_MA50') {
                    low = clampToLimit(Math.max(safeFloor, ma50 * rand(0.994, 1.003)), floorP, ceilP);
                    close = clampToLimit(Math.max(prev.c * rand(isCalm ? 1.006 : 1.014, isCalm ? 1.018 : 1.036), ma50 * 1.012), floorP, ceilP);
                    high = clampToLimit(close * rand(1.002, 1.012), floorP, ceilP);
                    vol = Math.round(volRef * rand(0.90, 1.30));
                } else if (ma50Action === 'BREAK_BELOW_MA50') {
                    mustKeepVolAbovePrev = true;
                    const floorProb = Math.min(0.45, isCalm ? prof.calmLimitFloor : ((isShock ? 0.08 : 0.03) * prof.floorMult));
                    if (prev.c >= 8.0 && floorP >= guardLowFloor && Math.random() < floorProb) {
                        skipShapeStyle = true;
                        open = clampToLimit(prev.c * rand(0.985, 1.004), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, ma50 * 1.004, prev.c * 1.002), floorP, ceilP);
                        vol = surgeVol(1.15, 1.45, 1.30, 1.80);
                        limitMode = -1;
                    } else {
                        close = clampToLimit(Math.max(guardLowFloor, ma50 * rand(isCalm ? 0.982 : 0.966, 0.990)), floorP, ceilP);
                        low = clampToLimit(Math.max(guardLowFloor, close * rand(0.990, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close, ma50 * 1.004), floorP, ceilP);
                        vol = surgeVol(1.06, 1.28, 1.08, 1.42);
                    }
                } else if (wantDist) {
                    mustKeepVolAbovePrev = true;
                    const canFloorDist = !isCalm && prev.c >= 8.0 && (distCount >= 4 || floorP >= safeFloor);
                    if (canFloorDist && Math.random() < Math.min(0.42, (isShock ? 0.07 : 0.025) * prof.floorMult)) {
                        skipShapeStyle = true;
                        open = clampToLimit(prev.c * rand(isShock ? 0.962 : 0.986, 1.005), floorP, ceilP);
                        close = floorP;
                        low = floorP;
                        high = clampToLimit(Math.max(open, prev.c * rand(1.000, 1.012)), floorP, ceilP);
                        vol = surgeVol(1.15, 1.45, 1.30, 1.80);
                        limitMode = -1;
                    } else {
                        const mildDist = isCalm || Math.random() < 0.72;
                        close = clampToLimit(
                            prev.c * (isCalm ? rand(0.988, 0.997) : (mildDist ? rand(0.980, 0.997) : rand(0.964, 0.992))),
                            floorP,
                            ceilP
                        );
                        if (close >= prev.c * 0.998 && roundPrice(close - 0.05) >= guardLowFloor) {
                            close = roundPrice(close - 0.05);
                        }
                        if (distCount < 4 && close < safeFloor) {
                            close = clampToLimit(Math.max(safeFloor, prev.c * 0.994), floorP, ceilP);
                        }
                        low = clampToLimit(Math.max(guardLowFloor, Math.min(open, close) * rand(0.990, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, 1.014), floorP, ceilP);
                        vol = surgeVol(1.05, 1.28, 0.98, 1.38);
                    }
                } else if (kickBar) {
                    const wantGapKick = !isCalm && ceilP > prev.h + 0.15 && Math.random() < 0.11;
                    const kickPct = isCalm ? rand(1.009, 1.022) : (dir.isMegaWave ? rand(1.014, 1.032) : rand(1.020, 1.042));
                    close = clampToLimit(Math.max(safeFloor, prev.c * kickPct), floorP, ceilP);
                    if (wantGapKick) {
                        open = clampToLimit(Math.min(close, Math.max(prev.h + 0.05, prev.c * rand(1.010, 1.024))), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, Math.max(prev.h + 0.05, open * 0.997))), floorP, ceilP);
                        preserveTrueGap = low > prev.h;
                        skipShapeStyle = preserveTrueGap;
                    } else {
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * rand(0.994, 1.004))), floorP, ceilP);
                    }
                    high = clampToLimit(close * rand(1.002, 1.010), floorP, ceilP);
                    vol = Math.round(Math.min(volRef * rand(1.12, 1.48), maxBarVolCap));
                } else if (inShake) {
                    if (dir.subBars === 1) {
                        const minDepthRatio = isCalm ? 0.015 : 0.030;
                        const maxDepthRatio = isCalm ? 0.060 : 0.120;
                        const depth = Math.min(
                            Math.max((dir.legPeak - dir.legBase) * rand(0.30, 0.50), dir.legPeak * minDepthRatio),
                            dir.legPeak * maxDepthRatio
                        );
                        let tgt = dir.legPeak - depth;
                        if (Number.isFinite(ma50) && prev.c > ma50) tgt = Math.max(tgt, ma50 * 1.003);
                        dir.shakeTarget = Math.max(tgt, safeFloor * 1.01);
                    }
                    const remainPct = Math.max(0, (prev.c - dir.shakeTarget) / prev.c);
                    let pct;
                    if (remainPct < 0.004) {
                        pct = -rand(0.000, isCalm ? 0.005 : 0.008);
                    } else if (dir.subBars >= dir.subLen) {
                        pct = -Math.min(remainPct, isCalm ? 0.018 : 0.048);
                    } else {
                        pct = -Math.min(remainPct, isCalm ? rand(0.005, 0.014) : rand(0.012, 0.028));
                    }
                    close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                    low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.994 : 0.989, 0.998)), floorP, ceilP);
                    high = clampToLimit(Math.max(open, close) * rand(1.002, 1.010), floorP, ceilP);
                    if (dir.subBars === 1 && Math.random() < (dir.isMegaWave ? 0.60 : 0.55)) {
                        mustKeepVolAbovePrev = true;
                        vol = Math.round(Math.min(Math.max(prev.v * rand(1.03, 1.18), maV20 * rand(0.98, 1.10)), maxBarVolCap));
                    } else {
                        vol = dryVol(close < prev.c * 0.998, 0.55, 0.84);
                    }
                } else if (inBase) {
                    if (dir.subBars === 1) {
                        skipShapeStyle = true;
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + rand(-0.004, isCalm ? 0.007 : 0.012))), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, 1.005), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.984 : 0.972, isCalm ? 0.993 : 0.988)), floorP, ceilP);
                        vol = dryVol(close < prev.c * 0.998, 0.52, 0.80);
                        dir.baseRef = close;
                    } else {
                        isTightBase = true;
                        const dev = (dir.baseRef - prev.c) / prev.c;
                        const span = isCalm ? 0.0048 : 0.0082;
                        const pct = Math.max(-0.010, Math.min(0.010, rand(-span, span) + dev * 0.4));
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.996 : 0.993, 0.999)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, isCalm ? 1.005 : 1.009), floorP, ceilP);
                        vol = dryVol(close < prev.c * 0.998, 0.50, 0.78);
                    }
                } else if (inImpulse) {
                    const roll = Math.random();
                    const ceilProb = Math.min(0.35, isCalm ? (prof.calmLimitCeil * 0.5) : ((dir.isMegaWave ? 0.045 : (isShock ? 0.05 : 0.025)) * prof.ceilMult));
                    const tightProb = isCalm ? 0.44 : 0.28;
                    const pullProb = isCalm ? 0.66 : 0.52;
                    if (prev.c < 65 && roll < ceilProb) {
                        skipShapeStyle = true;
                        mustKeepVolAbovePrev = true;
                        open = clampToLimit(Math.max(safeFloor, prev.c * rand(0.996, 1.015)), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * rand(0.993, 1.004))), floorP, ceilP);
                        vol = surgeVol(1.12, 1.40, 1.25, 1.75);
                        limitMode = 1;
                    } else if (roll < ceilProb + tightProb) {
                        isTightBase = true;
                        const pct = isCalm ? rand(-0.0045, 0.0055) : rand(-0.0075, 0.0095);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.996 : 0.993, 0.999)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, isCalm ? 1.005 : 1.009), floorP, ceilP);
                        vol = dryVol(close < prev.c * 0.998, 0.52, 0.80);
                    } else if (roll < ceilProb + pullProb) {
                        const pct = isCalm ? rand(-0.0095, -0.0025) : rand(-0.023, -0.007);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.994 : 0.989, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, isCalm ? 1.008 : 1.014), floorP, ceilP);
                        vol = dryVol(true, 0.54, 0.84);
                    } else {
                        const pct = isCalm
                            ? rand(0.0035, 0.0125)
                            : (dir.isMegaWave ? rand(0.0075, 0.0235) : rand(0.0115, 0.0375));
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.994 : 0.989, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, isCalm ? 1.008 : 1.014), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.82, 1.24));
                    }
                } else {
                    const roll = Math.random();
                    const ceilProb = Math.min(0.28, isCalm ? 0.0 : (0.035 * prof.ceilMult));
                    if (prev.c < 60 && roll < ceilProb) {
                        skipShapeStyle = true;
                        mustKeepVolAbovePrev = true;
                        open = clampToLimit(Math.max(safeFloor, prev.c * rand(0.996, 1.014)), floorP, ceilP);
                        close = ceilP;
                        high = ceilP;
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, prev.c * rand(0.993, 1.004))), floorP, ceilP);
                        vol = surgeVol(1.10, 1.38, 1.22, 1.70);
                        limitMode = 1;
                    } else if (roll < 0.38) {
                        isTightBase = true;
                        const span = isCalm ? 0.0048 : 0.0085;
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + rand(-span, span))), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.996 : 0.993, 0.999)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.001, isCalm ? 1.005 : 1.009), floorP, ceilP);
                        vol = dryVol(close < prev.c * 0.998, 0.56, 0.84);
                    } else if (roll < 0.80) {
                        const pct = isCalm ? rand(0.0030, 0.0110) : rand(0.008, 0.030);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.994 : 0.989, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, isCalm ? 1.008 : 1.015), floorP, ceilP);
                        vol = Math.round(volRef * rand(0.76, 1.18));
                    } else {
                        const pct = isCalm ? rand(-0.0090, -0.0025) : rand(-0.023, -0.008);
                        close = clampToLimit(Math.max(safeFloor, prev.c * (1 + pct)), floorP, ceilP);
                        low = clampToLimit(Math.max(safeFloor, Math.min(open, close) * rand(isCalm ? 0.994 : 0.989, 0.998)), floorP, ceilP);
                        high = clampToLimit(Math.max(open, close) * rand(1.003, isCalm ? 1.008 : 1.015), floorP, ceilP);
                        vol = dryVol(true, 0.56, 0.86);
                    }
                }
            }
        }

        // Initial OHLC clamp before O(1) Candle Microstructure Shape Stylizer
        const lowFloorGuard = Math.max(floorP, guardLowFloor);
        open = clampToLimit(Math.max(lowFloorGuard, open), floorP, ceilP);
        close = clampToLimit(Math.max(lowFloorGuard, close), floorP, ceilP);
        high = clampToLimit(Math.max(high, open, close), floorP, ceilP);
        low = clampToLimit(Math.max(lowFloorGuard, Math.min(low, open, close)), floorP, ceilP);

        // O(1) Candle Shape Stylizer: keeps O (overnight gap), C & V invariant where possible while unlocking realistic Marubozu, Hammer, Shooting Star & Doji shapes
        // O(1) amplitude calibration: general (non-FSM-critical) bars are calibrated to the selected sector profile.
        // Critical bars (limit locks, FTD, distribution, Day 1, true gaps) are never touched, so every FSM guarantee is preserved.
        if (limitMode === 0 && !skipShapeStyle && !preserveTrueGap && !mustKeepVolAbovePrev && !preserveUpperHalfClose && !isWeakFtdBar) {
            const wickK = isCalm ? prof.wickCalm : (isShock ? prof.wickShock : prof.wickHot);
            const topPlan = Math.max(open, close);
            const botPlan = Math.min(open, close);
            const upWick = Math.max(0, high - topPlan);
            const loWick = Math.max(0, botPlan - low);
            const closeSign = close > prev.c ? 1 : (close < prev.c ? -1 : 0);
            // Slow price-level regulator (log mean reversion toward profile anchor) so long sessions neither sink to the 4.00 floor nor run away
            const levelDrift = Math.max(-0.0028, Math.min(prof.levelUp || 0.0048, prof.drift + prof.revert * Math.log(prof.anchor / prev.c)));
            const svK = Math.exp(dir.volState - prof.svNorm);
            let move = close - prev.c;
            if (move >= 0) {
                move *= (isCalm ? prof.bodyUpCalm : (isShock ? prof.bodyUpShock : prof.bodyUpHot)) * svK;
            } else {
                // Down bars: calibrate amplitude and soften extreme left tail per profile
                move *= (isCalm ? prof.bodyDnCalm : (isShock ? prof.bodyDnShock : prof.bodyDnHot)) * svK;
                const softAbs = prev.c * prof.dnSoft;
                if (-move > softAbs) move = -(softAbs + (-move - softAbs) * prof.dnSoftK);
            }
            // Small down bars occasionally print as small up bars based on profile up-day ratio
            if (move < 0 && -move < prev.c * 0.004 && Math.random() < prof.flip) move = -move * 0.7;
            // Run breaker: very long same-direction close streaks get interrupted by a small counter-move
            let streak = 0;
            const streakDir = prev.c > bars[prevIdx - 1].c ? 1 : (prev.c < bars[prevIdx - 1].c ? -1 : 0);
            if (streakDir !== 0) {
                streak = 1;
                for (let k = prevIdx - 1; k >= 1 && streak < 14; k--) {
                    const d = bars[k].c - bars[k - 1].c;
                    if ((d > 0 ? 1 : (d < 0 ? -1 : 0)) !== streakDir) break;
                    streak++;
                }
                if (streak >= AMP_STREAK_MIN && move * streakDir > 0 && Math.random() < AMP_STREAK_P * (streak - AMP_STREAK_MIN + 1)) {
                    move = -streakDir * Math.max(prev.c * 0.002, Math.abs(move) * 0.5);
                }
            }
            let c2 = clampToLimit(prev.c + move + prev.c * levelDrift, floorP, ceilP);
            if (c2 === prev.c && closeSign !== 0) {
                // never let compression collapse a moving bar into a flat close
                const nudged = roundPrice(prev.c + closeSign * 0.05);
                if (nudged <= ceilP && nudged >= Math.max(floorP, lowFloorGuard)) c2 = nudged;
                else c2 = close;
            }
            // Real HOSE stocks close unchanged on ~6% of sessions; allow a one-tick move to print as a flat close (never inside a trade, so PP3 stays untouched)
            if (prof.flatProb && !meta.inTrade && c2 !== prev.c && Math.abs(c2 - prev.c) <= 0.0501 && prev.c >= lowFloorGuard && Math.random() < prof.flatProb) c2 = prev.c;
            if (c2 < lowFloorGuard) c2 = close;
            close = c2;
            const topNew = Math.max(open, close);
            const botNew = Math.min(open, close);
            high = clampToLimit(topNew + upWick * wickK * svK, floorP, ceilP);
            low = clampToLimit(Math.max(lowFloorGuard, botNew - loWick * wickK * svK), floorP, ceilP);
        }

        let hasExplicitShape = preserveTrueGap;
        if (limitMode === 0 && !skipShapeStyle && !preserveTrueGap) {
            let styleLowFloor = lowFloorGuard;
            if (!meta.inTrade && !(meta.activeDay1Bar >= 0 && !meta.daTungThungDay) && dir.phase === 'DOWNTREND' && dir.phaseBarsLeft > 0) {
                const dtRefLow = computeCurrentRefLow(bars, prevIdx, meta.lastSellBar);
                if (close > dtRefLow + 0.05) {
                    styleLowFloor = Math.max(styleLowFloor, roundPrice(dtRefLow + 0.05));
                }
            }

            const bodyAbs = Math.abs(close - open);
            const marubozuMinBody = Math.max(0.15, prev.c * (isCalm ? 0.0065 : 0.0095));
            const smallBodyGate = Math.max(0.10, prev.c * (isCalm ? 0.0045 : 0.0085) * (prof.smallBodyScale || 1.0));
            const shapeRoll = Math.random();

            if (bodyAbs >= marubozuMinBody && shapeRoll < prof.maruCut) {
                // Marubozu / Close-at-extreme only on visibly meaningful bodies (never collapses 1-tick bars!)
                hasExplicitShape = true;
                if (close > open) {
                    high = close;
                    low = Math.random() < 0.45
                        ? open
                        : clampToLimit(Math.max(styleLowFloor, open - Math.min(0.05, (close - open) * 0.10)), floorP, ceilP);
                } else {
                    low = Math.max(styleLowFloor, close);
                    high = Math.random() < 0.45
                        ? open
                        : clampToLimit(open + Math.min(0.05, (open - close) * 0.10), floorP, ceilP);
                }
            } else if (bodyAbs <= smallBodyGate && shapeRoll < prof.hammerCut) {
                const baseTop = Math.max(open, close);
                const baseBot = Math.min(open, close);
                const minWick = Math.max(0.10, bodyAbs * 2.0, prev.c * (isCalm ? 0.0050 : 0.0085));
                const maxWick = Math.max(minWick + 0.05, prev.c * (isCalm ? 0.0105 : 0.0185));
                const candLow = clampToLimit(Math.max(styleLowFloor, baseBot - rand(minWick, maxWick)), floorP, ceilP);
                if (baseBot - candLow >= Math.max(0.10, bodyAbs * 1.6)) {
                    hasExplicitShape = true;
                    low = candLow;
                    high = clampToLimit(baseTop + (Math.random() < 0.65 ? 0 : 0.05), floorP, ceilP);
                }
            } else if (!preserveUpperHalfClose && bodyAbs <= smallBodyGate && shapeRoll < prof.shootCut) {
                const baseTop = Math.max(open, close);
                const baseBot = Math.min(open, close);
                const minWick = Math.max(0.10, bodyAbs * 2.0, prev.c * (isCalm ? 0.0050 : 0.0085));
                const maxWick = Math.max(minWick + 0.05, prev.c * (isCalm ? 0.0105 : 0.0185));
                const candHigh = clampToLimit(baseTop + rand(minWick, maxWick), floorP, ceilP);
                if (candHigh - baseTop >= Math.max(0.10, bodyAbs * 1.6)) {
                    hasExplicitShape = true;
                    high = candHigh;
                    low = clampToLimit(Math.max(styleLowFloor, baseBot - (Math.random() < 0.65 ? 0 : 0.05)), floorP, ceilP);
                }
            } else if (bodyAbs <= 0.05 && shapeRoll < prof.dojiCut) {
                hasExplicitShape = true;
                const halfW = Math.max(0.10, prev.c * rand(0.004, isCalm ? 0.008 : 0.013));
                low = clampToLimit(Math.max(styleLowFloor, Math.min(open, close) - halfW), floorP, ceilP);
                high = clampToLimit(Math.max(open, close) + halfW, floorP, ceilP);
            } else if (!preserveUpperHalfClose && close < open && close >= styleLowFloor && prof.closeEqLowExtra > 0 && Math.random() < prof.closeEqLowExtra) {
                hasExplicitShape = true;
                low = close;
            }
        }

        // Keep a share of non-critical large gaps as true (unfilled) gaps, as in VNINDEX (~35% of |gap| >= 1% sessions)
        if (limitMode === 0 && !skipShapeStyle && !preserveTrueGap && !mustKeepVolAbovePrev && !preserveUpperHalfClose && !isWeakFtdBar && Math.random() < AMP_TRUEGAP) {
            if (open >= prev.h + 0.05 && close >= prev.h + 0.05) {
                low = Math.max(low, roundPrice(prev.h + 0.05));
                if (low > Math.min(open, close)) low = Math.min(open, close);
                preserveTrueGap = low > prev.h;
            } else if (open <= prev.l - 0.05 && close <= prev.l - 0.05) {
                high = Math.min(high, roundPrice(prev.l - 0.05));
                if (high < Math.max(open, close)) high = Math.max(open, close);
                preserveTrueGap = high < prev.l;
            }
        }

        // Enforce final OHLC consistency within HOSE +-7% daily limits
        open = clampToLimit(open, floorP, ceilP);
        close = clampToLimit(close, floorP, ceilP);
        high = clampToLimit(Math.max(high, open, close), floorP, ceilP);
        low = clampToLimit(Math.min(low, open, close), floorP, ceilP);

        // Eliminate unnatural 1-price-level bars (H === L) on normal non-limit sessions
        if (limitMode === 0 && high <= low + 1e-9) {
            if (!preserveUpperHalfClose && roundPrice(high + 0.05) <= ceilP) {
                high = roundPrice(high + 0.05);
            } else if (roundPrice(low - 0.05) >= lowFloorGuard) {
                low = roundPrice(low - 0.05);
            }
        }

        // Tick-size realism: at low prices a 0.05 tick is a large share of the price, so 1-2 tick bars would be far more common than in VNINDEX
        // (VNINDEX: only 0.8% of sessions have a range <= 0.35%). Widen such non-critical bars to ~2 ticks / 0.45% of price.
        if (limitMode === 0 && !skipShapeStyle && !isWeakFtdBar && !preserveTrueGap && Math.random() < 0.88) {
            const minSpan = Math.max(0.10, prev.c * 0.0045);
            let preferUp = !preserveUpperHalfClose && Math.random() < 0.5;
            for (let n = 0; n < 4 && high - low < minSpan - 1e-9; n++) {
                const upOk = !preserveUpperHalfClose && roundPrice(high + 0.05) <= ceilP;
                const dnOk = roundPrice(low - 0.05) >= Math.max(floorP, lowFloorGuard);
                if (upOk && (preferUp || !dnOk)) high = roundPrice(high + 0.05);
                else if (dnOk) low = roundPrice(low - 0.05);
                else if (upOk) high = roundPrice(high + 0.05);
                else break;
                preferUp = !preferUp;
            }
        }

        const absCloseMovePct = Math.abs(close - prev.c) / prev.c;
        const minMoveGate = isCalm ? 0.008 : 0.011;
        const minIntradaySpan = isCalm ? Math.max(0.10, prev.c * 0.0060) : Math.max(0.12, prev.c * 0.0110);
        if (limitMode === 0 && !isTightBase && !hasExplicitShape && absCloseMovePct >= minMoveGate && (high - low) < minIntradaySpan) {
            const need = minIntradaySpan - (high - low);
            const targetLow = clampToLimit(Math.max(lowFloorGuard, low - need * 0.5), floorP, ceilP);
            low = Math.min(low, targetLow);
            let targetHigh = clampToLimit(high + (minIntradaySpan - (high - low)), floorP, ceilP);
            if (preserveUpperHalfClose && targetHigh >= 2 * close - low) {
                targetHigh = clampToLimit(Math.max(high, 2 * close - low - 0.05), floorP, ceilP);
            }
            high = Math.max(high, targetHigh);
        }

        // Strict Volume <-> Price Effort-vs-Result Reconciliation (prevents high-vol tiny-range / 1-tick mismatch & extreme jumps)
        if (!mustKeepVolAbovePrev && limitMode === 0) {
            const maxNonEventVol = Math.min(maxBarVolCap, Math.round(prev.v * 2.65));
            if (vol > maxNonEventVol) vol = maxNonEventVol;
        }
        const curSpan = high - low;
        const curRngPct = curSpan / prev.c;
        const curVolMaRatio = maV20 > 0 ? (vol / maV20) : 1.0;

        if (limitMode === 0 && curVolMaRatio >= 1.15) {
            const reqRngPct = curVolMaRatio >= 1.45
                ? (isCalm ? 0.0095 : 0.0125)
                : (isCalm ? 0.0070 : 0.0095);
            const reqAbs = curVolMaRatio >= 1.45 ? 0.20 : 0.15;
            const reqSpan = Math.max(reqAbs, prev.c * reqRngPct);

            if (curSpan < reqSpan) {
                if (mustKeepVolAbovePrev && !preserveTrueGap) {
                    // FSM-critical high-volume bar (FTD / PP / breakdown): widen intraday range to match volume effort
                    let lowRoomFloor = lowFloorGuard;
                    if (!meta.inTrade && !(meta.activeDay1Bar >= 0 && !meta.daTungThungDay)) {
                        const curRef = computeCurrentRefLow(bars, prevIdx, meta.lastSellBar);
                        if (low > curRef + 0.05) lowRoomFloor = Math.max(lowRoomFloor, roundPrice(curRef + 0.05));
                    }
                    const deficit = reqSpan - curSpan;
                    if (isWeakFtdBar && close >= prev.c * 1.02) {
                        // Weak FTD with >= 2% close: expand upper wick so PriceThrust remains 0
                        high = clampToLimit(high + deficit, floorP, ceilP);
                    } else if (preserveUpperHalfClose) {
                        const newLow = clampToLimit(Math.max(lowRoomFloor, low - deficit * 0.75), floorP, ceilP);
                        low = Math.min(low, newLow);
                        const rem = reqSpan - (high - low);
                        if (rem > 0) {
                            const maxH = clampToLimit(2 * close - low - 0.05, floorP, ceilP);
                            if (maxH > high) high = Math.min(maxH, clampToLimit(high + rem, floorP, ceilP));
                        }
                    } else {
                        const downShare = close < open ? 0.35 : 0.55;
                        const newLow = clampToLimit(Math.max(lowRoomFloor, low - deficit * downShare), floorP, ceilP);
                        low = Math.min(low, newLow);
                        const rem = reqSpan - (high - low);
                        if (rem > 0) {
                            high = clampToLimit(high + rem, floorP, ceilP);
                        }
                    }
                } else if (!mustKeepVolAbovePrev) {
                    // Regular bar with narrow price movement: scale volume down to match quiet price action
                    const matchedMult = Math.min(1.10, 0.62 + curRngPct * 42);
                    vol = Math.round(Math.min(vol, maV20 * matchedMult));
                }
            }
        }

        // Extra guard: any non-FSM tiny bar (<= 1 tick or < 0.60% range) cannot print elevated volume (> 0.94 * MA_V20)
        if (!mustKeepVolAbovePrev && limitMode === 0 && ((high - low) <= 0.0501 || (high - low) / prev.c < 0.0060)) {
            vol = Math.round(Math.min(vol, maV20 * rand(0.64, 0.92)));
        }

        // Keep floor above realistic market minimum (~0.45x MA_V20 & anchored to effBaseVol) unless strictly avoiding accidental PP/FTD
        const absMinVol = Math.max(minVolAbs, Math.round(Math.max(effBaseVol * 0.42, maV20 * 0.45)));
        if (vol < absMinVol) {
            if (prev.v >= absMinVol && close < prev.c * 0.998 && meta.inTrade && !mustKeepVolAbovePrev) {
                vol = Math.max(minVolAbs, Math.min(prev.v - 1000, absMinVol));
            } else if (!mustKeepVolAbovePrev && !(close >= prev.c * 1.014 && !meta.inTrade && meta.activeDay1Bar >= 0)) {
                vol = absMinVol;
            }
        }

        // Guard: a bar inside an active Day 1 window that is NOT the planned FTD must never print FTD-grade volume on a >= +1.5% close
        // (amplitude calibration / drift can lift an intermediate close over the threshold after the branch-level volume guard ran)
        if (!meta.inTrade && meta.activeDay1Bar >= 0 && !meta.daTungThungDay && !mustKeepVolAbovePrev && limitMode === 0 && close >= prev.c * 1.0148) {
            const safeVolCap = Math.floor(Math.min(prev.v, maV20) * 0.97);
            if (vol > safeVolCap) vol = safeVolCap;
        }

        vol = Math.max(minVolAbs, Math.round(vol));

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
        const dir = createDirector(state.profile);
        const prof = dir.profile;
        const startPrice = roundPrice(rand(prof.startMin, prof.startMax));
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

        // Normalize all warmup bars so the last bar's price is strictly in [prof.normMin, prof.normMax]
        const lastClose = bars[bars.length - 1].c;
        if (lastClose < prof.normMin || lastClose > prof.normMax) {
            const targetStart = rand(prof.startMin, prof.startMax);
            const scale = targetStart / lastClose;
            let volWinSum = 0;
            for (let i = 0; i < bars.length; i++) {
                bars[i].o = roundPrice(bars[i].o * scale);
                bars[i].h = roundPrice(bars[i].h * scale);
                bars[i].l = roundPrice(bars[i].l * scale);
                bars[i].c = roundPrice(bars[i].c * scale);
                volWinSum += bars[i].v;
                if (i >= 20) volWinSum -= bars[i - 20].v;
                const localMaV = volWinSum / Math.min(20, i + 1);

                if (i > 0) {
                    const prevC = bars[i - 1].c;
                    const fP = calcFloorPrice(prevC);
                    const cP = calcCeilPrice(prevC);
                    bars[i].o = clampToLimit(bars[i].o, fP, cP);
                    bars[i].c = clampToLimit(bars[i].c, fP, cP);
                    bars[i].h = clampToLimit(Math.max(bars[i].h, bars[i].o, bars[i].c), fP, cP);
                    bars[i].l = clampToLimit(Math.min(bars[i].l, bars[i].o, bars[i].c), fP, cP);
                    const isLimitBar = (bars[i].c === cP || bars[i].c === fP);
                    // Prevent scale quantization from collapsing bars into 1 price level (H === L) or high-vol 1-tick dots
                    if (!isLimitBar) {
                        if (bars[i].h <= bars[i].l + 1e-9) {
                            if (roundPrice(bars[i].h + 0.05) <= cP) bars[i].h = roundPrice(bars[i].h + 0.05);
                            else if (roundPrice(bars[i].l - 0.05) >= fP) bars[i].l = roundPrice(bars[i].l - 0.05);
                        }
                        if (bars[i].v > localMaV * 1.15 && ((bars[i].h - bars[i].l) <= 0.0501 || (bars[i].h - bars[i].l) / prevC < 0.0075)) {
                            const needSpan = Math.max(0.15, prevC * 0.0085);
                            const deficit = needSpan - (bars[i].h - bars[i].l);
                            bars[i].h = clampToLimit(bars[i].h + deficit * 0.5, fP, cP);
                            bars[i].l = clampToLimit(bars[i].l - deficit * 0.5, fP, cP);
                            if ((bars[i].h - bars[i].l) <= 0.0501) {
                                bars[i].v = Math.max(prof.minVolAbs, Math.round(localMaV * rand(0.68, 0.92)));
                            }
                        }
                    }
                } else {
                    bars[i].h = roundPrice(Math.max(bars[i].h, bars[i].o, bars[i].c));
                    bars[i].l = roundPrice(Math.min(bars[i].l, bars[i].o, bars[i].c));
                    if (bars[i].h <= bars[i].l + 1e-9) bars[i].h = roundPrice(bars[i].h + 0.05);
                }
            }
            if (dir.driftAnchor > 0) dir.driftAnchor = roundPrice(dir.driftAnchor * scale);
            if (dir.entryClose > 0) dir.entryClose = roundPrice(dir.entryClose * scale);
            if (dir.legBase > 0) dir.legBase = roundPrice(dir.legBase * scale);
            if (dir.legPeak > 0) dir.legPeak = roundPrice(dir.legPeak * scale);
            if (dir.shakeTarget > 0) dir.shakeTarget = roundPrice(dir.shakeTarget * scale);
            if (dir.baseRef > 0) dir.baseRef = roundPrice(dir.baseRef * scale);
            if (dir.chopAnchor > 0) dir.chopAnchor = roundPrice(dir.chopAnchor * scale);
            if (dir.chopCap > 0) dir.chopCap = roundPrice(dir.chopCap * scale);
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
            // Buffer indices move left by one, so keep the director's handled-sell index aligned with signals.meta.lastSellBar
            if (state.director.lastHandledSellBar > -9000) state.director.lastHandledSellBar--;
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
            // Fast, high-energy random walk guided toward target path within planned [plan.l, plan.h] & HOSE +-7% limits
            let waypoint = plan.c;
            if (progress < 0.26) {
                waypoint = (plan.c >= plan.o) ? plan.l : plan.h;
            } else if (progress < 0.66) {
                waypoint = (plan.c >= plan.o) ? plan.h : plan.l;
            }
            const prevLiveC = bar.c;
            const range = Math.max(0.05, plan.h - plan.l);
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

            const minBound = Math.max(plan.floorP, plan.l);
            const maxBound = Math.min(plan.ceilP, plan.h);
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
        profileButtons.forEach(function (b) { b.disabled = true; });

        generateWarmupHistory();
        startNewLiveCandle();
        updateAccountUI();
        updateStatusPills();
        renderChart();
        setFeedback('Game đã bắt đầu [' + getProfileConfig(state.profile).label + '] (' + state.candleSeconds + 's/nến)! Giá khởi điểm: ' + getCurrentPrice().toFixed(2), 'ok');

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
        profileButtons.forEach(function (b) { b.disabled = false; });

        updateAccountUI();
        updateStatusPills();
        renderChart();
        setFeedback('Đã reset. Chọn nhóm cổ phiếu, 15s/30s, nhập NAV và bấm Start để chơi ván mới.');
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
    profileButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
            if (state.running) return;
            const key = btn.dataset.profile;
            if (!STOCK_PROFILES[key]) return;
            state.profile = key;
            profileButtons.forEach(function (b) {
                const active = b === btn;
                b.classList.toggle('is-active', active);
                b.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            setFeedback('Đã chọn nhóm ' + STOCK_PROFILES[key].label + '. Bấm Start để bắt đầu.');
        });
    });
    if (speedGroup) {
        speedGroup.addEventListener('click', function () {
            if (state.running) return;
            const nextSec = state.candleSeconds === 15 ? 30 : 15;
            state.candleSeconds = nextSec;
            state.tickMs = Math.round((nextSec * 1000) / TICKS_PER_CANDLE);
            speedButtons.forEach(function (b) {
                const active = parseInt(b.dataset.sec, 10) === nextSec;
                b.classList.toggle('is-active', active);
                b.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            updateStatusPills();
        });
    }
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
