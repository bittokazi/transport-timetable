// route.js
import hmUI, { setStatusBarVisible } from "@zos/ui";
import { widget, align, event } from "@zos/ui";
import { log } from "@zos/utils";
import { getDeviceInfo } from "@zos/device";
import { BasePage } from "@zeppos/zml/base-page";
import { back, push } from "@zos/router";
import {
    setWakeUpRelaunch,
    display,
    pauseDropWristScreenOff,
    resetDropWristScreenOff,
    pausePalmScreenOff,
    resetPalmScreenOff,
} from "@zos/display";
import { LocalStorage } from "@zos/storage";
import { showToast } from "@zos/interaction";

import { iconMap } from "./lib/image_map";

const SAVED_TRIPS_KEY = "saved_trips";
const START_TRIP_GRACE_MS = 10 * 60 * 1000;
const FALLBACK_KEEP_OPEN_MS = 25 * 60 * 1000;
const PAUSE_CHUNK_MS = 2 * 60 * 1000;
const MIN_PAUSE_CHUNK_MS = 15 * 1000;

// --- Helper Functions for Time & Date Parsing ---
function parseTimeValue(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") {
        return Number.isFinite(value) ? new Date(value) : null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatTime(value) {
    if (value === null || value === undefined || value === "") return "--:--";
    const d = parseTimeValue(value);
    if (!d) {
        if (typeof value === "string" && value.length >= 16) {
            return value.substring(11, 16);
        }
        return "--:--";
    }
    const hours = String(d.getHours()).padStart(2, "0");
    const minutes = String(d.getMinutes()).padStart(2, "0");
    return `${hours}:${minutes}`;
}

function formatDate(dateObj = new Date()) {
    try {
        const year = dateObj.getFullYear();
        const month = String(dateObj.getMonth() + 1).padStart(2, "0");
        const day = String(dateObj.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    } catch (e) {
        return "";
    }
}

function getDuration(startVal, endVal) {
    const start = parseTimeValue(startVal);
    const end = parseTimeValue(endVal);
    if (!start || !end) return "";
    const diffMins = Math.round((end.getTime() - start.getTime()) / 60000);
    return `${diffMins} min`;
}

function formatTrackSuffix(place) {
    if (!place) return "";
    const track = place.track || place.scheduledTrack || "";
    if (!track) return "";
    const cleanTrack = String(track).trim();
    if (!cleanTrack) return "";
    const isChanged =
        place.track &&
        place.scheduledTrack &&
        String(place.track).trim() !== String(place.scheduledTrack).trim();
    return {
        text: ` · ${cleanTrack}`,
        changed: Boolean(isChanged),
    };
}

function getLegStartObj(step) {
    return parseTimeValue(
        step?.start?.realTime || step?.start?.scheduledTime || step?.start?.scheduled
    );
}

function getLegEndObj(step) {
    return parseTimeValue(
        step?.end?.realTime || step?.end?.scheduledTime || step?.end?.scheduled
    );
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

Page(
    BasePage({
        state: {
            keepOpenUntilMs: 0,
            keepOpenTimer: null,
            isReleasingDisplay: false,
            renderPageContentFn: null,
        },
        onInit(param) {
            try {
                setWakeUpRelaunch({
                    relaunch: true,
                });
            } catch (e) {
                log.error("Failed to set wake up relaunch", e);
            }

            this.state.hideSaveButton = false;
            this.state.expandedLegs = {};
            this.state.keepOpenUntilMs = 0;
            this.state.keepOpenTimer = null;
            this.state.isReleasingDisplay = false;
            this.state.renderPageContentFn = null;

            if (param) {
                try {
                    const parsed = typeof param === "string" ? JSON.parse(param) : param;
                    if (parsed) {
                        this.state.trip = parsed.trip;
                        this.state.from = parsed.from;
                        this.state.to = parsed.to;
                        this.state.hideSaveButton = Boolean(
                            parsed.fromSaved || parsed.hideSaveButton
                        );
                    }
                } catch (e) {
                    log.error("Failed to parse navigation parameters", e);
                }
            }
        },
        isKeepOpenActive(nowMs = Date.now()) {
            return Boolean(
                this.state.keepOpenUntilMs && nowMs < this.state.keepOpenUntilMs
            );
        },
        clearKeepOpenTimer() {
            if (this.state.keepOpenTimer) {
                clearTimeout(this.state.keepOpenTimer);
                this.state.keepOpenTimer = null;
            }
        },
        scheduleKeepOpenExpiry(nowMs = Date.now()) {
            this.clearKeepOpenTimer();
            const remainingMs = this.state.keepOpenUntilMs - nowMs;
            if (remainingMs <= 0) return;

            this.state.keepOpenTimer = setTimeout(() => {
                this.state.keepOpenTimer = null;
                const checkNow = Date.now();
                if (checkNow >= this.state.keepOpenUntilMs) {
                    this.disableKeepOpenDisplay();
                    showToast({ content: "Keep open ended" });
                    if (typeof this.state.renderPageContentFn === "function") {
                        this.state.renderPageContentFn();
                    }
                } else {
                    this.syncKeepOpenDisplay(checkNow);
                    this.scheduleKeepOpenExpiry(checkNow);
                }
            }, remainingMs);
        },
        syncKeepOpenDisplay(nowMs = Date.now()) {
            const remainingMs = this.state.keepOpenUntilMs - nowMs;
            if (remainingMs <= 0) {
                this.disableKeepOpenDisplay();
                return false;
            }

            this.state.isReleasingDisplay = false;
            const chunkMs = Math.max(
                MIN_PAUSE_CHUNK_MS,
                Math.min(remainingMs, PAUSE_CHUNK_MS)
            );
            safeCallDisplay(pauseDropWristScreenOff, { duration: chunkMs });
            safeCallDisplay(pausePalmScreenOff, { duration: chunkMs });
            return true;
        },
        enableKeepOpenDisplay(deadlineMs, nowMs = Date.now()) {
            this.state.keepOpenUntilMs = Math.max(nowMs + MIN_PAUSE_CHUNK_MS, deadlineMs);
            this.syncKeepOpenDisplay(nowMs);
            this.scheduleKeepOpenExpiry(nowMs);
        },
        disableKeepOpenDisplay() {
            this.clearKeepOpenTimer();
            this.state.keepOpenUntilMs = 0;
            if (this.state.isReleasingDisplay) return;
            this.state.isReleasingDisplay = true;
            safeCallDisplay(resetDropWristScreenOff);
            safeCallDisplay(resetPalmScreenOff);
        },
        loadSavedTrips() {
            try {
                const storage = new LocalStorage();
                const saved = storage.getItem(SAVED_TRIPS_KEY);
                if (!saved) return [];

                const parsed = typeof saved === "string" ? JSON.parse(saved) : saved;
                return Array.isArray(parsed) ? parsed : [];
            } catch (e) {
                log.error("Failed to load saved trips:", e);
                return [];
            }
        },
        persistSavedTrips(list) {
            try {
                const storage = new LocalStorage();
                storage.setItem(SAVED_TRIPS_KEY, JSON.stringify(list));
            } catch (e) {
                log.error("Failed to persist saved trips:", e);
            }
        },
        getTripKey(entry) {
            if (!entry) return "";
            const trip = entry.trip || entry;
            if (trip && trip.id) return `id:${String(trip.id)}`;

            const fromName = (entry.from?.name || "").trim().toLowerCase();
            const toName = (entry.to?.name || "").trim().toLowerCase();
            const start = trip?.start || "";
            const end = trip?.end || "";
            return `route:${fromName}|${toName}|${start}|${end}`;
        },
        saveCurrentTrip() {
            const trip = this.state.trip;
            if (!trip) return { ok: false, reason: "missing" };

            const now = new Date();
            const fromObj = this.state.from || {
                name: trip.legs?.[0]?.from?.name || "Origin",
            };
            const toObj = this.state.to || {
                name: trip.legs?.[trip.legs.length - 1]?.to?.name || "Destination",
            };

            const newEntry = {
                savedId: `${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
                savedAt: now.toISOString(),
                savedDate: formatDate(now),
                savedTime: formatTime(now.toISOString()),
                from: fromObj,
                to: toObj,
                trip,
            };

            const list = this.loadSavedTrips();
            const newKey = this.getTripKey(newEntry);
            const alreadyExists = list.some((item) => this.getTripKey(item) === newKey);

            if (alreadyExists) {
                return { ok: false, reason: "duplicate" };
            }

            list.unshift(newEntry);
            this.persistSavedTrips(list);
            return { ok: true, entry: newEntry };
        },
        clearDynamicWidgets() {
            if (!Array.isArray(this.state.pageWidgets)) {
                this.state.pageWidgets = [];
                return;
            }
            for (const w of this.state.pageWidgets) {
                try {
                    hmUI.deleteWidget(w);
                } catch (_e) {
                    // Ignore stale widget handles during rebuild
                }
            }
            this.state.pageWidgets = [];
        },
        build() {
            setStatusBarVisible(false);
            try {
                display.setPageBrightTime({ time: 120000 });

                if (typeof display.setAutoBrightnessLoop === "function") {
                    display.setAutoBrightnessLoop({
                        enable: true,
                    });
                }
            } catch (err) {
                log.error("Failed to acquire display wake lock:", err);
            }

            const refSelf = this;
            const { width: SCREEN_W, height: SCREEN_H } = getDeviceInfo();
            const rW = (ratio) => Math.round(SCREEN_W * ratio);
            const rH = (ratio) => Math.round(SCREEN_H * ratio);

            const margin = rW(0.06);
            const usableW = SCREEN_W - margin * 2;

            // Current Time Display
            const clockH = rH(0.073);
            const timeWidget = hmUI.createWidget(widget.TEXT, {
                x: margin,
                y: rH(0.02),
                w: usableW,
                h: clockH,
                text: "--:--",
                text_size: rW(0.058),
                color: 0xffffff,
                align_h: align.CENTER_H,
            });

            const updateCurrentTime = () => {
                const now = new Date();
                const hh = String(now.getHours()).padStart(2, "0");
                const mm = String(now.getMinutes()).padStart(2, "0");

                timeWidget.setProperty(hmUI.prop.MORE, {
                    text: `${hh}:${mm}`,
                });
            };

            updateCurrentTime();

            const renderPageContent = () => {
                this.clearDynamicWidgets();
                const trackWidget = (w) => {
                    this.state.pageWidgets.push(w);
                    return w;
                };

                let currentY = rH(0.125);
                const fromName = this.state.from?.name || "Origin";
                const toName = this.state.to?.name || "Destination";
                const legs = Array.isArray(this.state.trip?.legs) ? this.state.trip.legs : [];

                const totalStart = this.state.trip?.start
                    ? formatTime(this.state.trip.start)
                    : "";
                const totalEnd = this.state.trip?.end
                    ? formatTime(this.state.trip.end)
                    : "";
                const totalDuration = getDuration(
                    this.state.trip?.start,
                    this.state.trip?.end
                );

                const nowObj = new Date();
                const nowMs = nowObj.getTime();
                const nowHHMM = `${String(nowObj.getHours()).padStart(2, "0")}:${String(
                    nowObj.getMinutes()
                ).padStart(2, "0")}`;

                const firstLegStartObj = legs.length > 0 ? getLegStartObj(legs[0]) : null;
                const lastLegEndObj =
                    legs.length > 0 ? getLegEndObj(legs[legs.length - 1]) : null;
                const minsUntilStart = firstLegStartObj
                    ? Math.ceil((firstLegStartObj.getTime() - nowMs) / 60000)
                    : 0;
                const isFutureTrip = Boolean(firstLegStartObj && minsUntilStart > 0);
                const isTripStarted = Boolean(
                    firstLegStartObj && nowMs >= firstLegStartObj.getTime()
                );
                const isTripCompleted = Boolean(
                    lastLegEndObj && nowMs > lastLegEndObj.getTime()
                );

                // Header Title (Overall Origin -> Destination)
                const headerH = rH(0.083);
                trackWidget(
                    hmUI.createWidget(widget.TEXT, {
                        x: margin,
                        y: currentY,
                        w: usableW,
                        h: headerH,
                        text: `${fromName} → ${toName}`,
                        text_size: rW(0.05),
                        color: 0xffffff,
                        align_h: align.CENTER_H,
                        align_v: align.CENTER_V,
                    })
                );

                currentY += headerH + rH(0.01);

                // Overall Schedule Summary line
                const summaryH = rH(0.073);
                trackWidget(
                    hmUI.createWidget(widget.TEXT, {
                        x: margin,
                        y: currentY,
                        w: usableW,
                        h: summaryH,
                        text: totalDuration
                            ? isFutureTrip
                                ? `● ${totalStart} - ${totalEnd} (${totalDuration}) · In ${minsUntilStart} min`
                                : `● ${totalStart} - ${totalEnd} (${totalDuration})`
                            : "● Live Navigation",
                        text_size: rW(0.038),
                        color: 0x00ff88,
                        align_h: align.CENTER_H,
                        align_v: align.CENTER_V,
                    })
                );

                currentY += summaryH + rH(0.085);

                log.info("Data rendering for trip legs count:", legs.length);

                const iconSize = rW(0.088);
                const timelineX = margin + Math.round(iconSize * 0.55);
                const contentX = margin + rW(0.19);
                const contentW = usableW - rW(0.19);

                const titleH = rH(0.071);
                const timeH = rH(0.063);
                const stationH = rH(0.058);
                const stopsRowH = rH(0.054);
                const stopItemH = rH(0.05);
                const lineGap = rH(0.014);
                const connectorW = Math.max(2, rW(0.006));
                const dotSize = Math.max(6, rW(0.025));
                const terminalDotSize = Math.max(8, rW(0.03));

                const pillW = rW(0.124);
                const pillH = rH(0.064);
                const pillGap = rW(0.014);
                const pillX = timelineX + connectorW + pillGap;

                const drawGutterPill = (
                    centerY,
                    minY,
                    maxY,
                    topText,
                    bottomText,
                    topColor = 0xffaa00,
                    bgColor = 0x1a1a1a
                ) => {
                    const pillY = Math.max(
                        minY,
                        Math.min(maxY - pillH, centerY - Math.round(pillH / 2))
                    );

                    trackWidget(
                        hmUI.createWidget(widget.FILL_RECT, {
                            x: pillX,
                            y: pillY,
                            w: pillW,
                            h: pillH,
                            radius: Math.round(pillH * 0.25),
                            color: bgColor,
                        })
                    );

                    const labelH = Math.round(pillH * 0.44);
                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                            x: pillX,
                            y: pillY + rH(0.003),
                            w: pillW,
                            h: labelH,
                            text: topText,
                            text_size: rW(0.021),
                            color: topColor,
                            align_h: align.CENTER_H,
                            align_v: align.CENTER_V,
                        })
                    );

                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                            x: pillX,
                            y: pillY + labelH - rH(0.002),
                            w: pillW,
                            h: pillH - labelH,
                            text: bottomText,
                            text_size: rW(0.024),
                            color: 0xffffff,
                            align_h: align.CENTER_H,
                            align_v: align.CENTER_V,
                        })
                    );

                    return {
                        left: pillX,
                        right: pillX + pillW,
                        top: pillY,
                        bottom: pillY + pillH,
                    };
                };

                const drawRingDot = (centerX, centerY, outerSize, ringColor) => {
                    const innerSize = Math.max(4, Math.round(outerSize * 0.48));
                    trackWidget(
                        hmUI.createWidget(widget.FILL_RECT, {
                            x: centerX - Math.round(outerSize / 2),
                            y: centerY - Math.round(outerSize / 2),
                            w: outerSize,
                            h: outerSize,
                            radius: Math.round(outerSize / 2),
                            color: ringColor,
                        })
                    );
                    trackWidget(
                        hmUI.createWidget(widget.FILL_RECT, {
                            x: centerX - Math.round(innerSize / 2),
                            y: centerY - Math.round(innerSize / 2),
                            w: innerSize,
                            h: innerSize,
                            radius: Math.round(innerSize / 2),
                            color: 0x111111,
                        })
                    );
                };

                // Start-point gutter marker above the first leg
                if (legs.length > 0) {
                    const startStubTop = Math.max(rH(0.22), currentY - rH(0.055));
                    const startStubH = Math.max(
                        rH(0.025),
                        currentY + rH(0.008) - startStubTop
                    );
                    const startColor = isTripStarted ? 0x00ff88 : 0x64b5f6;
                    const startBgColor = isTripStarted ? 0x13281e : 0x16222c;
                    const startTimeText = totalStart || formatTime(firstLegStartObj);
                    const dotCenterX = timelineX + Math.round(connectorW / 2);
                    const dotCenterY = startStubTop;

                    trackWidget(
                        hmUI.createWidget(widget.FILL_RECT, {
                            x: timelineX,
                            y: startStubTop,
                            w: connectorW,
                            h: startStubH,
                            color: startColor,
                        })
                    );

                    drawRingDot(
                        dotCenterX,
                        dotCenterY,
                        terminalDotSize + rW(0.006),
                        startColor
                    );

                    drawGutterPill(
                        dotCenterY,
                        Math.max(rH(0.18), startStubTop - rH(0.02)),
                        currentY + iconSize,
                        "START",
                        startTimeText,
                        startColor,
                        startBgColor
                    );
                }

                // ==========================================
                // 1. RENDER DETAILED CARDS LOOP
                // ==========================================
                legs.forEach((step, index) => {
                    const isLastLeg = index === legs.length - 1;
                    const modeType = step?.mode || step?.type || "walk";
                    const icon = iconMap[String(modeType).toLowerCase()] || iconMap.default;

                    const legStartObj = getLegStartObj(step);
                    const legEndObj = getLegEndObj(step);

                    const startTimeStr = formatTime(legStartObj);
                    const endTimeStr = formatTime(legEndObj);
                    const legDuration = getDuration(legStartObj, legEndObj);

                    const isPastLeg = Boolean(legEndObj && nowMs > legEndObj.getTime());
                    const isActiveLeg = Boolean(
                        legStartObj &&
                        legEndObj &&
                        legEndObj.getTime() > legStartObj.getTime() &&
                        nowMs >= legStartObj.getTime() &&
                        nowMs <= legEndObj.getTime()
                    );

                    const fromStation = step?.from?.name || "Station";
                    const toStation = step?.to?.name || "Station";
                    const fromTrack = formatTrackSuffix(step?.from);
                    const toTrack = formatTrackSuffix(step?.to);

                    const intermediateStops = Array.isArray(step?.intermediateStops)
                        ? step.intermediateStops
                        : [];
                    const hasStops = intermediateStops.length > 0;
                    const isExpanded = Boolean(refSelf.state.expandedLegs[index]);

                    let cardTitle = String(modeType).toUpperCase();
                    if (step?.route?.shortName) {
                        cardTitle = `${String(modeType).toUpperCase()} ${step.route.shortName}`;
                        if (step?.headsign) {
                            cardTitle += ` → ${step.headsign}`;
                        }
                    } else if (step?.distance) {
                        cardTitle += ` (${Math.round(step.distance)}m)`;
                    }

                    const stopCountOffset = hasStops ? stopsRowH + lineGap : 0;
                    const expandedStopsOffset =
                        hasStops && isExpanded
                            ? intermediateStops.length * stopItemH + lineGap
                            : 0;
                    const legBlockH =
                        titleH +
                        lineGap +
                        timeH +
                        lineGap +
                        stationH +
                        lineGap +
                        stopCountOffset +
                        expandedStopsOffset +
                        stationH +
                        rH(0.055);

                    let sideBadgeRect = null;
                    let mergedLastLegPill = false;

                    // Vertical timeline connector bar line (including arrival tail gutter on last leg)
                    const connectorStartY = currentY + iconSize + rH(0.015);
                    const lastLegTailH = rH(0.16);
                    const connectorH = isLastLeg
                        ? lastLegTailH
                        : Math.max(rH(0.04), legBlockH - rH(0.05));

                    const endDotCenterY = connectorStartY + connectorH;
                    const endPillTop = isLastLeg
                        ? Math.max(
                            connectorStartY,
                            Math.min(
                                endDotCenterY + rH(0.04) - pillH,
                                endDotCenterY - Math.round(pillH / 2)
                            )
                        )
                        : Infinity;

                    const nextLeg = !isLastLeg ? legs[index + 1] : null;
                    const nextStartObj = nextLeg ? getLegStartObj(nextLeg) : null;
                    const gapCompleted = isLastLeg
                        ? isPastLeg
                        : Boolean(nextStartObj && nowMs >= nextStartObj.getTime());

                    if (isPastLeg && gapCompleted) {
                        trackWidget(
                            hmUI.createWidget(widget.FILL_RECT, {
                                x: timelineX,
                                y: connectorStartY,
                                w: connectorW,
                                h: connectorH,
                                color: 0x00ff88,
                            })
                        );
                    } else if (isActiveLeg) {
                        const rawProgress =
                            (nowMs - legStartObj.getTime()) /
                            (legEndObj.getTime() - legStartObj.getTime());
                        const progress = Math.max(0, Math.min(1, rawProgress));
                        const markerY = connectorStartY + Math.round(connectorH * progress);

                        const elapsedH = Math.max(0, markerY - connectorStartY);
                        const remainingH = Math.max(
                            0,
                            connectorStartY + connectorH - markerY
                        );

                        if (elapsedH > 0) {
                            trackWidget(
                                hmUI.createWidget(widget.FILL_RECT, {
                                    x: timelineX,
                                    y: connectorStartY,
                                    w: connectorW,
                                    h: elapsedH,
                                    color: 0x00ff88,
                                })
                            );
                        }

                        if (remainingH > 0) {
                            trackWidget(
                                hmUI.createWidget(widget.FILL_RECT, {
                                    x: timelineX,
                                    y: markerY,
                                    w: connectorW,
                                    h: remainingH,
                                    color: 0x444444,
                                })
                            );
                        }

                        const dotX =
                            timelineX + Math.round(connectorW / 2) - Math.round(dotSize / 2);
                        const dotY = Math.max(
                            connectorStartY,
                            Math.min(
                                connectorStartY + connectorH - dotSize,
                                markerY - Math.round(dotSize / 2)
                            )
                        );

                        trackWidget(
                            hmUI.createWidget(widget.FILL_RECT, {
                                x: dotX,
                                y: dotY,
                                w: dotSize,
                                h: dotSize,
                                radius: Math.round(dotSize / 2),
                                color: 0xffaa00,
                            })
                        );

                        const nearLastEnd =
                            isLastLeg && markerY + Math.round(pillH / 2) >= endPillTop - rH(0.008);

                        if (nearLastEnd) {
                            mergedLastLegPill = true;
                            sideBadgeRect = drawGutterPill(
                                endDotCenterY,
                                connectorStartY,
                                endDotCenterY + rH(0.04),
                                "NOW",
                                nowHHMM,
                                0xffaa00,
                                0x2a2212
                            );
                        } else if (connectorH >= pillH + rH(0.012)) {
                            const nowMaxY = isLastLeg
                                ? endPillTop - rH(0.01)
                                : connectorStartY + connectorH;
                            sideBadgeRect = drawGutterPill(
                                markerY,
                                connectorStartY,
                                nowMaxY,
                                "NOW",
                                nowHHMM,
                                0xffaa00,
                                0x2a2212
                            );
                        }
                    } else if (isPastLeg) {
                        trackWidget(
                            hmUI.createWidget(widget.FILL_RECT, {
                                x: timelineX,
                                y: connectorStartY,
                                w: connectorW,
                                h: connectorH,
                                color: 0x00ff88,
                            })
                        );
                    } else {
                        trackWidget(
                            hmUI.createWidget(widget.FILL_RECT, {
                                x: timelineX,
                                y: connectorStartY,
                                w: connectorW,
                                h: connectorH,
                                color: 0x444444,
                            })
                        );
                    }

                    // Terminal destination endpoint ringed dot + pill at the bottom of the last leg's gutter
                    if (isLastLeg) {
                        const endColor = isTripCompleted
                            ? 0x00ff88
                            : isActiveLeg
                                ? 0x64b5f6
                                : 0x666666;
                        const dotCenterX = timelineX + Math.round(connectorW / 2);

                        drawRingDot(
                            dotCenterX,
                            endDotCenterY,
                            terminalDotSize + rW(0.006),
                            mergedLastLegPill ? 0xffaa00 : endColor
                        );

                        if (!mergedLastLegPill) {
                            drawGutterPill(
                                endDotCenterY,
                                connectorStartY,
                                endDotCenterY + rH(0.04),
                                isTripCompleted ? "DONE" : "END",
                                totalEnd || formatTime(lastLegEndObj),
                                endColor,
                                isTripCompleted ? 0x13281e : 0x1a1a1a
                            );
                        }
                    }

                    // Card Step Core Icon
                    trackWidget(
                        hmUI.createWidget(widget.IMG, {
                            x: margin + rW(0.01),
                            y: currentY + rH(0.008),
                            w: iconSize,
                            h: iconSize,
                            src: icon,
                            auto_scale: true,
                        })
                    );

                    let rowY = currentY;

                    // 1. Line/Route Header Title
                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                            x: contentX,
                            y: rowY,
                            w: contentW,
                            h: titleH,
                            text: cardTitle,
                            text_size: rW(0.046),
                            color: step?.cancelled ? 0xff5252 : isPastLeg ? 0xbbbbbb : 0xffffff,
                            align_h: align.LEFT,
                            align_v: align.CENTER_V,
                        })
                    );
                    rowY += titleH + lineGap;

                    // 2. Specific leg schedule time window
                    const statusTag = step?.cancelled
                        ? " · CXL"
                        : step?.realTime === true
                            ? " · LIVE"
                            : "";
                    const timeLineText = legDuration
                        ? `${startTimeStr} - ${endTimeStr} [${legDuration}]${statusTag}`
                        : `${startTimeStr} - ${endTimeStr}${statusTag}`;

                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                            x: contentX,
                            y: rowY,
                            w: contentW,
                            h: timeH,
                            text: timeLineText,
                            text_size: rW(0.036),
                            color: step?.cancelled ? 0xff5252 : 0x00ff88,
                            align_h: align.LEFT,
                            align_v: align.CENTER_V,
                            text_style: hmUI.text_style.NONE,
                        })
                    );
                    rowY += timeH + lineGap;

                    // 3. Station Origin Information + Platform/Track
                    const fromText = `From: ${fromStation}${fromTrack ? fromTrack.text : ""}`;
                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                            x: contentX,
                            y: rowY,
                            w: contentW,
                            h: stationH,
                            text: fromText,
                            text_size: rW(0.034),
                            color: fromTrack && fromTrack.changed ? 0xffaa00 : 0xaaaaaa,
                            align_h: align.LEFT,
                            align_v: align.CENTER_V,
                            text_style: hmUI.text_style.NONE,
                        })
                    );
                    rowY += stationH + lineGap;

                    // 4. Expandable Intermediate Stops (Collapsed by default)
                    if (hasStops) {
                        const toggleLabel = isExpanded
                            ? `[-] Hide ${intermediateStops.length} stops`
                            : `[+] ${intermediateStops.length} stops`;

                        const hitPadX = rW(0.02);
                        const hitPadY = rH(0.008);
                        const estCharW = rW(0.021);
                        const hitW = Math.min(
                            contentW,
                            Math.max(rW(0.22), toggleLabel.length * estCharW + hitPadX)
                        );
                        const hitH = Math.max(rH(0.044), stopsRowH - hitPadY);
                        const hitY = rowY + Math.round((stopsRowH - hitH) / 2);

                        trackWidget(
                            hmUI.createWidget(widget.TEXT, {
                                x: contentX,
                                y: rowY,
                                w: hitW,
                                h: stopsRowH,
                                text: toggleLabel,
                                text_size: rW(0.033),
                                color: 0x64b5f6,
                                align_h: align.LEFT,
                                align_v: align.CENTER_V,
                            })
                        );

                        const toggleHitbox = trackWidget(
                            hmUI.createWidget(widget.TEXT, {
                                x: contentX,
                                y: hitY,
                                w: hitW,
                                h: hitH,
                                text: "",
                            })
                        );

                        toggleHitbox.addEventListener(event.CLICK_DOWN, () => {
                            refSelf.state.expandedLegs[index] = !isExpanded;
                            renderPageContent();
                        });

                        rowY += stopsRowH + lineGap;

                        if (isExpanded) {
                            const baseIndentX = contentX + rW(0.03);
                            const badgeClearanceGap = rW(0.014);

                            intermediateStops.forEach((stop) => {
                                const stopTime = formatTime(
                                    stop?.departure ||
                                    stop?.scheduledDeparture ||
                                    stop?.arrival ||
                                    stop?.scheduledArrival
                                );
                                const stopTrack = stop?.track || stop?.scheduledTrack || "";
                                const stopLabel = stopTrack
                                    ? `- ${stop?.name || "Stop"} (${stopTrack})  ${stopTime}`
                                    : `- ${stop?.name || "Stop"}  ${stopTime}`;

                                const overlapsBadgeY =
                                    sideBadgeRect &&
                                    rowY + stopItemH > sideBadgeRect.top &&
                                    rowY < sideBadgeRect.bottom;
                                const stopIndentX = overlapsBadgeY
                                    ? Math.max(baseIndentX, sideBadgeRect.right + badgeClearanceGap)
                                    : baseIndentX;
                                const stopW = Math.max(rW(0.25), margin + usableW - stopIndentX);

                                trackWidget(
                                    hmUI.createWidget(widget.TEXT, {
                                        x: stopIndentX,
                                        y: rowY,
                                        w: stopW,
                                        h: stopItemH,
                                        text: stopLabel,
                                        text_size: rW(0.031),
                                        color: 0x888888,
                                        align_h: align.LEFT,
                                        align_v: align.CENTER_V,
                                        text_style: hmUI.text_style.NONE,
                                    })
                                );
                                rowY += stopItemH;
                            });

                            rowY += lineGap;
                        }
                    }

                    // 5. Station Destination Information + Platform/Track
                    const toText = `To: ${toStation}${toTrack ? toTrack.text : ""}`;
                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                            x: contentX,
                            y: rowY,
                            w: contentW,
                            h: stationH,
                            text: toText,
                            text_size: rW(0.034),
                            color: toTrack && toTrack.changed ? 0xffaa00 : 0xaaaaaa,
                            align_h: align.LEFT,
                            align_v: align.CENTER_V,
                            text_style: hmUI.text_style.NONE,
                        })
                    );

                    currentY += legBlockH + (isLastLeg ? lastLegTailH : 0);
                });

                currentY += rH(0.042);

                // ==========================================
                // 2. ACTION BUTTONS LAYOUT
                // ==========================================
                const btnW = Math.min(rW(0.75), usableW);
                const btnX = Math.round((SCREEN_W - btnW) / 2);
                const btnH = rH(0.129);
                const btnGap = rH(0.027);

                const tripEndMs =
                    parseTimeValue(this.state.trip?.end)?.getTime() ??
                    (lastLegEndObj ? lastLegEndObj.getTime() : null);
                const canStartTrip =
                    legs.length > 0 &&
                    (tripEndMs === null || nowMs <= tripEndMs + START_TRIP_GRACE_MS);

                if (canStartTrip) {
                    trackWidget(
                        hmUI.createWidget(widget.BUTTON, {
                            x: btnX,
                            y: currentY,
                            w: btnW,
                            h: btnH,
                            radius: Math.round(btnH / 2),
                            text: "Start Trip",
                            text_size: rW(0.046),
                            normal_color: 0xffaa00,
                            press_color: 0xe69500,
                            color: 0x000000,
                            click_func: () => {
                                refSelf.disableKeepOpenDisplay();
                                push({
                                    url: "page/active_trip",
                                    params: {
                                        trip: refSelf.state.trip,
                                        from: refSelf.state.from,
                                        to: refSelf.state.to,
                                    },
                                });
                            },
                        })
                    );

                    currentY += btnH + btnGap;

                    // KEEP THIS PAGE OPEN Toggle Button (directly under Start Trip)
                    const isKeepOpen = refSelf.isKeepOpenActive(nowMs);
                    const remainingMins = isKeepOpen
                        ? Math.max(1, Math.ceil((refSelf.state.keepOpenUntilMs - nowMs) / 60000))
                        : 0;

                    trackWidget(
                        hmUI.createWidget(widget.BUTTON, {
                            x: btnX,
                            y: currentY,
                            w: btnW,
                            h: btnH,
                            radius: Math.round(btnH / 2),
                            text: isKeepOpen ? `Keep Open (${remainingMins}m)` : "Keep Page Open",
                            text_size: rW(0.041),
                            normal_color: isKeepOpen ? 0x00897b : 0x3949ab,
                            press_color: isKeepOpen ? 0x00695c : 0x283593,
                            color: 0xffffff,
                            click_func: () => {
                                const clickNow = Date.now();
                                if (refSelf.isKeepOpenActive(clickNow)) {
                                    refSelf.disableKeepOpenDisplay();
                                    showToast({ content: "Auto-off restored" });
                                } else {
                                    const deadlineMs =
                                        tripEndMs !== null
                                            ? tripEndMs + START_TRIP_GRACE_MS
                                            : clickNow + FALLBACK_KEEP_OPEN_MS;
                                    if (deadlineMs <= clickNow) {
                                        showToast({ content: "Trip window ended" });
                                        return;
                                    }
                                    refSelf.enableKeepOpenDisplay(deadlineMs, clickNow);
                                    const minsLeft = Math.max(
                                        1,
                                        Math.ceil((refSelf.state.keepOpenUntilMs - clickNow) / 60000)
                                    );
                                    showToast({ content: `Open for ~${minsLeft}m` });
                                }
                                renderPageContent();
                            },
                        })
                    );

                    currentY += btnH + btnGap;
                }

                // SAVE TRIP Action Button (above View Map, hidden when opened from Saved Trips)
                if (!refSelf.state.hideSaveButton) {
                    trackWidget(
                        hmUI.createWidget(widget.BUTTON, {
                            x: btnX,
                            y: currentY,
                            w: btnW,
                            h: btnH,
                            radius: Math.round(btnH / 2),
                            text: "Save Trip",
                            text_size: rW(0.046),
                            normal_color: 0x1e88e5,
                            press_color: 0x1565c0,
                            color: 0xffffff,
                            click_func: () => {
                                const result = refSelf.saveCurrentTrip();
                                if (result.ok) {
                                    showToast({ content: "Saved Trip" });
                                } else if (result.reason === "duplicate") {
                                    showToast({ content: "Already Saved" });
                                } else {
                                    showToast({ content: "No Trip Data" });
                                }
                            },
                        })
                    );

                    currentY += btnH + btnGap;
                }

                // VIEW MAP Action Button
                trackWidget(
                    hmUI.createWidget(widget.BUTTON, {
                        x: btnX,
                        y: currentY,
                        w: btnW,
                        h: btnH,
                        radius: Math.round(btnH / 2),
                        text: "View Map",
                        text_size: rW(0.046),
                        normal_color: 0x00e676,
                        press_color: 0x00c853,
                        color: 0x000000,
                        click_func: () => {
                            log.info("Navigating to static route map viewport page view.");
                            push({
                                url: "page/map_view",
                                params: {
                                    trip: refSelf.state.trip,
                                    from: refSelf.state.from,
                                    to: refSelf.state.to,
                                },
                            });
                        },
                    })
                );

                currentY += btnH + btnGap;

                // GO BACK Button
                trackWidget(
                    hmUI.createWidget(widget.BUTTON, {
                        x: btnX,
                        y: currentY,
                        w: btnW,
                        h: btnH,
                        radius: Math.round(btnH / 2),
                        text: "Go Back",
                        text_size: rW(0.046),
                        normal_color: 0x333333,
                        press_color: 0x222222,
                        color: 0xffffff,
                        click_func: () => {
                            console.log("Go back button pressed");
                            refSelf.disableKeepOpenDisplay();
                            back();
                        },
                    })
                );

                // Bottom blank padding spacer for smooth circular scroll clipping
                trackWidget(
                    hmUI.createWidget(widget.TEXT, {
                        x: 0,
                        y: currentY + btnH + rH(0.04),
                        w: SCREEN_W,
                        h: rH(0.2),
                        text: "",
                    })
                );

                console.log("Trip page initialized correctly.");
            };

            this.state.renderPageContentFn = renderPageContent;
            renderPageContent();

            if (!this.state.clockTimer) {
                this.state.clockTimer = setInterval(() => {
                    const tickNow = Date.now();
                    updateCurrentTime();
                    if (this.state.keepOpenUntilMs) {
                        if (tickNow >= this.state.keepOpenUntilMs) {
                            this.disableKeepOpenDisplay();
                        } else {
                            this.syncKeepOpenDisplay(tickNow);
                        }
                    }
                    renderPageContent();
                }, 60000);
            }
        },
        onResume() {
            const nowMs = Date.now();
            if (this.state.keepOpenUntilMs) {
                if (nowMs >= this.state.keepOpenUntilMs) {
                    this.disableKeepOpenDisplay();
                } else {
                    this.syncKeepOpenDisplay(nowMs);
                    this.scheduleKeepOpenExpiry(nowMs);
                }
            }
            if (typeof this.state.renderPageContentFn === "function") {
                this.state.renderPageContentFn();
            }
        },
        onHide() {
            this.disableKeepOpenDisplay();
        },
        onDestroy() {
            if (this.state.clockTimer) {
                clearInterval(this.state.clockTimer);
                this.state.clockTimer = null;
            }
            this.disableKeepOpenDisplay();
            this.state.renderPageContentFn = null;
            this.clearDynamicWidgets();
        },
    })
);
