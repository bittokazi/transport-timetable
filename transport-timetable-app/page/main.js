// main.js
import {
  createWidget,
  widget,
  align,
  text_style,
  event,
  prop,
  setStatusBarVisible,
} from "@zos/ui";
import { getDeviceInfo } from "@zos/device";
import { push } from "@zos/router";
import { BasePage } from "@zeppos/zml/base-page";
import { setWakeUpRelaunch } from "@zos/display";
import { Geolocation } from "@zos/sensor";
import { showToast } from "@zos/interaction";
import { APP_VERSION } from "./../common/version";

Page(
    BasePage({
      keepAlive: true,
      state: {
        selectedDate: "",
        selectedTime: "",
        fromTextWidget: null,
        toTextWidget: null,
        dateTextWidget: null,
        timeTextWidget: null,
        geolocation: null,
        geoTimeout: null,
        isLocating: false,
        activeTarget: null,
        layoutMetrics: null,
      },

      onInit() {
        try {
          setWakeUpRelaunch({ relaunch: true });
        } catch (_e) {}

        const app = getApp();
        const globalData = app.globalData || {};

        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, "0");
        const dd = String(now.getDate()).padStart(2, "0");
        const hh = String(now.getHours()).padStart(2, "0");
        const min = String(now.getMinutes()).padStart(2, "0");

        this.state.selectedDate = globalData["routeDate"] || `${yyyy}-${mm}-${dd}`;
        this.state.selectedTime = globalData["routeTime"] || `${hh}:${min}`;
      },

      onResume() {
        this.syncSelectionUI();

        const app = getApp();
        const globalData = app.globalData || {};

        if (
            globalData["routeDate"] &&
            globalData["routeDate"] !== this.state.selectedDate
        ) {
          this.state.selectedDate = globalData["routeDate"];
          if (this.state.dateTextWidget) {
            this.state.dateTextWidget.setProperty(prop.TEXT, this.state.selectedDate);
          }
        }

        if (
            globalData["routeTime"] &&
            globalData["routeTime"] !== this.state.selectedTime
        ) {
          this.state.selectedTime = globalData["routeTime"];
          if (this.state.timeTextWidget) {
            this.state.timeTextWidget.setProperty(prop.TEXT, this.state.selectedTime);
          }
        }
      },

      onDestroy() {
        this.cleanupGeolocation(true);
      },

      syncSelectionUI() {
        const app = getApp();
        const globalData = app.globalData || {};

        if (this.state.fromTextWidget) {
          const fromSelection = globalData["fromSelection"];
          const fromName =
              fromSelection && fromSelection.name ? fromSelection.name : "Select From";
          this.state.fromTextWidget.setProperty(prop.MORE, {
            text: fromName,
            color: fromSelection ? 0xffffff : 0x999999,
          });
        }

        if (this.state.toTextWidget) {
          const toSelection = globalData["toSelection"];
          const toName =
              toSelection && toSelection.name ? toSelection.name : "Select To";
          this.state.toTextWidget.setProperty(prop.MORE, {
            text: toName,
            color: toSelection ? 0xffffff : 0x999999,
          });
        }
      },

      swapLocations() {
        const app = getApp();
        if (!app.globalData) app.globalData = {};

        const temp = app.globalData["fromSelection"];
        app.globalData["fromSelection"] = app.globalData["toSelection"];
        app.globalData["toSelection"] = temp;

        this.syncSelectionUI();
      },

      cleanupGeolocation(immediate = false) {
        this.state.isLocating = false;
        this.state.activeTarget = null;

        if (this.state.geoTimeout) {
          clearTimeout(this.state.geoTimeout);
          this.state.geoTimeout = null;
        }

        const stopSensor = () => {
          if (this.state.geolocation) {
            try {
              this.state.geolocation.stop();
            } catch (_e) {}
          }
        };

        if (immediate) {
          stopSensor();
        } else {
          setTimeout(stopSensor, 500);
        }
      },

      fetchCurrentLocation(targetType) {
        if (this.state.isLocating) {
          showToast({ content: "Already getting location..." });
          return;
        }

        this.state.isLocating = true;
        this.state.activeTarget = targetType;

        const targetWidget =
            targetType === "FROM" ? this.state.fromTextWidget : this.state.toTextWidget;

        if (targetWidget) {
          targetWidget.setProperty(prop.MORE, {
            text: "Locating...",
            color: 0x29b6f6,
          });
        }

        try {
          if (!this.state.geolocation) {
            this.state.geolocation = new Geolocation();
            this.state.geolocation.onChange(() => {
              if (!this.state.isLocating || !this.state.geolocation) return;

              if (this.state.geolocation.getStatus() === "A") {
                const lat = this.state.geolocation.getLatitude();
                const lon = this.state.geolocation.getLongitude();

                if (
                    typeof lat === "number" &&
                    typeof lon === "number" &&
                    !isNaN(lat) &&
                    !isNaN(lon) &&
                    !(lat === 0 && lon === 0)
                ) {
                  const target = this.state.activeTarget;
                  this.cleanupGeolocation(false);

                  const app = getApp();
                  if (!app.globalData) app.globalData = {};

                  const locationObj = {
                    name: "Current Location",
                    lat,
                    lon,
                    latitude: lat,
                    longitude: lon,
                  };

                  if (target === "FROM") {
                    app.globalData["fromSelection"] = locationObj;
                  } else if (target === "TO") {
                    app.globalData["toSelection"] = locationObj;
                  }

                  this.syncSelectionUI();
                  showToast({ content: "Location updated" });
                }
              }
            });
          }

          this.state.geolocation.start();

          this.state.geoTimeout = setTimeout(() => {
            if (this.state.isLocating) {
              this.cleanupGeolocation(false);
              this.syncSelectionUI();
              showToast({ content: "GPS timeout - try outdoors" });
            }
          }, 20000);
        } catch (_e) {
          this.cleanupGeolocation(false);
          this.syncSelectionUI();
          showToast({ content: "GPS error" });
        }
      },

      build() {
        setStatusBarVisible(false);
        const app = getApp();
        const globalData = app.globalData || {};

        const deviceInfo = getDeviceInfo() || {};
        const SCREEN_W = deviceInfo.width || 480;
        const SCREEN_H = deviceInfo.height || SCREEN_W;
        const minDim = Math.min(SCREEN_W, SCREEN_H);
        const isRound =
            Math.abs(SCREEN_W - SCREEN_H) <= Math.round(minDim * 0.08);

        const rW = (ratio) => Math.round(SCREEN_W * ratio);
        const rH = (ratio) => Math.round(SCREEN_H * ratio);
        const rMin = (ratio) => Math.round(minDim * ratio);

        const containerWidth = Math.min(
            Math.round(minDim * 0.84),
            Math.round(SCREEN_W * (isRound ? 0.82 : 0.9))
        );
        const containerX = Math.round((SCREEN_W - containerWidth) / 2);

        this.state.layoutMetrics = {
          SCREEN_W,
          SCREEN_H,
          isRound,
          rW,
          rH,
          width: containerWidth,
        };

        const locBtnWidth = Math.max(48, rMin(0.135));
        const locBtnGap = Math.max(6, rMin(0.018));
        const inputBoxWidth = containerWidth - locBtnWidth - locBtnGap;
        const locBtnX = containerX + inputBoxWidth + locBtnGap;

        const inputH = Math.max(54, rH(0.142));
        const rowStep = inputH + Math.max(10, rH(0.025));
        const inputRadius = Math.round(inputH * 0.26);
        const textPadX = Math.max(10, rMin(0.03));

        let currentY = rH(0.09);
        const fromRowY = currentY;

        const fromText = globalData["fromSelection"]?.name || "Select From";

        createWidget(widget.BUTTON, {
          x: containerX,
          y: currentY,
          w: inputBoxWidth,
          h: inputH,
          radius: inputRadius,
          normal_color: 0x1a1a1a,
          press_color: 0x2d2d2d,
        });

        this.state.fromTextWidget = createWidget(widget.TEXT, {
          x: containerX + textPadX,
          y: currentY,
          w: Math.max(40, inputBoxWidth - textPadX * 2),
          h: inputH,
          color: globalData["fromSelection"] ? 0xffffff : 0x999999,
          text_size: Math.max(16, rMin(0.05)),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: fromText,
        });

        const fromClickTarget = createWidget(widget.TEXT, {
          x: containerX,
          y: currentY,
          w: inputBoxWidth,
          h: inputH,
          text: "",
        });
        fromClickTarget.addEventListener(event.CLICK_DOWN, () => {
          push({ url: "page/input", params: { type: "FROM" } });
        });

        const fromLocBtn = createWidget(widget.BUTTON, {
          x: locBtnX,
          y: currentY,
          w: locBtnWidth,
          h: inputH,
          radius: inputRadius,
          normal_color: 0x132638,
          press_color: 0x1f3f5c,
          text: "⊙",
          text_size: Math.max(18, rMin(0.058)),
          color: 0x29b6f6,
        });
        fromLocBtn.addEventListener(event.CLICK_DOWN, () => {
          this.fetchCurrentLocation("FROM");
        });

        currentY += rowStep;
        const toRowY = currentY;

        const toText = globalData["toSelection"]?.name || "Select To";

        createWidget(widget.BUTTON, {
          x: containerX,
          y: currentY,
          w: inputBoxWidth,
          h: inputH,
          radius: inputRadius,
          normal_color: 0x1a1a1a,
          press_color: 0x2d2d2d,
        });

        this.state.toTextWidget = createWidget(widget.TEXT, {
          x: containerX + textPadX,
          y: currentY,
          w: Math.max(40, inputBoxWidth - textPadX * 2),
          h: inputH,
          color: globalData["toSelection"] ? 0xffffff : 0x999999,
          text_size: Math.max(16, rMin(0.05)),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.ELLIPSIS,
          text: toText,
        });

        const toClickTarget = createWidget(widget.TEXT, {
          x: containerX,
          y: currentY,
          w: inputBoxWidth,
          h: inputH,
          text: "",
        });
        toClickTarget.addEventListener(event.CLICK_DOWN, () => {
          push({ url: "page/input", params: { type: "TO" } });
        });

        const toLocBtn = createWidget(widget.BUTTON, {
          x: locBtnX,
          y: currentY,
          w: locBtnWidth,
          h: inputH,
          radius: inputRadius,
          normal_color: 0x132638,
          press_color: 0x1f3f5c,
          text: "⊙",
          text_size: Math.max(18, rMin(0.058)),
          color: 0x29b6f6,
        });
        toLocBtn.addEventListener(event.CLICK_DOWN, () => {
          this.fetchCurrentLocation("TO");
        });

        const swapSize = Math.max(34, rMin(0.092));
        const swapX = containerX + Math.round((inputBoxWidth - swapSize) / 2);
        const swapY = Math.round((fromRowY + inputH + toRowY - swapSize) / 2);

        const swapBtn = createWidget(widget.BUTTON, {
          x: swapX,
          y: swapY,
          w: swapSize,
          h: swapSize,
          radius: Math.round(swapSize / 2),
          normal_color: 0x2c2c2c,
          press_color: 0x454545,
          text: "⇅",
          text_size: Math.max(15, rMin(0.046)),
          color: 0x00e676,
        });
        swapBtn.addEventListener(event.CLICK_DOWN, () => {
          this.swapLocations();
        });

        currentY += rowStep;

        const splitGap = Math.max(10, rMin(0.033));
        const splitWidth = Math.round((containerWidth - splitGap) / 2);
        const dtH = Math.max(46, rH(0.125));
        const dtRadius = Math.round(dtH * 0.26);

        createWidget(widget.BUTTON, {
          x: containerX,
          y: currentY,
          w: splitWidth,
          h: dtH,
          radius: dtRadius,
          normal_color: 0x24190b,
          press_color: 0x3d2b14,
        });

        this.state.dateTextWidget = createWidget(widget.TEXT, {
          x: containerX,
          y: currentY,
          w: splitWidth,
          h: dtH,
          color: 0xffa726,
          text_size: Math.max(14, rMin(0.045)),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.NONE,
          text: this.state.selectedDate,
        });

        const dateWidget = createWidget(widget.TEXT, {
          x: containerX,
          y: currentY,
          w: splitWidth,
          h: dtH,
          text: "",
        });
        dateWidget.addEventListener(event.CLICK_DOWN, () => {
          push({ url: "page/date_pick" });
        });

        const timeX = containerX + splitWidth + splitGap;

        createWidget(widget.BUTTON, {
          x: timeX,
          y: currentY,
          w: splitWidth,
          h: dtH,
          radius: dtRadius,
          normal_color: 0x0a1b24,
          press_color: 0x122e3d,
        });

        this.state.timeTextWidget = createWidget(widget.TEXT, {
          x: timeX,
          y: currentY,
          w: splitWidth,
          h: dtH,
          color: 0x29b6f6,
          text_size: Math.max(14, rMin(0.045)),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.NONE,
          text: this.state.selectedTime,
        });

        const timeWidget = createWidget(widget.TEXT, {
          x: timeX,
          y: currentY,
          w: splitWidth,
          h: dtH,
          text: "",
        });
        timeWidget.addEventListener(event.CLICK_DOWN, () => {
          push({ url: "page/time_pick" });
        });

        currentY += dtH + Math.max(10, rH(0.033));

        const searchH = Math.max(50, rH(0.133));
        const showRouteWidget = createWidget(widget.BUTTON, {
          x: containerX,
          y: currentY,
          w: containerWidth,
          h: searchH,
          radius: Math.round(searchH / 2),
          normal_color: 0x00e676,
          press_color: 0x00c853,
          text: "Search",
          text_size: Math.max(16, rMin(0.05)),
          color: 0x000000,
        });
        showRouteWidget.addEventListener(event.CLICK_DOWN, () => {
          const freshGlobalData = getApp().globalData || {};
          const verifiedFrom = freshGlobalData["fromSelection"];
          const verifiedTo = freshGlobalData["toSelection"];

          if (verifiedFrom && verifiedTo) {
            push({
              url: "page/routes",
              params: {
                from: verifiedFrom,
                to: verifiedTo,
                date: this.state.selectedDate,
                time: this.state.selectedTime,
                token: freshGlobalData["accessToken"],
              },
            });
          }
        });

        const secondaryGap = Math.max(8, rMin(0.025));
        const secondaryBtnW = Math.round((containerWidth - secondaryGap) / 2);
        const secondaryBtnH = Math.max(40, rH(0.104));
        const secondaryRowY = currentY + searchH + Math.max(8, rH(0.021));

        const savedTripsButton = createWidget(widget.BUTTON, {
          x: containerX,
          y: secondaryRowY,
          w: secondaryBtnW,
          h: secondaryBtnH,
          radius: Math.round(secondaryBtnH * 0.4),
          normal_color: 0x15432b,
          press_color: 0x1e5e3d,
          text: "Saved Trips",
          text_size: Math.max(13, rMin(0.034)),
          color: 0x00e676,
        });
        savedTripsButton.addEventListener(event.CLICK_DOWN, () => {
          push({ url: "page/saved_trips" });
        });

        const favoritesButton = createWidget(widget.BUTTON, {
          x: containerX + secondaryBtnW + secondaryGap,
          y: secondaryRowY,
          w: secondaryBtnW,
          h: secondaryBtnH,
          radius: Math.round(secondaryBtnH * 0.4),
          normal_color: 0x1f3c5c,
          press_color: 0x2f557f,
          text: "Favorites",
          text_size: Math.max(13, rMin(0.034)),
          color: 0xffffff,
        });
        favoritesButton.addEventListener(event.CLICK_DOWN, () => {
          push({ url: "page/favorites" });
        });

        const versionStr = `v${APP_VERSION}`;
        const versionY = secondaryRowY + secondaryBtnH + Math.max(6, rH(0.017));
        const versionH = Math.max(24, rH(0.066));

        createWidget(widget.TEXT, {
          x: containerX,
          y: versionY,
          w: containerWidth,
          h: versionH,
          color: 0xffffff,
          text_size: Math.max(12, rMin(0.034)),
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.NONE,
          text: versionStr,
        });

        createWidget(widget.TEXT, {
          x: 0,
          y: versionY + versionH + rH(0.13),
          w: SCREEN_W,
          h: rH(0.18),
          text: "",
        });
      },
    })
);
