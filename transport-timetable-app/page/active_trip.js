// page/active_trip.js
import hmUI, { setStatusBarVisible, widget, align, event } from "@zos/ui";
import { getDeviceInfo } from "@zos/device";
import { BasePage } from "@zeppos/zml/base-page";
import { back } from "@zos/router";
import {
    setWakeUpRelaunch,
    display,
    pauseDropWristScreenOff,
    resetDropWristScreenOff,
    pausePalmScreenOff,
    resetPalmScreenOff,
} from "@zos/display";
import { Vibrator } from "@zos/sensor";
import { showToast } from "@zos/interaction";
import { log } from "@zos/utils";
import { iconMap } from "./lib/image_map";

const GRACE_MS = 10 * 60 * 1000;
const PAUSE_CHUNK_MS = 2 * 60 * 1000;
const FALLBACK_DURATION_MS = 25 * 60 * 1000;
const PRE_END_VIBRATE_MS = 60 * 1000;

let vibrator = null;
try {
    vibrator = new Vibrator();
} catch (_e) {
    vibrator = null;
}

function parseMs(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const ms = new Date(value).getTime();
    return Number.isNaN(ms) ? null : ms;
}

function formatTime(ms) {
    if (ms === null || ms === undefined) return "--:--";
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "--:--";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatDistance(meters) {
    const n = Number(meters);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n >= 1000) return `${(n / 1000).toFixed(1)} km`;
    return `${Math.round(n)} m`;
}

function getLegStartMs(leg) {
    return parseMs(
        leg?.start?.realTime || leg?.start?.scheduledTime || leg?.start?.scheduled
    );
}

function getLegEndMs(leg) {
    return parseMs(
        leg?.end?.realTime || leg?.end?.scheduledTime || leg?.end?.scheduled
    );
}

function getTripEndMs(trip) {
    const legs = Array.isArray(trip?.legs) ? trip.legs : [];
    const lastLegEnd = legs.length > 0 ? getLegEndMs(legs[legs.length - 1]) : null;
    return parseMs(trip?.end) ?? lastLegEnd;
}

function computeAutoLegIndex(legs, nowMs) {
    if (!Array.isArray(legs) || legs.length === 0) return 0;

    for (let i = 0; i < legs.length; i++) {
        const startMs = getLegStartMs(legs[i]);
        const endMs = getLegEndMs(legs[i]);
        if (startMs !== null && endMs !== null && nowMs >= startMs && nowMs <= endMs) {
            return i;
        }
        if (startMs !== null && nowMs < startMs) {
            return i;
        }
    }
    return legs.length - 1;
}

function getTripDeadlineMs(trip, startedAtMs) {
    const endMs = getTripEndMs(trip);
    if (endMs !== null) {
        return endMs + GRACE_MS;
    }
    return startedAtMs + FALLBACK_DURATION_MS;
}

function safeCallDisplay(fn, arg) {
    if (typeof fn !== "function") return;
    try {
        if (arg !== undefined) {
            fn(arg);
        } else {
            fn();
        }
    } catch (e) {
        log.error("Display policy call failed", e);
    }
}

function triggerShortVibration() {
    if (!vibrator) return;
    try {
        if (typeof vibrator.stop === "function") vibrator.stop();
        vibrator.scene = vibrator.scene || undefined;
        if (typeof vibrator.start === "function") {
            vibrator.mode = 25;
            vibrator.start();
            setTimeout(() => {
                try {
                    vibrator.stop();
                } catch (_e) {}
            }, 350);
        }
    } catch (e) {
        log.error("Vibrator failed", e);
    }
}

function buildInstructionText(leg, modeLower, fromName, toName, isLastLeg) {
    const distText = formatDistance(leg?.distance);
    if (modeLower === "walk" || modeLower === "foot") {
        const distPart = distText ? ` (${distText})` : "";
        return isLastLeg
            ? `Walk${distPart} to ${toName}`
            : `Walk${distPart} from ${fromName} to ${toName}`;
    }

    const vehicle =
        leg?.route?.shortName ||
        leg?.route?.name ||
        modeLower.toUpperCase();
    const verb =
        modeLower.includes("bus") ? "bus" :
            modeLower.includes("ferry") ? "ferry" :
                modeLower.includes("tram") || modeLower.includes("lightrail") ? "tram" :
                    "train";
    return `Take ${vehicle} (${verb}) to ${toName} from ${fromName}`;
}

