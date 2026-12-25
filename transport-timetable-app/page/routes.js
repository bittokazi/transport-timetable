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
        const isRound =
            Math.abs(SCREEN_W - SCREEN_H) <= Math.round(minDim * 0.08);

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
          if (start && end) {
            const diff = new Date(end).getTime() - new Date(start).getTime();
            if (!isNaN(diff)) return Math.round(diff / 60000);
          }
          if (typeof durationSeconds === "number" && !isNaN(durationSeconds)) {
            return Math.round(durationSeconds / 60);
          }
          return 0;
        }

        function formatTime(isoString) {
          if (!isoString) return "--:--";
          const dateObj = new Date(isoString);
          if (isNaN(dateObj.getTime())) {
            return isoString.length >= 16 ? isoString.substring(11, 16) : "--:--";
          }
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
          if (!startIsoString) return "";
          const now = new Date();
          const start = new Date(startIsoString);
          if (isNaN(start.getTime())) return "";
          const diffMins = Math.round((start.getTime() - now.getTime()) / 60000);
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

        let formattedMotisTime = "";
        if (this.state.date && this.state.time) {
          const [year, month, day] = this.state.date.split("-").map(Number);
          const [hour, minute] = this.state.time.split(":").map(Number);
          const localDateObj = new Date(year, month - 1, day, hour, minute, 0);
          formattedMotisTime = encodeURIComponent(localDateObj.toISOString());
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

        const queryStr = `from=${encodeURIComponent(fromPayload)}&to=${encodeURIComponent(toPayload)}&time=${formattedMotisTime}&arriveBy=false&version=${APP_VERSION}`;

        let spinnerTimer = null;
        let loadingArc = null;
        let loadingText = null;

        const showLoading = () => {
          if (loadingArc || loadingText) return;

          this.pauseScreenOffForLoading();

          const spinnerSize = rW(0.1125);
          const spinnerX = Math.round((SCREEN_W - spinnerSize) / 2);
          const spinnerY = currentY + rH(0.09);
          const lineWidth = Math.max(3, rW(0.0125));
          const sweep = 270;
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
            y: spinnerY + spinnerSize + rH(0.03),
            w: usableW,
            h: rH(0.067),
            text: "Loading...",
            text_size: rW(0.042),
            color: 0xaaaaaa,
            align_h: align.CENTER_H,
          });

          spinnerTimer = setInterval(() => {
            angle = (angle + 30) % 360;
            if (loadingArc) {
              loadingArc.setProperty(hmUI.prop.MORE, {
                x: spinnerX,
                y: spinnerY,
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
          this.resetScreenOffAfterLoading();
        };

        const renderUI = (data) => {
          hideLoading();

          const itineraries = data?.data?.plan?.itineraries;
          if (!Array.isArray(itineraries) || itineraries.length === 0) {
            const emptyH = rH(0.21);
            hmUI.createWidget(widget.TEXT, {
              x: margin,
              y: currentY + rH(0.08),
              w: usableW,
              h: emptyH,
              text: data?.message ? data.message : "No routes found",
              text_size: rW(0.05),
              color: 0xaaaaaa,
              align_h: align.CENTER_H,
            });
            currentY += emptyH + rH(0.04);
          } else {
            itineraries.forEach((itinerary) => {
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

              hmUI.createWidget(widget.BUTTON, {
                x: CARD_X,
                y: currentY,
                w: CARD_W,
                h: CARD_H,
                radius: Math.round(CARD_H * 0.14),
                normal_color: 0x262626,
                press_color: 0x333333,
              });

              const timeString = `${formatTime(itinerary.start)} - ${formatTime(itinerary.end)}`;
              const durationW = Math.round(innerW * 0.34);
              const timeW = innerW - durationW - Math.round(innerW * 0.03);
              hmUI.createWidget(widget.TEXT, {
                x: CARD_X + padX,
                y: currentY + padY,
                w: timeW,
                h: rowH,
                text: timeString,
                text_size: rW(0.042),
                color: 0xffffff,
                align_v: align.CENTER_V,
              });

              const durationMinutes = calculateDuration(itinerary);
              const statusPrefix = hasCancelled ? "CXL " : "";
              const durationLabel = `${statusPrefix}${durationMinutes} min`;
              const durationColor = hasCancelled
                  ? 0xff5252
                  : hasLive
                      ? 0x00ff88
                      : 0x69f0ae;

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
              });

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
                  hmUI.createWidget(widget.TEXT, {
                    x: startIconX,
                    y: TIMELINE_Y,
                    w: ellipsisW,
                    h: ICON_SIZE,
                    text: "...",
                    text_size: rW(0.042),
                    color: 0x888888,
                    align_v: align.CENTER_V,
                  });
                  break;
                }

                const imageFile = assetMap[modeLower] || assetMap.default;
                hmUI.createWidget(widget.IMG, {
                  x: startIconX,
                  y: TIMELINE_Y,
                  w: ICON_SIZE,
                  h: ICON_SIZE,
                  src: imageFile,
                  auto_scale: true,
                });

                const lineIdentifier =
                    leg?.route?.shortName ||
                    textIconMap[modeLower] ||
                    textIconMap.default;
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
                });

                startIconX += STEP_TOTAL_W;

                if (i < legs.length - 1) {
                  if (startIconX + ARROW_W + GAP_X * 2 > MAX_X) {
                    hmUI.createWidget(widget.TEXT, {
                      x: startIconX,
                      y: TIMELINE_Y,
                      w: ellipsisW,
                      h: ICON_SIZE,
                      text: "...",
                      text_size: rW(0.042),
                      color: 0x888888,
                      align_v: align.CENTER_V,
                    });
                    break;
                  }

                  const arrowSize = Math.round(ICON_SIZE * 0.34);
                  hmUI.createWidget(widget.IMG, {
                    x: startIconX,
                    y: TIMELINE_Y + Math.round((ICON_SIZE - arrowSize) / 2),
                    w: arrowSize,
                    h: arrowSize,
                    src: assetMap.arrow,
                    auto_scale: true,
                  });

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
              });

              if (metaLabel) {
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
                });
              }

              const cardHitbox = hmUI.createWidget(widget.TEXT, {
                x: CARD_X,
                y: currentY,
                w: CARD_W,
                h: CARD_H,
                text: "",
              });
              cardHitbox.addEventListener(event.CLICK_DOWN, () => {
                this.resetScreenOffAfterLoading();
                push({
                  url: "page/route",
                  params: {
                    trip: itinerary,
                    from: this.state.from,
                    to: this.state.to,
                  },
                });
              });

              currentY += CARD_H + rH(0.031);
            });
          }

          currentY += rH(0.042);

          const btnW = Math.min(rW(0.75), usableW);
          const btnX = Math.round((SCREEN_W - btnW) / 2);
          const btnH = rH(0.125);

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
          });

          hmUI.createWidget(widget.TEXT, {
            x: 0,
            y: currentY + btnH + rH(0.03),
            w: SCREEN_W,
            h: rH(0.18),
            text: "",
          });
        };

        if (
            app.globalData.routeCacheData &&
            app.globalData.routeCacheQuery === queryStr
        ) {
          log.info("Rendering routes directly from persistent globalApp cache");
          renderUI(app.globalData.routeCacheData);
        } else {
          log.info("Cache miss or fresh query coordinates/time. Fetching from API endpoint...");
          showLoading();
          this.fetchData(queryStr, (data) => {
            if (data?.data?.plan?.itineraries) {
              app.globalData.routeCacheData = data;
              app.globalData.routeCacheQuery = queryStr;
            }
            renderUI(data);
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
              const responseBody =
                  typeof result.body === "string"
                      ? JSON.parse(result.body)
                      : result.body;
              cb(responseBody);
            })
            .catch((err) => {
              log.error("Error fetching protected data itinerary:", err);
              if (err.data && err.data.error == "limit_reached") {
                cb({ error: err.data.message || "Unknown error" });
              } else {
                cb(null);
              }
            });
      },
    })
);
