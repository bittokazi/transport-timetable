// routes.js
import hmUI, { setStatusBarVisible } from "@zos/ui";
import { widget, align, event } from "@zos/ui";
import { getDeviceInfo } from "@zos/device";
import { back, push } from "@zos/router";
import { BasePage } from "@zeppos/zml/base-page";
import { log } from "@zos/utils";
import {
  setWakeUpRelaunch,
  pauseDropWristScreenOff,
  resetDropWristScreenOff,
  pausePalmScreenOff,
  resetPalmScreenOff,
} from "@zos/display";
import { iconMap } from "./lib/image_map";
import appConfig from "./../common/config";
import { APP_VERSION } from "./../common/version";

const LOADING_SCREEN_PAUSE_MS = 3 * 60 * 1000;
const SCROLL_DRAG_THRESHOLD_PX = 14;

const textIconMap = {
  walk: "WK",
  bus: "BUS",
  rail: "S",
  subway: "U",
  tram: "T",
  ferry: "F",
  arrow: ">",
  default: "?",
};

const assetMap = iconMap;

function safeCallDisplay(fn, arg) {
  if (typeof fn !== "function") return;
  try {
    if (arg !== undefined) {
      fn(arg);
    } else {
      fn();
    }
  } catch (e) {
    log.error("Display screen-off control failed", e);
  }
}

function parseIsoMs(isoString) {
  if (!isoString || typeof isoString !== "string") return null;
  const ms = Date.parse(isoString);
  return Number.isNaN(ms) ? null : ms;
}

function buildItineraryKey(itinerary) {
  const legs = Array.isArray(itinerary?.legs) ? itinerary.legs : [];
  const legSig = legs
      .map((leg) => `${leg?.mode || ""}:${leg?.route?.shortName || ""}:${leg?.tripId || ""}`)
      .join(",");
  return `${itinerary?.start || ""}|${itinerary?.end || ""}|${legSig}`;
}

function mergeAndDeduplicate(existing, incoming, direction) {
  const combined =
      direction === "prev"
          ? [...(incoming || []), ...(existing || [])]
          : [...(existing || []), ...(incoming || [])];

  const seen = new Set();
  const unique = [];
  for (const item of combined) {
    const key = buildItineraryKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }

  unique.sort((a, b) => {
    const aMs = parseIsoMs(a?.start) ?? Number.MAX_SAFE_INTEGER;
    const bMs = parseIsoMs(b?.start) ?? Number.MAX_SAFE_INTEGER;
    return aMs - bMs;
  });
  return unique;
}