Page(
    BasePage({
        state: {
            trip: null,
            from: null,
            to: null,
            startedAtMs: 0,
            tripEndMs: null,
            deadlineMs: 0,
            manualLegIndex: null,
            notifiedEnds: {},
            arrivalNotified: false,
            widgets: [],
            tickTimer: null,
            arrivalTimer: null,
            isEnding: false,
        },

        onInit(param) {
            try {
                setWakeUpRelaunch({ relaunch: true });
            } catch (e) {
                log.error("Failed to set wake up relaunch", e);
            }

            const nowMs = Date.now();
            this.state.startedAtMs = nowMs;
            this.state.manualLegIndex = null;
            this.state.notifiedEnds = {};
            this.state.arrivalNotified = false;
            this.state.isEnding = false;

            if (param) {
                try {
                    const parsed = typeof param === "string" ? JSON.parse(param) : param;
                    this.state.trip = parsed?.trip || null;
                    this.state.from = parsed?.from || null;
                    this.state.to = parsed?.to || null;
                } catch (e) {
                    log.error("Failed to parse active_trip params", e);
                }
            }

            this.state.tripEndMs = getTripEndMs(this.state.trip);
            this.state.deadlineMs = getTripDeadlineMs(this.state.trip, nowMs);
        },

        clearTimers() {
            if (this.state.tickTimer) {
                clearInterval(this.state.tickTimer);
                this.state.tickTimer = null;
            }
            if (this.state.arrivalTimer) {
                clearTimeout(this.state.arrivalTimer);
                this.state.arrivalTimer = null;
            }
        },

        scheduleArrivalTrigger(nowMs = Date.now()) {
            if (this.state.arrivalTimer) {
                clearTimeout(this.state.arrivalTimer);
                this.state.arrivalTimer = null;
            }
            const endMs = this.state.tripEndMs;
            if (endMs === null || nowMs >= endMs) return;

            const delayMs = endMs - nowMs;
            this.state.arrivalTimer = setTimeout(() => {
                this.state.arrivalTimer = null;
                this.checkArrival(Date.now());
                this.renderLegView();
            }, delayMs);
        },

        checkArrival(nowMs = Date.now()) {
            const endMs = this.state.tripEndMs;
            if (endMs === null || nowMs < endMs) return false;

            if (!this.state.arrivalNotified) {
                this.state.arrivalNotified = true;
                triggerShortVibration();
                showToast({ content: "You have reached your destination" });
            }
            return true;
        },

        checkPreEndVibration(legs, nowMs) {
            if (!Array.isArray(legs) || legs.length === 0) return;
            const autoIdx = computeAutoLegIndex(legs, nowMs);
            const leg = legs[autoIdx];
            if (!leg) return;

            const modeLower = String(leg?.mode || leg?.type || "walk").toLowerCase();
            const isWalk = modeLower === "walk" || modeLower === "foot";
            const isLastLeg = autoIdx === legs.length - 1;
            if (isWalk && !isLastLeg) return;

            const endMs = getLegEndMs(leg);
            if (endMs === null) return;

            const msLeft = endMs - nowMs;
            const key = `${autoIdx}:${endMs}`;
            if (msLeft > 0 && msLeft <= PRE_END_VIBRATE_MS && !this.state.notifiedEnds[key]) {
                this.state.notifiedEnds[key] = true;
                triggerShortVibration();
                showToast({
                    content: isLastLeg ? "Arriving in 1 min" : "Leg ending in 1 min",
                });
            }
        },

        syncScreenPause(nowMs = Date.now()) {
            const remainingMs = this.state.deadlineMs - nowMs;
            if (remainingMs <= 0) {
                this.releaseScreenPause();
                return false;
            }

            const chunkMs = Math.max(15000, Math.min(remainingMs, PAUSE_CHUNK_MS));
            safeCallDisplay(pauseDropWristScreenOff, { duration: chunkMs });
            safeCallDisplay(pausePalmScreenOff, { duration: chunkMs });
            return true;
        },

        releaseScreenPause() {
            safeCallDisplay(resetDropWristScreenOff);
            safeCallDisplay(resetPalmScreenOff);
        },

        clearWidgets() {
            if (!Array.isArray(this.state.widgets)) {
                this.state.widgets = [];
                return;
            }
            for (const w of this.state.widgets) {
                try {
                    hmUI.deleteWidget(w);
                } catch (_e) {}
            }
            this.state.widgets = [];
        },

        endTrip(toastText = "Trip Ended") {
            if (this.state.isEnding) return;
            this.state.isEnding = true;

            this.clearTimers();
            this.releaseScreenPause();

            if (toastText) {
                showToast({ content: toastText });
            }
            back();
        },

        onResume() {
            const nowMs = Date.now();
            if (nowMs > this.state.deadlineMs) {
                this.releaseScreenPause();
            } else {
                this.syncScreenPause(nowMs);
            }
            const legs = Array.isArray(this.state.trip?.legs) ? this.state.trip.legs : [];
            this.checkArrival(nowMs);
            this.checkPreEndVibration(legs, nowMs);
            this.scheduleArrivalTrigger(nowMs);
            this.renderLegView();
        },

        onDestroy() {
            this.clearTimers();
            this.releaseScreenPause();
            this.clearWidgets();
        },

        renderLegView() {
            this.clearWidgets();

            const add = (type, props) => {
                const w = hmUI.createWidget(type, props);
                this.state.widgets.push(w);
                return w;
            };

            const deviceInfo = getDeviceInfo() || {};
            const W = deviceInfo.width || 480;
            const H = deviceInfo.height || W;
            const minDim = Math.min(W, H);
            const isRound = Math.abs(W - H) <= Math.round(minDim * 0.08);
            const rW = (r) => Math.round(W * r);
            const rH = (r) => Math.round(H * r);

            const legs = Array.isArray(this.state.trip?.legs) ? this.state.trip.legs : [];
            if (legs.length === 0) {
                add(widget.TEXT, {
                    x: rW(0.08),
                    y: rH(0.38),
                    w: rW(0.84),
                    h: rH(0.14),
                    text: "No legs available",
                    text_size: rW(0.05),
                    color: 0xffffff,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                });
                return;
            }

            const nowMs = Date.now();
            const isManual = this.state.manualLegIndex !== null;
            const hasReachedDestination =
                this.state.tripEndMs !== null && nowMs >= this.state.tripEndMs;

            // Top clock
            add(widget.TEXT, {
                x: rW(0.1),
                y: rH(isRound ? 0.06 : 0.03),
                w: rW(0.8),
                h: rH(0.07),
                text: hasReachedDestination && !isManual
                    ? `${formatTime(nowMs)}  ·  Arrived`
                    : `${formatTime(nowMs)}  ·  Leg ${
                        Math.max(
                            0,
                            Math.min(
                                legs.length - 1,
                                isManual ? this.state.manualLegIndex : computeAutoLegIndex(legs, nowMs)
                            )
                        ) + 1
                    }/${legs.length}${isManual ? " (Manual)" : ""}`,
                text_size: rW(0.038),
                color: hasReachedDestination && !isManual ? 0x00e676 : 0xaaaaaa,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
            });

            if (hasReachedDestination && !isManual) {
                const destName =
                    this.state.to?.name ||
                    legs[legs.length - 1]?.to?.name ||
                    "your destination";

                add(widget.TEXT, {
                    x: rW(0.08),
                    y: rH(0.22),
                    w: rW(0.84),
                    h: rH(0.18),
                    text: "You have reached your destination",
                    text_size: rW(0.052),
                    color: 0x00e676,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                });

                add(widget.TEXT, {
                    x: rW(0.1),
                    y: rH(0.43),
                    w: rW(0.8),
                    h: rH(0.11),
                    text: destName,
                    text_size: rW(0.042),
                    color: 0xffffff,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                    text_style: hmUI.text_style.ELLIPSIS,
                });

                const doneW = rW(0.62);
                const doneH = rH(0.13);
                const doneBtn = add(widget.BUTTON, {
                    x: Math.round((W - doneW) / 2),
                    y: rH(0.68),
                    w: doneW,
                    h: doneH,
                    radius: Math.round(doneH / 2),
                    text: "Done",
                    text_size: rW(0.046),
                    normal_color: 0x00e676,
                    press_color: 0x00c853,
                    color: 0x000000,
                });
                doneBtn.addEventListener(event.CLICK_DOWN, () => {
                    this.endTrip("Trip Completed");
                });
                return;
            }

            const autoIndex = computeAutoLegIndex(legs, nowMs);
            const idx = Math.max(
                0,
                Math.min(legs.length - 1, isManual ? this.state.manualLegIndex : autoIndex)
            );
            const leg = legs[idx];
            const isLastLeg = idx === legs.length - 1;

            const modeLower = String(leg?.mode || leg?.type || "walk").toLowerCase();
            const isWalk = modeLower === "walk" || modeLower === "foot";
            const icon = iconMap[modeLower] || iconMap.default;
            const distText = formatDistance(leg?.distance);
            const lineBadge = isWalk && distText
                ? `WALK · ${distText}`
                : leg?.route?.shortName || modeLower.toUpperCase();
            const headsign = leg?.headsign ? `→ ${leg.headsign}` : "";

            const legStartMs = getLegStartMs(leg);
            const legEndMs = getLegEndMs(leg);
            const fromName = leg?.from?.name || this.state.from?.name || "Origin";
            const toName = leg?.to?.name || this.state.to?.name || "Destination";
            const track = leg?.from?.track || leg?.from?.scheduledTrack || "";

            const minsToStart = legStartMs ? Math.ceil((legStartMs - nowMs) / 60000) : null;
            const timingLabel =
                legStartMs && legEndMs && nowMs >= legStartMs && nowMs <= legEndMs
                    ? `Active · Ends ${formatTime(legEndMs)}`
                    : minsToStart !== null && minsToStart > 0
                        ? `In ${minsToStart} min · ${formatTime(legStartMs)}`
                        : `${formatTime(legStartMs)} - ${formatTime(legEndMs)}`;

            const instructionText = buildInstructionText(
                leg,
                modeLower,
                fromName,
                toName,
                isLastLeg
            );

            // Mode icon
            const iconSize = Math.round(minDim * 0.15);
            add(widget.IMG, {
                x: Math.round((W - iconSize) / 2),
                y: rH(0.145),
                w: iconSize,
                h: iconSize,
                src: icon,
                auto_scale: true,
            });

            // Line + direction (or Walk + distance)
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.315),
                w: rW(0.84),
                h: rH(0.075),
                text: `${lineBadge} ${headsign}`.trim(),
                text_size: rW(0.05),
                color: 0xffffff,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
                text_style: hmUI.text_style.ELLIPSIS,
            });

            // Timing line
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.395),
                w: rW(0.84),
                h: rH(0.06),
                text: timingLabel,
                text_size: rW(0.036),
                color: 0x00e676,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
            });

            // Short action summary
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.46),
                w: rW(0.84),
                h: rH(0.085),
                text: instructionText,
                text_size: rW(0.035),
                color: 0xffaa00,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
                text_style: hmUI.text_style.ELLIPSIS,
            });

            // Stop / Track detail
            const fromLine = track ? `Stop: ${fromName} · Tr ${track}` : `From: ${fromName}`;
            add(widget.TEXT, {
                x: rW(0.09),
                y: rH(0.55),
                w: rW(0.82),
                h: rH(0.06),
                text: fromLine,
                text_size: rW(0.033),
                color: 0xdddddd,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
                text_style: hmUI.text_style.ELLIPSIS,
            });

            // Controls: Prev | Auto/Live | Next
            const navY = rH(0.665);
            const navH = rH(0.11);
            const sideW = rW(0.22);
            const midW = rW(0.24);
            const gap = rW(0.02);
            const navStartX = Math.round((W - (sideW * 2 + midW + gap * 2)) / 2);

            const prevBtn = add(widget.BUTTON, {
                x: navStartX,
                y: navY,
                w: sideW,
                h: navH,
                radius: Math.round(navH / 2),
                text: "Prev",
                text_size: rW(0.036),
                normal_color: idx > 0 ? 0x263238 : 0x181818,
                press_color: 0x37474f,
                color: idx > 0 ? 0xffffff : 0x666666,
            });
            prevBtn.addEventListener(event.CLICK_DOWN, () => {
                if (idx <= 0) return;
                this.state.manualLegIndex = idx - 1;
                this.renderLegView();
            });

            const syncBtn = add(widget.BUTTON, {
                x: navStartX + sideW + gap,
                y: navY,
                w: midW,
                h: navH,
                radius: Math.round(navH / 2),
                text: isManual ? "Auto" : "Live",
                text_size: rW(0.034),
                normal_color: isManual ? 0x1f3c5c : 0x15432b,
                press_color: 0x2f557f,
                color: isManual ? 0x64b5f6 : 0x00e676,
            });
            syncBtn.addEventListener(event.CLICK_DOWN, () => {
                this.state.manualLegIndex = null;
                this.renderLegView();
            });

            const nextBtn = add(widget.BUTTON, {
                x: navStartX + sideW + gap + midW + gap,
                y: navY,
                w: sideW,
                h: navH,
                radius: Math.round(navH / 2),
                text: "Next",
                text_size: rW(0.036),
                normal_color: idx < legs.length - 1 ? 0x263238 : 0x181818,
                press_color: 0x37474f,
                color: idx < legs.length - 1 ? 0xffffff : 0x666666,
            });
            nextBtn.addEventListener(event.CLICK_DOWN, () => {
                if (idx >= legs.length - 1) return;
                this.state.manualLegIndex = idx + 1;
                this.renderLegView();
            });

            // End Trip button
            const endW = rW(0.52);
            const endH = rH(0.105);
            const endBtn = add(widget.BUTTON, {
                x: Math.round((W - endW) / 2),
                y: rH(0.805),
                w: endW,
                h: endH,
                radius: Math.round(endH / 2),
                text: "End Trip",
                text_size: rW(0.04),
                normal_color: 0x8e1b1b,
                press_color: 0xb71c1c,
                color: 0xffffff,
            });
            endBtn.addEventListener(event.CLICK_DOWN, () => {
                this.endTrip("Trip Ended");
            });
        },

        build() {
            setStatusBarVisible(false);
            try {
                display.setPageBrightTime({ time: 120000 });
            } catch (e) {
                log.error("Failed to set page bright time", e);
            }

            const nowMs = Date.now();
            const legs = Array.isArray(this.state.trip?.legs) ? this.state.trip.legs : [];
            this.syncScreenPause(nowMs);
            this.checkArrival(nowMs);
            this.checkPreEndVibration(legs, nowMs);
            this.scheduleArrivalTrigger(nowMs);
            this.renderLegView();

            if (!this.state.tickTimer) {
                this.state.tickTimer = setInterval(() => {
                    const tickNow = Date.now();
                    if (tickNow > this.state.deadlineMs) {
                        this.releaseScreenPause();
                    } else {
                        this.syncScreenPause(tickNow);
                    }
                    const currentLegs = Array.isArray(this.state.trip?.legs)
                        ? this.state.trip.legs
                        : [];
                    this.checkArrival(tickNow);
                    this.checkPreEndVibration(currentLegs, tickNow);
                    this.renderLegView();
                }, 30000);
            }
        },
    })
);
