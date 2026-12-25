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
const BANNER_DURATION_MS = 10 * 1000;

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

function getTrackInfo(place) {
    if (!place) return { track: "", changed: false };
    const track = String(place.track || place.scheduledTrack || "").trim();
    if (!track) return { track: "", changed: false };
    const changed = Boolean(
        place.track &&
        place.scheduledTrack &&
        String(place.track).trim() !== String(place.scheduledTrack).trim()
    );
    return { track, changed };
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

function buildNextTransferHint(nextLeg) {
    if (!nextLeg) return "";
    const nextMode = String(nextLeg?.mode || nextLeg?.type || "walk").toLowerCase();
    const nextIsWalk = nextMode === "walk" || nextMode === "foot";
    const { track } = getTrackInfo(nextLeg?.from);

    if (nextIsWalk) {
        const dist = formatDistance(nextLeg?.distance);
        return dist ? `Next: Walk ${dist}` : "Next: Walk";
    }
    const line = nextLeg?.route?.shortName || nextMode.toUpperCase();
    return track ? `Next: ${line} · Tr ${track}` : `Next: ${line}`;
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
            bannerText: null,
            bannerTone: "warn", // "warn" | "success"
            bannerUntilMs: 0,
            widgets: [],
            tickTimer: null,
            arrivalTimer: null,
            bannerTimer: null,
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
            this.state.bannerText = null;
            this.state.bannerTone = "warn";
            this.state.bannerUntilMs = 0;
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
            if (this.state.bannerTimer) {
                clearTimeout(this.state.bannerTimer);
                this.state.bannerTimer = null;
            }
        },

        showBanner(text, tone = "warn", durationMs = BANNER_DURATION_MS) {
            const nowMs = Date.now();
            this.state.bannerText = text;
            this.state.bannerTone = tone;
            this.state.bannerUntilMs = nowMs + durationMs;

            if (this.state.bannerTimer) {
                clearTimeout(this.state.bannerTimer);
                this.state.bannerTimer = null;
            }
            this.state.bannerTimer = setTimeout(() => {
                this.state.bannerTimer = null;
                if (Date.now() >= this.state.bannerUntilMs) {
                    this.state.bannerText = null;
                    this.state.bannerUntilMs = 0;
                    this.renderLegView();
                }
            }, durationMs);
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
                this.showBanner("Reached destination", "success", 12000);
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
                const nextLeg = !isLastLeg ? legs[autoIdx + 1] : null;
                const nextHint = buildNextTransferHint(nextLeg);
                this.showBanner(
                    isLastLeg
                        ? "Arriving in 1 min"
                        : nextHint
                            ? `1 min · ${nextHint}`
                            : "Leg ending in 1 min",
                    "warn",
                    BANNER_DURATION_MS
                );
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

        endTrip(toastText = "") {
            if (this.state.isEnding) return;
            this.state.isEnding = true;

            this.clearTimers();
            this.releaseScreenPause();

            if (toastText) {
                try {
                    showToast({ content: toastText });
                } catch (_e) {}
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

            if (this.state.bannerUntilMs && nowMs >= this.state.bannerUntilMs) {
                this.state.bannerText = null;
                this.state.bannerUntilMs = 0;
            }
            const hasBanner = Boolean(this.state.bannerText && nowMs < this.state.bannerUntilMs);

            // Top clock
            add(widget.TEXT, {
                x: rW(0.1),
                y: rH(isRound ? 0.055 : 0.025),
                w: rW(0.8),
                h: rH(0.068),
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

            // Subtle in-page alert banner
            if (hasBanner) {
                const isSuccess = this.state.bannerTone === "success";
                const bW = rW(isRound ? 0.74 : 0.84);
                const bH = rH(0.068);
                const bX = Math.round((W - bW) / 2);
                const bY = rH(isRound ? 0.125 : 0.095);

                add(widget.FILL_RECT, {
                    x: bX,
                    y: bY,
                    w: bW,
                    h: bH,
                    radius: Math.round(bH / 2),
                    color: isSuccess ? 0x113624 : 0x2b2110,
                });

                const bannerTextWidget = add(widget.TEXT, {
                    x: bX + rW(0.02),
                    y: bY,
                    w: bW - rW(0.04),
                    h: bH,
                    text: `● ${this.state.bannerText}`,
                    text_size: rW(0.031),
                    color: isSuccess ? 0x00e676 : 0xffb74d,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                    text_style: hmUI.text_style.ELLIPSIS,
                });

                bannerTextWidget.addEventListener(event.CLICK_DOWN, () => {
                    this.state.bannerText = null;
                    this.state.bannerUntilMs = 0;
                    if (this.state.bannerTimer) {
                        clearTimeout(this.state.bannerTimer);
                        this.state.bannerTimer = null;
                    }
                    this.renderLegView();
                });
            }

            if (hasReachedDestination && !isManual) {
                const destName =
                    this.state.to?.name ||
                    legs[legs.length - 1]?.to?.name ||
                    "your destination";

                const cardW = rW(isRound ? 0.78 : 0.86);
                const cardH = rH(0.32);
                const cardX = Math.round((W - cardW) / 2);
                const cardY = rH(hasBanner ? 0.22 : 0.18);

                add(widget.FILL_RECT, {
                    x: cardX,
                    y: cardY,
                    w: cardW,
                    h: cardH,
                    radius: Math.round(minDim * 0.05),
                    color: 0x12261d,
                });

                add(widget.TEXT, {
                    x: cardX + rW(0.04),
                    y: cardY + rH(0.03),
                    w: cardW - rW(0.08),
                    h: rH(0.14),
                    text: "You have reached your destination",
                    text_size: rW(0.048),
                    color: 0x00e676,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                });

                add(widget.TEXT, {
                    x: cardX + rW(0.04),
                    y: cardY + rH(0.185),
                    w: cardW - rW(0.08),
                    h: rH(0.1),
                    text: destName,
                    text_size: rW(0.04),
                    color: 0xffffff,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                    text_style: hmUI.text_style.ELLIPSIS,
                });

                const doneW = rW(0.62);
                const doneH = rH(0.13);
                const doneBtn = add(widget.BUTTON, {
                    x: Math.round((W - doneW) / 2),
                    y: rH(0.69),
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
                    this.endTrip("");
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
            const nextLeg = !isLastLeg ? legs[idx + 1] : null;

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
            const fromTrack = getTrackInfo(leg?.from);
            const toTrack = getTrackInfo(leg?.to);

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

            const shiftY = hasBanner ? rH(0.05) : 0;

            // Mode icon
            const iconSize = Math.round(minDim * (hasBanner ? 0.12 : 0.14));
            add(widget.IMG, {
                x: Math.round((W - iconSize) / 2),
                y: rH(0.14) + shiftY,
                w: iconSize,
                h: iconSize,
                src: icon,
                auto_scale: true,
            });

            // Line + direction (or Walk + distance)
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.292) + Math.round(shiftY * 0.6),
                w: rW(0.84),
                h: rH(0.068),
                text: `${lineBadge} ${headsign}`.trim(),
                text_size: rW(0.046),
                color: 0xffffff,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
                text_style: hmUI.text_style.ELLIPSIS,
            });

            // Timing line
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.365) + Math.round(shiftY * 0.45),
                w: rW(0.84),
                h: rH(0.054),
                text: timingLabel,
                text_size: rW(0.035),
                color: 0x00e676,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
            });

            // Short action summary
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.422) + Math.round(shiftY * 0.35),
                w: rW(0.84),
                h: rH(0.072),
                text: instructionText,
                text_size: rW(0.033),
                color: 0xffaa00,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
                text_style: hmUI.text_style.ELLIPSIS,
            });

            // Boarding stop + platform
            const fromLine = fromTrack.track
                ? `On: ${fromName} · Tr ${fromTrack.track}`
                : `On: ${fromName}`;
            add(widget.TEXT, {
                x: rW(0.09),
                y: rH(0.498) + Math.round(shiftY * 0.25),
                w: rW(0.82),
                h: rH(0.055),
                text: fromLine,
                text_size: rW(0.032),
                color: fromTrack.changed ? 0xffaa00 : 0xdddddd,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
                text_style: hmUI.text_style.ELLIPSIS,
            });

            // Exit / transfer stop + platform (or next transfer hint)
            const toLine = toTrack.track
                ? `Off: ${toName} · Tr ${toTrack.track}`
                : `Off: ${toName}`;
            const nextHint = !isLastLeg ? buildNextTransferHint(nextLeg) : "";
            const offDisplayText = nextHint ? `${toLine} (${nextHint})` : toLine;
            add(widget.TEXT, {
                x: rW(0.08),
                y: rH(0.556) + Math.round(shiftY * 0.2),
                w: rW(0.84),
                h: rH(0.062),
                text: offDisplayText,
                text_size: rW(0.032),
                color: toTrack.changed ? 0xffaa00 : 0x64b5f6,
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
                this.endTrip("");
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