Page(
    BasePage({
      keepAlive: true,
      state: {
        clockTimer: null,
        layoutMetrics: null,
        isLoadingPauseActive: false,
      },
      onInit(param) {
        try {
          setWakeUpRelaunch({ relaunch: true });
        } catch (e) {
          log.error("Failed to set wake up relaunch", e);
        }

        if (param) {
          try {
            const parsed = typeof param === "string" ? JSON.parse(param) : param;
            if (parsed) {
              this.state.from = parsed.from;
              this.state.to = parsed.to;
              this.state.date = parsed.date || "";
              this.state.time = parsed.time || "";
            }
          } catch (e) {
            log.error("Failed to parse navigation parameters", e);
          }
        }
      },
      pauseScreenOffForLoading() {
        if (this.state.isLoadingPauseActive) return;
        this.state.isLoadingPauseActive = true;
        safeCallDisplay(pauseDropWristScreenOff, { duration: LOADING_SCREEN_PAUSE_MS });
        safeCallDisplay(pausePalmScreenOff, { duration: LOADING_SCREEN_PAUSE_MS });
      },
      resetScreenOffAfterLoading() {
        if (!this.state.isLoadingPauseActive) return;
        this.state.isLoadingPauseActive = false;
        safeCallDisplay(resetDropWristScreenOff);
        safeCallDisplay(resetPalmScreenOff);
      },
      goBack() {
        this.resetScreenOffAfterLoading();
        back();
      },
      onDestroy() {
        this.resetScreenOffAfterLoading();
        if (this.state.clockTimer) {
          clearInterval(this.state.clockTimer);
          this.state.clockTimer = null;
        }
      },
      build() {
        setStatusBarVisible(false);

        const deviceInfo = getDeviceInfo() || {};
        const SCREEN_W = deviceInfo.width || 480;
        const SCREEN_H = deviceInfo.height || SCREEN_W;
        const minDim = Math.min(SCREEN_W, SCREEN_H);
        const isRound = Math.abs(SCREEN_W - SCREEN_H) <= Math.round(minDim * 0.08);

        const rW = (ratio) => Math.round(SCREEN_W * ratio);
        const rH = (ratio) => Math.round(SCREEN_H * ratio);

        const margin = rW(0.06);
        const usableW = SCREEN_W - margin * 2;
        this.state.layoutMetrics = {
          SCREEN_W,
          SCREEN_H,
          isRound,
          rW,
          rH,
          width: Math.min(rW(0.82), usableW),
        };

        let currentY = rH(0.1);

        const clockH = rH(0.062);
        const timeWidget = hmUI.createWidget(widget.TEXT, {
          x: margin,
          y: rH(0.02),
          w: usableW,
          h: clockH,
          text: "--:--",
          text_size: rW(0.054),
          color: 0xffffff,
          align_h: align.CENTER_H,
        });

        const updateCurrentTime = () => {
          const now = new Date();
          const hh = String(now.getHours()).padStart(2, "0");
          const mm = String(now.getMinutes()).padStart(2, "0");
          timeWidget.setProperty(hmUI.prop.MORE, { text: `${hh}:${mm}` });
        };

        updateCurrentTime();
        if (!this.state.clockTimer) {
          this.state.clockTimer = setInterval(updateCurrentTime, 60000);
        }

        const app = getApp();
        if (!app.globalData) app.globalData = {};

        function calculateDuration(itinerary) {
          const { start, end, durationSeconds } = itinerary || {};
          const startMs = parseIsoMs(start);
          const endMs = parseIsoMs(end);
          if (startMs !== null && endMs !== null) {
            return Math.round((endMs - startMs) / 60000);
          }
          if (typeof durationSeconds === "number" && !isNaN(durationSeconds)) {
            return Math.round(durationSeconds / 60);
          }
          return 0;
        }

        function formatTime(isoString) {
          if (!isoString) return "--:--";
          const ms = parseIsoMs(isoString);
          if (ms === null) {
            return isoString.length >= 16 ? isoString.substring(11, 16) : "--:--";
          }
          const dateObj = new Date(ms);
          const hh = String(dateObj.getHours()).padStart(2, "0");
          const mm = String(dateObj.getMinutes()).padStart(2, "0");
          return `${hh}:${mm}`;
        }

        function formatRelativeOutput(diffMins) {
          if (diffMins > 0) {
            if (diffMins < 60) return `In ${diffMins} min`;
            const hours = Math.floor(diffMins / 60);
            const mins = diffMins % 60;
            return mins > 0 ? `In ${hours}h ${mins}m` : `In ${hours}h`;
          }
          if (diffMins === 0) return "Now";
          return "Passed";
        }

        function getRelativeStartTime(startIsoString) {
          const startMs = parseIsoMs(startIsoString);
          if (startMs === null) return "";
          const diffMins = Math.round((startMs - Date.now()) / 60000);
          return formatRelativeOutput(diffMins);
        }

        function getFirstTransitLeg(legs) {
          if (!Array.isArray(legs)) return null;
          return (
              legs.find((leg) => {
                const mode = String(leg?.mode || "").toUpperCase();
                return mode !== "WALK" && mode !== "FOOT" && mode !== "BICYCLE";
              }) || null
          );
        }

        function getTransferLabel(transfers) {
          if (typeof transfers !== "number" || isNaN(transfers)) return "";
          if (transfers <= 0) return "Direct";
          return transfers === 1 ? "1 tr" : `${transfers} tr`;
        }

        const headerH = rH(0.083);
        hmUI.createWidget(widget.TEXT, {
          x: margin,
          y: currentY,
          w: usableW,
          h: headerH,
          text: "Available Routes",
          text_size: rW(0.054),
          color: 0xffffff,
          align_h: align.CENTER_H,
        });

        currentY += headerH + rH(0.03);
        const contentStartY = currentY;
        let dynamicWidgets = [];

        const trackWidget = (w) => {
          dynamicWidgets.push(w);
          return w;
        };

        const clearDynamicWidgets = () => {
          for (let i = dynamicWidgets.length - 1; i >= 0; i--) {
            try {
              hmUI.deleteWidget(dynamicWidgets[i]);
            } catch (_e) {}
          }
          dynamicWidgets = [];
          currentY = contentStartY;
        };

        let initialIsoTime = "";
        if (this.state.date && this.state.time) {
          const [year, month, day] = this.state.date.split("-").map(Number);
          const [hour, minute] = this.state.time.split(":").map(Number);
          const localDateObj = new Date(year, month - 1, day, hour, minute, 0);
          if (!isNaN(localDateObj.getTime())) {
            initialIsoTime = localDateObj.toISOString();
          }
        }

        const getId = (id) => {
          if (!id || typeof id !== "string") return "";
          if (id.includes("way") || id.includes("node")) return "";
          return id;
        };

        const fromObj = this.state.from || {};
        const toObj = this.state.to || {};

        const fromPayload = JSON.stringify({
          id: getId(fromObj.id),
          lat: fromObj.lat,
          lon: fromObj.lon,
        });

        const toPayload = JSON.stringify({
          id: getId(toObj.id),
          lat: toObj.lat,
          lon: toObj.lon,
        });

        const buildQueryStr = (isoTime, direction = null) => {
          const base =
              `from=${encodeURIComponent(fromPayload)}` +
              `&to=${encodeURIComponent(toPayload)}` +
              `&arriveBy=false` +
              `&includeIntermediateStops=false` +
              `&version=${APP_VERSION}`;
          const timePart = isoTime ? `&time=${encodeURIComponent(isoTime)}` : "";
          const dirPart = direction ? `&direction=${encodeURIComponent(direction)}` : "";
          return `${base}${timePart}${dirPart}`;
        };

        const initialQueryStr = buildQueryStr(initialIsoTime, null);

        let spinnerTimer = null;
        let loadingArc = null;
        let loadingText = null;
        let isPaging = false;
        let currentItineraries = [];
        let statusBanner = "";
        let lastSpinnerY = null;
        let lastLaterBtnY = null;

        const showLoading = (label = "Loading...", anchorY = null) => {
          const spinnerSize = rW(0.1125);
          const spinnerX = Math.round((SCREEN_W - spinnerSize) / 2);
          const lineWidth = Math.max(3, rW(0.0125));
          const sweep = 270;

          const minY = contentStartY + rH(0.04);
          const maxY = Math.max(minY, currentY - spinnerSize - rH(0.08));
          const rawY =
              typeof anchorY === "number"
                  ? anchorY
                  : contentStartY + rH(0.09);
          const spinnerY = Math.max(minY, Math.min(rawY, maxY));
          lastSpinnerY = spinnerY;

          if (loadingArc || loadingText) {
            if (loadingArc) {
              loadingArc.setProperty(hmUI.prop.MORE, {
                x: spinnerX,
                y: spinnerY,
                w: spinnerSize,
                h: spinnerSize,
              });
            }
            if (loadingText) {
              loadingText.setProperty(hmUI.prop.MORE, {
                x: margin,
                y: spinnerY + spinnerSize + rH(0.025),
                w: usableW,
                h: rH(0.067),
                text: label,
              });
            }
            return;
          }

          this.pauseScreenOffForLoading();

          let angle = 0;

          loadingArc = hmUI.createWidget(widget.ARC, {
            x: spinnerX,
            y: spinnerY,
            w: spinnerSize,
            h: spinnerSize,
            start_angle: angle,
            end_angle: angle + sweep,
            color: 0x00ff88,
            line_width: lineWidth,
          });

          loadingText = hmUI.createWidget(widget.TEXT, {
            x: margin,
            y: spinnerY + spinnerSize + rH(0.025),
            w: usableW,
            h: rH(0.067),
            text: label,
            text_size: rW(0.042),
            color: 0xaaaaaa,
            align_h: align.CENTER_H,
          });

          spinnerTimer = setInterval(() => {
            angle = (angle + 30) % 360;
            const activeY = lastSpinnerY ?? spinnerY;
            if (loadingArc) {
              loadingArc.setProperty(hmUI.prop.MORE, {
                x: spinnerX,
                y: activeY,
                w: spinnerSize,
                h: spinnerSize,
                start_angle: angle,
                end_angle: angle + sweep,
                color: 0x00ff88,
                line_width: lineWidth,
              });
            }
          }, 80);
        };

        const hideLoading = () => {
          if (spinnerTimer) {
            clearInterval(spinnerTimer);
            spinnerTimer = null;
          }
          if (loadingArc) {
            try {
              hmUI.deleteWidget(loadingArc);
            } catch (_e) {}
            loadingArc = null;
          }
          if (loadingText) {
            try {
              hmUI.deleteWidget(loadingText);
            } catch (_e) {}
            loadingText = null;
          }
          lastSpinnerY = null;
          this.resetScreenOffAfterLoading();
        };

        const renderBackButton = () => {
          currentY += rH(0.042);

          const btnW = Math.min(rW(0.75), usableW);
          const btnX = Math.round((SCREEN_W - btnW) / 2);
          const btnH = rH(0.125);

          trackWidget(
              hmUI.createWidget(widget.BUTTON, {
                x: btnX,
                y: currentY,
                w: btnW,
                h: btnH,
                radius: Math.round(btnH / 2),
                text: "Back",
                text_size: rW(0.046),
                normal_color: 0x222222,
                press_color: 0x333333,
                click_func: () => this.goBack(),
              }),
          );

          trackWidget(
              hmUI.createWidget(widget.TEXT, {
                x: 0,
                y: currentY + btnH + rH(0.03),
                w: SCREEN_W,
                h: rH(0.18),
                text: "",
              }),
          );
        };

        const renderUI = () => {
          hideLoading();
          clearDynamicWidgets();
          lastLaterBtnY = null;

          try {
            const pagerBtnW = Math.min(rW(0.76), usableW);
            const pagerBtnX = Math.round((SCREEN_W - pagerBtnW) / 2);
            const pagerBtnH = rH(0.112);

            const firstAnchor = currentItineraries[0]?.start || initialIsoTime;
            const lastAnchor =
                currentItineraries[currentItineraries.length - 1]?.start || initialIsoTime;

            if (firstAnchor) {
              const earlierBtnY = currentY;
              trackWidget(
                  hmUI.createWidget(widget.BUTTON, {
                    x: pagerBtnX,
                    y: earlierBtnY,
                    w: pagerBtnW,
                    h: pagerBtnH,
                    radius: Math.round(pagerBtnH / 2),
                    text: isPaging ? "Earlier..." : "↑ Earlier",
                    text_size: rW(0.04),
                    color: 0x00ff88,
                    normal_color: 0x1b2e26,
                    press_color: 0x264236,
                    click_func: () =>
                        loadTimeWindow("prev", firstAnchor, earlierBtnY + pagerBtnH + rH(0.04)),
                  }),
              );
              currentY += pagerBtnH + rH(0.032);
            }

            if (statusBanner) {
              const bannerH = rH(0.072);
              trackWidget(
                  hmUI.createWidget(widget.TEXT, {
                    x: margin,
                    y: currentY,
                    w: usableW,
                    h: bannerH,
                    text: statusBanner,
                    text_size: rW(0.036),
                    color: 0xffaa00,
                    align_h: align.CENTER_H,
                    align_v: align.CENTER_V,
                  }),
              );
              currentY += bannerH + rH(0.02);
            }

            if (currentItineraries.length === 0) {
              const emptyH = rH(0.21);
              trackWidget(
                  hmUI.createWidget(widget.TEXT, {
                    x: margin,
                    y: currentY + rH(0.08),
                    w: usableW,
                    h: emptyH,
                    text: statusBanner || "No routes found",
                    text_size: rW(0.05),
                    color: 0xaaaaaa,
                    align_h: align.CENTER_H,
                  }),
              );
              currentY += emptyH + rH(0.04);
            } else {
              currentItineraries.forEach((itinerary) => {
                const CARD_W = usableW;
                const CARD_H = rH(0.302);
                const CARD_X = margin;
                const padX = Math.round(CARD_W * 0.048);
                const padY = Math.round(CARD_H * 0.103);
                const innerW = CARD_W - padX * 2;
                const rowH = Math.round(CARD_H * 0.207);

                const legs = Array.isArray(itinerary.legs) ? itinerary.legs : [];
                const hasCancelled = legs.some((leg) => Boolean(leg?.cancelled));
                const hasLive = legs.some((leg) => leg?.realTime === true);
                const firstTransitLeg = getFirstTransitLeg(legs);
                const platformTrack =
                    firstTransitLeg?.from?.track ||
                    firstTransitLeg?.from?.scheduledTrack ||
                    "";

                const openRouteDetails = () => {
                  this.resetScreenOffAfterLoading();
                  push({
                    url: "page/route",
                    params: {
                      trip: itinerary,
                      from: this.state.from,
                      to: this.state.to,
                    },
                  });
                };

                const cardBtn = trackWidget(
                    hmUI.createWidget(widget.BUTTON, {
                      x: CARD_X,
                      y: currentY,
                      w: CARD_W,
                      h: CARD_H,
                      radius: Math.round(CARD_H * 0.14),
                      normal_color: 0x262626,
                      press_color: 0x333333,
                      click_func: openRouteDetails,
                    }),
                );

                let touchStartY = null;
                let dragMoved = false;
                cardBtn.addEventListener(event.CLICK_DOWN, (info) => {
                  touchStartY = info?.y ?? null;
                  dragMoved = false;
                });
                cardBtn.addEventListener(event.MOVE, (info) => {
                  if (touchStartY !== null && typeof info?.y === "number") {
                    if (Math.abs(info.y - touchStartY) > SCROLL_DRAG_THRESHOLD_PX) {
                      dragMoved = true;
                    }
                  }
                });
                cardBtn.addEventListener(event.CLICK_UP, () => {
                  const wasDrag = dragMoved;
                  touchStartY = null;
                  dragMoved = false;
                  if (wasDrag) return;
                });

                const timeString = `${formatTime(itinerary.start)} - ${formatTime(itinerary.end)}`;
                const durationW = Math.round(innerW * 0.34);
                const timeW = innerW - durationW - Math.round(innerW * 0.03);
                trackWidget(
                    hmUI.createWidget(widget.TEXT, {
                      x: CARD_X + padX,
                      y: currentY + padY,
                      w: timeW,
                      h: rowH,
                      text: timeString,
                      text_size: rW(0.042),
                      color: 0xffffff,
                      align_v: align.CENTER_V,
                    }),
                );

                const durationMinutes = calculateDuration(itinerary);
                const statusPrefix = hasCancelled ? "CXL " : "";
                const durationLabel = `${statusPrefix}${durationMinutes} min`;
                const durationColor = hasCancelled
                    ? 0xff5252
                    : hasLive
                        ? 0x00ff88
                        : 0x69f0ae;

                trackWidget(
                    hmUI.createWidget(widget.TEXT, {
                      x: CARD_X + CARD_W - padX - durationW,
                      y: currentY + padY,
                      w: durationW,
                      h: rowH,
                      text: durationLabel,
                      text_size: rW(0.038),
                      color: durationColor,
                      align_h: align.RIGHT,
                      align_v: align.CENTER_V,
                    }),
                );

                let startIconX = CARD_X + padX;
                const MAX_X = CARD_X + CARD_W - padX;

                const ICON_SIZE = Math.round(CARD_W * 0.07);
                const TEXT_W = Math.round(CARD_W * 0.125);
                const GAP_X = Math.round(CARD_W * 0.012);
                const STEP_TOTAL_W = ICON_SIZE + GAP_X + TEXT_W;
                const ARROW_W = Math.round(CARD_W * 0.032);
                const ellipsisW = Math.round(CARD_W * 0.07);
                const TIMELINE_Y = currentY + Math.round(CARD_H * 0.38);

                for (let i = 0; i < legs.length; i++) {
                  const leg = legs[i];
                  const modeLower = String(leg?.mode || "walk").toLowerCase();

                  if (startIconX + STEP_TOTAL_W > MAX_X) {
                    trackWidget(
                        hmUI.createWidget(widget.TEXT, {
                          x: startIconX,
                          y: TIMELINE_Y,
                          w: ellipsisW,
                          h: ICON_SIZE,
                          text: "...",
                          text_size: rW(0.042),
                          color: 0x888888,
                          align_v: align.CENTER_V,
                        }),
                    );
                    break;
                  }

                  const imageFile = assetMap[modeLower] || assetMap.default;
                  trackWidget(
                      hmUI.createWidget(widget.IMG, {
                        x: startIconX,
                        y: TIMELINE_Y,
                        w: ICON_SIZE,
                        h: ICON_SIZE,
                        src: imageFile,
                        auto_scale: true,
                      }),
                  );

                  const lineIdentifier =
                      leg?.route?.shortName ||
                      textIconMap[modeLower] ||
                      textIconMap.default;
                  trackWidget(
                      hmUI.createWidget(widget.TEXT, {
                        x: startIconX + ICON_SIZE + GAP_X,
                        y: TIMELINE_Y,
                        w: TEXT_W,
                        h: ICON_SIZE,
                        text: lineIdentifier,
                        text_size: rW(0.038),
                        color: modeLower === "walk" ? 0xbbbbbb : 0xffffff,
                        align_h: align.LEFT,
                        align_v: align.CENTER_V,
                      }),
                  );

                  startIconX += STEP_TOTAL_W;

                  if (i < legs.length - 1) {
                    if (startIconX + ARROW_W + GAP_X * 2 > MAX_X) {
                      trackWidget(
                          hmUI.createWidget(widget.TEXT, {
                            x: startIconX,
                            y: TIMELINE_Y,
                            w: ellipsisW,
                            h: ICON_SIZE,
                            text: "...",
                            text_size: rW(0.042),
                            color: 0x888888,
                            align_v: align.CENTER_V,
                          }),
                      );
                      break;
                    }

                    const arrowSize = Math.round(ICON_SIZE * 0.34);
                    trackWidget(
                        hmUI.createWidget(widget.IMG, {
                          x: startIconX,
                          y: TIMELINE_Y + Math.round((ICON_SIZE - arrowSize) / 2),
                          w: arrowSize,
                          h: arrowSize,
                          src: assetMap.arrow,
                          auto_scale: true,
                        }),
                    );

                    startIconX += ARROW_W + GAP_X;
                  }
                }

                const bottomY = currentY + CARD_H - padY - rowH;
                const relativeTimeStr = getRelativeStartTime(itinerary.start);
                const transferLabel = getTransferLabel(itinerary.transfers);
                const metaParts = [];
                if (transferLabel) metaParts.push(transferLabel);
                if (platformTrack) metaParts.push(String(platformTrack));
                const metaLabel = metaParts.join(" · ");

                const metaW = metaLabel ? Math.round(innerW * 0.42) : 0;
                const relW = innerW - metaW - (metaW > 0 ? GAP_X : 0);

                trackWidget(
                    hmUI.createWidget(widget.TEXT, {
                      x: CARD_X + padX,
                      y: bottomY,
                      w: relW,
                      h: rowH,
                      text: relativeTimeStr,
                      text_size: rW(0.034),
                      color: 0xffaa00,
                      align_h: align.LEFT,
                      align_v: align.CENTER_V,
                    }),
                );

                if (metaLabel) {
                  trackWidget(
                      hmUI.createWidget(widget.TEXT, {
                        x: CARD_X + CARD_W - padX - metaW,
                        y: bottomY,
                        w: metaW,
                        h: rowH,
                        text: metaLabel,
                        text_size: rW(0.034),
                        color: 0xbbbbbb,
                        align_h: align.RIGHT,
                        align_v: align.CENTER_V,
                      }),
                  );
                }

                currentY += CARD_H + rH(0.031);
              });
            }

            if (lastAnchor) {
              currentY += rH(0.012);
              const laterBtnY = currentY;
              lastLaterBtnY = laterBtnY;
              trackWidget(
                  hmUI.createWidget(widget.BUTTON, {
                    x: pagerBtnX,
                    y: laterBtnY,
                    w: pagerBtnW,
                    h: pagerBtnH,
                    radius: Math.round(pagerBtnH / 2),
                    text: isPaging ? "Later..." : "Later ↓",
                    text_size: rW(0.04),
                    color: 0x00ff88,
                    normal_color: 0x1b2e26,
                    press_color: 0x264236,
                    click_func: () =>
                        loadTimeWindow("next", lastAnchor, laterBtnY - rH(0.22)),
                  }),
              );
              currentY += pagerBtnH + rH(0.032);
            }

            renderBackButton();
          } catch (e) {
            log.error("renderUI failed", e);
            currentY = contentStartY;
            trackWidget(
                hmUI.createWidget(widget.TEXT, {
                  x: margin,
                  y: currentY + rH(0.06),
                  w: usableW,
                  h: rH(0.16),
                  text: "Display error loading routes",
                  text_size: rW(0.042),
                  color: 0xff7777,
                  align_h: align.CENTER_H,
                }),
            );
            currentY += rH(0.22);
            renderBackButton();
          }
        };

        const loadTimeWindow = (direction, anchorIso, spinnerAnchorY = null) => {
          if (!anchorIso || isPaging) return;
          isPaging = true;
          statusBanner = "";

          const fallbackAnchorY =
              direction === "next" && typeof lastLaterBtnY === "number"
                  ? lastLaterBtnY - rH(0.22)
                  : contentStartY + rH(0.09);

          showLoading(
              direction === "prev" ? "Earlier..." : "Later...",
              spinnerAnchorY ?? fallbackAnchorY,
          );

          const guardTimer = setTimeout(() => {
            isPaging = false;
            renderUI();
          }, 15000);

          const query = buildQueryStr(anchorIso, direction);
          this.fetchData(query, (data) => {
            clearTimeout(guardTimer);
            isPaging = false;

            const itineraries = data?.data?.plan?.itineraries;
            if (!Array.isArray(itineraries)) {
              statusBanner = data?.message || data?.error || "Could not load more routes";
              renderUI();
              return;
            }

            const prevCount = currentItineraries.length;
            currentItineraries = mergeAndDeduplicate(currentItineraries, itineraries, direction);
            if (currentItineraries.length === prevCount) {
              statusBanner =
                  direction === "prev"
                      ? "No earlier departures in window"
                      : "No later departures in window";
            } else {
              statusBanner = "";
            }

            app.globalData.routeCacheData = { data: { plan: { itineraries: currentItineraries } } };
            app.globalData.routeCacheQuery = initialQueryStr;
            renderUI();
          });
        };

        if (
            app.globalData.routeCacheData &&
            app.globalData.routeCacheQuery === initialQueryStr &&
            Array.isArray(app.globalData.routeCacheData?.data?.plan?.itineraries)
        ) {
          log.info("Rendering routes directly from persistent globalApp cache");
          currentItineraries = app.globalData.routeCacheData.data.plan.itineraries;
          renderUI();
        } else {
          log.info("Cache miss or fresh query coordinates/time. Fetching from API endpoint...");
          showLoading("Loading...", contentStartY + rH(0.09));
          this.fetchData(initialQueryStr, (data) => {
            const itineraries = data?.data?.plan?.itineraries;
            if (Array.isArray(itineraries)) {
              currentItineraries = mergeAndDeduplicate([], itineraries, null);
              statusBanner = "";
              app.globalData.routeCacheData = { data: { plan: { itineraries: currentItineraries } } };
              app.globalData.routeCacheQuery = initialQueryStr;
            } else {
              currentItineraries = [];
              statusBanner = data?.message || data?.error || "Failed to load routes";
            }
            renderUI();
          });
        }
      },
      fetchData(query, cb) {
        log.info("Fetching data for trip with parameters:", query);

        const app = getApp();
        const token =
            app.globalData && app.globalData["accessToken"]
                ? app.globalData["accessToken"]
                : "";

        this.httpRequest({
          method: "GET",
          url: `${appConfig.url}/api/v1/transport/plan?${query}`,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        })
            .then((result) => {
              log.info("Received result status body data.");
              let responseBody = result?.body;
              if (typeof responseBody === "string") {
                try {
                  responseBody = JSON.parse(responseBody);
                } catch (_e) {
                  responseBody = { error: responseBody || "Invalid response" };
                }
              }
              cb(responseBody);
            })
            .catch((err) => {
              log.error("Error fetching protected data itinerary:", err);
              if (err?.data && err.data.error == "limit_reached") {
                cb({ error: err.data.message || "Unknown error" });
              } else if (err?.data?.error || err?.data?.message) {
                cb({ error: err.data.message || err.data.error });
              } else {
                cb(null);
              }
            });
      },
    })
);
