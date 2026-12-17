// page/index.js
import {
  createWidget,
  deleteWidget,
  widget,
  align,
  text_style,
  event,
  prop,
  setStatusBarVisible,
} from "@zos/ui";
import { getDeviceInfo } from "@zos/device";
import { push, replace } from "@zos/router";
import { BasePage } from "@zeppos/zml/base-page";
import { log } from "@zos/utils";
import { setWakeUpRelaunch } from "@zos/display";
import { LocalStorage } from "@zos/storage";

const AUTH_TIMEOUT_MS = 8000;
const SAVED_TRIPS_KEY = "saved_trips";

function getStorage() {
  return new LocalStorage();
}

function hasSavedTrips() {
  try {
    const raw = getStorage().getItem(SAVED_TRIPS_KEY);
    if (!raw) return false;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) && parsed.length > 0;
  } catch (e) {
    log.error("Failed to check saved trips:", e);
    return false;
  }
}

Page(
    BasePage({
      keepAlive: true,
      state: {
        isChecking: true,
        errorText: "",
        spinnerAnim: null,
        authTimeout: null,
        spinnerAngle: 0,
        activeWidgets: [],
        requestSeq: 0,
      },

      onInit() {
        setWakeUpRelaunch({ relaunch: true });
        log.info("Page onInit triggered.");
      },

      clearTimers() {
        if (this.state.spinnerAnim) {
          clearInterval(this.state.spinnerAnim);
          this.state.spinnerAnim = null;
        }
        if (this.state.authTimeout) {
          clearTimeout(this.state.authTimeout);
          this.state.authTimeout = null;
        }
      },

      clearUI() {
        this.state.activeWidgets.forEach((w) => {
          if (w) {
            try {
              deleteWidget(w);
            } catch (e) {
              log.error("Error destroying widget:", e);
            }
          }
        });
        this.state.activeWidgets = [];
      },

      requestWithTimeout(payload, timeoutMs = AUTH_TIMEOUT_MS) {
        return new Promise((resolve, reject) => {
          let settled = false;

          this.state.authTimeout = setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error("Authentication request timed out"));
            }
          }, timeoutMs);

          this.request(payload)
              .then((res) => {
                if (!settled) {
                  settled = true;
                  clearTimeout(this.state.authTimeout);
                  this.state.authTimeout = null;
                  resolve(res);
                }
              })
              .catch((err) => {
                if (!settled) {
                  settled = true;
                  clearTimeout(this.state.authTimeout);
                  this.state.authTimeout = null;
                  reject(err);
                }
              });
        });
      },

      startAuthCheck() {
        this.clearTimers();
        this.state.isChecking = true;
        this.state.errorText = "";
        this.state.requestSeq += 1;
        const currentSeq = this.state.requestSeq;

        this.clearUI();
        this.renderLoadingUI();

        setTimeout(() => {
          if (currentSeq !== this.state.requestSeq || !this.state.isChecking) {
            return;
          }
          this.verifyAuthentication(currentSeq);
        }, 100);
      },

      verifyAuthentication(seq) {
        log.info("Starting authentication token lookup...");

        this.requestWithTimeout({ method: "GET_TOKEN" })
            .then((data) => {
              if (seq !== this.state.requestSeq) return;
              log.info("Received response from app side:", data);

              if (
                  data &&
                  data.token &&
                  data.expiry &&
                  data.token !== "" &&
                  data.expiry !== ""
              ) {
                const currentTime = Date.now();

                if (currentTime < Number(data.expiry)) {
                  log.info("Token verified successfully. Redirecting...");
                  const app = getApp();
                  app.globalData = app.globalData || {};
                  app.globalData["accessToken"] = data.token;

                  this.clearTimers();
                  this.clearUI();
                  replace({ url: "page/main" });
                  return;
                }
              }

              this.showAuthError(
                  "Session expired.\nPlease open Zepp App\non your phone to login.",
              );
            })
            .catch((err) => {
              if (seq !== this.state.requestSeq) return;
              log.error("Auth routing failure callback:", err);
              this.showAuthError("Connection error.\nEnsure watch is connected.");
            });
      },

      showAuthError(message) {
        this.clearTimers();
        this.state.isChecking = false;
        this.state.errorText = message;

        this.clearUI();
        this.renderErrorUI();
      },

      openSavedTripsOffline() {
        this.state.requestSeq += 1;
        this.state.isChecking = false;
        this.clearTimers();
        this.clearUI();
        push({ url: "page/saved_trips" });
      },

      build() {
        setStatusBarVisible(false);
        log.info("Build lifecycle method invoked.");
        this.startAuthCheck();
      },

      renderLoadingUI() {
        const { width: deviceWidth, height: deviceHeight } = getDeviceInfo();
        const centerX = Math.round(deviceWidth / 2);
        const centerY = Math.round(deviceHeight / 2);

        const loadingText = createWidget(widget.TEXT, {
          x: Math.round(deviceWidth * 0.08),
          y: centerY + Math.round(deviceHeight * 0.1),
          w: deviceWidth - Math.round(deviceWidth * 0.16),
          h: 60,
          color: 0xaaaaaa,
          text_size: 22,
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text: "Checking account...",
        });
        this.state.activeWidgets.push(loadingText);

        const spinner = createWidget(widget.ARC, {
          x: centerX - 30,
          y: centerY - Math.round(deviceHeight * 0.1),
          w: 60,
          h: 60,
          start_angle: 0,
          end_angle: 90,
          color: 0x00e676,
          line_width: 5,
        });
        this.state.activeWidgets.push(spinner);

        this.state.spinnerAnim = setInterval(() => {
          this.state.spinnerAngle = (this.state.spinnerAngle + 15) % 360;
          spinner.setProperty(prop.MORE, {
            start_angle: this.state.spinnerAngle,
            end_angle: this.state.spinnerAngle + 90,
          });
        }, 40);
      },

      renderErrorUI() {
        const { width: deviceWidth, height: deviceHeight } = getDeviceInfo();
        const centerY = Math.round(deviceHeight / 2);
        const showOfflineTrips = hasSavedTrips();

        const errorDisplay = createWidget(widget.TEXT, {
          x: Math.round(deviceWidth * 0.08),
          y: showOfflineTrips
              ? centerY - Math.round(deviceHeight * 0.27)
              : centerY - Math.round(deviceHeight * 0.2),
          w: deviceWidth - Math.round(deviceWidth * 0.16),
          h: Math.round(deviceHeight * 0.23),
          color: 0xff4d4f,
          text_size: 19,
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text_style: text_style.WRAP,
          text: this.state.errorText,
        });
        this.state.activeWidgets.push(errorDisplay);

        const btnW = Math.min(260, Math.round(deviceWidth * 0.74));
        const btnH = 52;
        const retryY = showOfflineTrips
            ? centerY + Math.round(deviceHeight * 0.01)
            : centerY + Math.round(deviceHeight * 0.1);

        const retryBtn = createWidget(widget.BUTTON, {
          x: Math.round((deviceWidth - btnW) / 2),
          y: retryY,
          w: btnW,
          h: btnH,
          radius: Math.round(btnH / 2),
          normal_color: 0x1565c0,
          press_color: 0x1e88e5,
          text: "Retry Link",
          text_size: 19,
          color: 0xffffff,
        });
        this.state.activeWidgets.push(retryBtn);

        retryBtn.addEventListener(event.CLICK_DOWN, () => {
          this.startAuthCheck();
        });

        if (showOfflineTrips) {
          const offlineBtn = createWidget(widget.BUTTON, {
            x: Math.round((deviceWidth - btnW) / 2),
            y: retryY + btnH + 12,
            w: btnW,
            h: btnH,
            radius: Math.round(btnH / 2),
            normal_color: 0x1b5e20,
            press_color: 0x2e7d32,
            text: "Show Saved Trips (Offline)",
            text_size: 16,
            color: 0xffffff,
          });
          this.state.activeWidgets.push(offlineBtn);

          offlineBtn.addEventListener(event.CLICK_DOWN, () => {
            this.openSavedTripsOffline();
          });
        }
      },

      onDestroy() {
        this.state.requestSeq += 1;
        this.state.isChecking = false;
        this.clearTimers();
        this.clearUI();
      },
    }),
);
