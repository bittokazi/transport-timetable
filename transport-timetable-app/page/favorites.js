// page/favorites.js
import {
  createWidget,
  deleteWidget,
  widget,
  align,
  prop,
  setStatusBarVisible,
} from "@zos/ui";
import { BasePage } from "@zeppos/zml/base-page";
import { back } from "@zos/router";
import { LocalStorage } from "@zos/storage";
import { getDeviceInfo } from "@zos/device";
import { setWakeUpRelaunch } from "@zos/display";
import { log } from "@zos/utils";
import appConfig from "./../common/config";

const storage = new LocalStorage();

function destroyWidgetSafe(w) {
  if (!w) return;
  try {
    if (typeof w.remove === "function") {
      w.remove();
    } else {
      deleteWidget(w);
    }
  } catch (_e) {
    // Ignore stale widget handles
  }
}

Page(
    BasePage({
      state: {
        searchTimeout: null,
        currentResults: [],
        favoritesList: [],
        layoutMetrics: null,
      },
      onInit() {
        try {
          setWakeUpRelaunch({ relaunch: true });
        } catch (e) {
          log.error("Failed to set wake up relaunch", e);
        }

        this.state.searchTimeout = null;
        this.state.currentResults = [];
        this.state.favoritesList = this.loadFavorites();
      },
      onDestroy() {
        if (this.state.searchTimeout) {
          clearTimeout(this.state.searchTimeout);
          this.state.searchTimeout = null;
        }
      },
      getFavoriteKey(item) {
        if (!item) return "";
        if (item.id) return `id:${String(item.id)}`;

        const lat = Number(item.lat);
        const lon = Number(item.lon);
        if (!Number.isNaN(lat) && !Number.isNaN(lon)) {
          return `coord:${lat.toFixed(5)}:${lon.toFixed(5)}`;
        }

        if (item.name) {
          return `name:${String(item.name).trim().toLowerCase()}`;
        }

        return "";
      },
      loadFavorites() {
        try {
          const saved = storage.getItem("favorite_places");
          if (!saved) return [];

          const parsed = typeof saved === "string" ? JSON.parse(saved) : saved;
          return Array.isArray(parsed) ? parsed : [];
        } catch (_e) {
          return [];
        }
      },
      persistFavorites(list) {
        try {
          storage.setItem("favorite_places", JSON.stringify(list));
          this.state.favoritesList = list;
        } catch (_e) {
          // ignore persistence errors
        }
      },
      addFavoriteFromPayload(place) {
        if (!place || !place.name) return false;

        const list = this.loadFavorites();
        const key = this.getFavoriteKey(place);
        if (!key) return false;

        const duplicate = list.some(
            (favorite) => this.getFavoriteKey(favorite) === key
        );
        if (duplicate) return false;

        const normalized = {
          ...place,
          name: place.name,
          id: place.id || null,
          lat: place.lat ?? null,
          lon: place.lon ?? null,
        };

        list.push(normalized);
        this.persistFavorites(list);
        return true;
      },
      removeFavorite(item) {
        const list = this.loadFavorites();
        const key = this.getFavoriteKey(item);
        if (!key) return;

        const filtered = list.filter(
            (favorite) => this.getFavoriteKey(favorite) !== key
        );
        this.persistFavorites(filtered);
      },
      fetchData(_ref, query, cb) {
        if (this.state.searchTimeout) {
          clearTimeout(this.state.searchTimeout);
          this.state.searchTimeout = null;
        }

        if (!query || !query.trim()) {
          this.state.currentResults = [];
          cb([]);
          return;
        }

        this.state.searchTimeout = setTimeout(() => {
          const app = getApp();
          const token =
              app.globalData && app.globalData["accessToken"]
                  ? app.globalData["accessToken"]
                  : "";

          this.httpRequest({
            method: "GET",
            url: `${appConfig.url}/api/v1/transport/search?query=${encodeURIComponent(query)}`,
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
            },
          })
              .then((result) => {
                const responseBody =
                    typeof result.body === "string"
                        ? JSON.parse(result.body)
                        : result.body;
                this.state.currentResults = Array.isArray(responseBody)
                    ? responseBody
                    : [];
                cb(this.state.currentResults);
              })
              .catch(() => {
                this.state.currentResults = [];
                cb([]);
              });
        }, 300);
      },
      build() {
        setStatusBarVisible(false);
        const refPage = this;
        let inputText = "";
        let searchScrollOffset = 0;
        let favScrollOffset = 0;
        let isNumericMode = false;
        let requestSeq = 0;

        let dynamicWidgets = [];
        let keyboardWidgets = [];
        let currentSuggestionsData = [];

        const deviceInfo = getDeviceInfo() || {};
        const SCREEN_W = deviceInfo.width || 480;
        const SCREEN_H = deviceInfo.height || SCREEN_W;
        const minDim = Math.min(SCREEN_W, SCREEN_H);
        const isRound =
            Math.abs(SCREEN_W - SCREEN_H) <= Math.round(minDim * 0.08);

        const rW = (ratio) => Math.round(SCREEN_W * ratio);
        const rH = (ratio) => Math.round(SCREEN_H * ratio);
        const rMin = (ratio) => Math.round(minDim * ratio);

        this.state.layoutMetrics = { SCREEN_W, SCREEN_H, isRound, rW, rH };

        function getCircleChordWidth(centerY, insetRatio = 0.92) {
          if (!isRound) return SCREEN_W * insetRatio;
          const radius = SCREEN_H / 2;
          const dy = Math.min(radius, Math.abs(centerY - radius));
          const halfChord = Math.sqrt(Math.max(0, radius * radius - dy * dy));
          return halfChord * 2 * insetRatio;
        }

        const VISIBLE_ROWS = 3;
        const ITEM_H = Math.max(34, rH(0.088));
        const BTN_H = Math.max(30, Math.round(ITEM_H * 0.9));

        const LIST_TOP = rH(0.135);
        const LIST_H = VISIBLE_ROWS * ITEM_H - Math.max(2, rH(0.008));
        const LIST_LEFT = Math.round(minDim * (isRound ? 0.11 : 0.06));
        const scrollBtnW = Math.max(34, rMin(0.1));
        const scrollBtnGap = Math.max(4, rMin(0.012));
        const SCROLL_BTN_X = SCREEN_W - LIST_LEFT - scrollBtnW;
        const LIST_W = Math.max(80, SCROLL_BTN_X - scrollBtnGap - LIST_LEFT);

        const inputH = Math.max(32, rH(0.082));
        const inputWidget = createWidget(widget.TEXT, {
          x: Math.round(SCREEN_W * 0.08),
          y: rH(0.038),
          w: SCREEN_W - Math.round(SCREEN_W * 0.16),
          h: inputH,
          text_size: Math.max(15, rMin(0.044)),
          color: 0xffffff,
          align_h: align.CENTER_H,
          align_v: align.CENTER_V,
          text: "Type to add favorite...",
        });

        function clearDynamicWidgets() {
          dynamicWidgets.forEach(destroyWidgetSafe);
          dynamicWidgets = [];
        }

        function clearKeyboardWidgets() {
          keyboardWidgets.forEach(destroyWidgetSafe);
          keyboardWidgets = [];
        }

        function renderContent() {
          clearDynamicWidgets();

          const bgClear = createWidget(widget.FILL_RECT, {
            x: LIST_LEFT,
            y: LIST_TOP,
            w: LIST_W,
            h: LIST_H,
            color: 0x000000,
          });
          if (bgClear) dynamicWidgets.push(bgClear);

          const isSearching = inputText.trim().length > 0;
          const emptyY = LIST_TOP + Math.round((LIST_H - rH(0.07)) / 2);
          const emptyH = Math.max(26, rH(0.07));
          const rowFontSize = Math.max(12, rMin(0.033));
          const removeFontSize = Math.max(11, rMin(0.029));
          const scrollFontSize = Math.max(13, rMin(0.036));

          if (isSearching) {
            if (!currentSuggestionsData.length) {
              const emptyText = createWidget(widget.TEXT, {
                x: LIST_LEFT,
                y: emptyY,
                w: LIST_W,
                h: emptyH,
                text: "Searching...",
                text_size: rowFontSize,
                color: 0x999999,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
              });
              if (emptyText) dynamicWidgets.push(emptyText);
              return;
            }

            const maxScroll = Math.max(
                0,
                (currentSuggestionsData.length - VISIBLE_ROWS) * ITEM_H
            );
            if (searchScrollOffset < 0) searchScrollOffset = 0;
            if (searchScrollOffset > maxScroll) searchScrollOffset = maxScroll;

            currentSuggestionsData.forEach((itemObj, i) => {
              const baseY = LIST_TOP + i * ITEM_H;
              const y = baseY - searchScrollOffset;

              if (y < LIST_TOP || y + BTN_H > LIST_TOP + LIST_H) return;

              const resultButton = createWidget(widget.BUTTON, {
                x: LIST_LEFT,
                y,
                w: LIST_W,
                h: BTN_H,
                radius: Math.max(6, Math.round(BTN_H * 0.22)),
                text: itemObj.name,
                text_size: rowFontSize,
                normal_color: 0x1d2b3a,
                press_color: 0x2f4866,
                click_func: () => {
                  const payload = itemObj.rawPayload || itemObj;
                  refPage.addFavoriteFromPayload(payload);
                  inputText = "";
                  searchScrollOffset = 0;
                  currentSuggestionsData = [];
                  if (inputWidget) {
                    inputWidget.setProperty(prop.TEXT, "Type to add favorite...");
                  }
                  renderContent();
                },
              });

              if (resultButton) dynamicWidgets.push(resultButton);
            });

            if (maxScroll > 0) {
              const upBtn = createWidget(widget.BUTTON, {
                x: SCROLL_BTN_X,
                y: LIST_TOP,
                w: scrollBtnW,
                h: BTN_H,
                radius: 6,
                text: "▲",
                text_size: scrollFontSize,
                normal_color: 0x333333,
                press_color: 0x555555,
                click_func: () => {
                  searchScrollOffset = Math.max(0, searchScrollOffset - ITEM_H);
                  renderContent();
                },
              });
              const downBtn = createWidget(widget.BUTTON, {
                x: SCROLL_BTN_X,
                y: LIST_TOP + LIST_H - BTN_H,
                w: scrollBtnW,
                h: BTN_H,
                radius: 6,
                text: "▼",
                text_size: scrollFontSize,
                normal_color: 0x333333,
                press_color: 0x555555,
                click_func: () => {
                  searchScrollOffset = Math.min(
                      maxScroll,
                      searchScrollOffset + ITEM_H
                  );
                  renderContent();
                },
              });
              if (upBtn) dynamicWidgets.push(upBtn);
              if (downBtn) dynamicWidgets.push(downBtn);
            }
          } else {
            const favorites = refPage.loadFavorites();
            if (!favorites.length) {
              const emptyText = createWidget(widget.TEXT, {
                x: LIST_LEFT,
                y: emptyY,
                w: LIST_W,
                h: emptyH,
                text: "No favorite places saved",
                text_size: rowFontSize,
                color: 0x777777,
                align_h: align.CENTER_H,
                align_v: align.CENTER_V,
              });
              if (emptyText) dynamicWidgets.push(emptyText);
              return;
            }

            const maxScroll = Math.max(
                0,
                (favorites.length - VISIBLE_ROWS) * ITEM_H
            );
            if (favScrollOffset < 0) favScrollOffset = 0;
            if (favScrollOffset > maxScroll) favScrollOffset = maxScroll;

            const rowGap = Math.max(4, rMin(0.014));
            const selectBtnW = Math.max(48, Math.round(LIST_W * 0.68));
            const removeBtnW = Math.max(36, LIST_W - selectBtnW - rowGap);

            favorites.forEach((favorite, index) => {
              const baseY = LIST_TOP + index * ITEM_H;
              const y = baseY - favScrollOffset;

              if (y < LIST_TOP || y + BTN_H > LIST_TOP + LIST_H) return;

              const selectButton = createWidget(widget.BUTTON, {
                x: LIST_LEFT,
                y,
                w: selectBtnW,
                h: BTN_H,
                radius: Math.max(6, Math.round(BTN_H * 0.22)),
                text: favorite.name,
                text_size: rowFontSize,
                normal_color: 0x2a2a2a,
                press_color: 0x404040,
                click_func: () => {},
              });

              const removeButton = createWidget(widget.BUTTON, {
                x: LIST_LEFT + selectBtnW + rowGap,
                y,
                w: removeBtnW,
                h: BTN_H,
                radius: Math.max(6, Math.round(BTN_H * 0.22)),
                text: "Remove",
                text_size: removeFontSize,
                normal_color: 0x5d1d1d,
                press_color: 0x7d2b2b,
                click_func: () => {
                  refPage.removeFavorite(favorite);
                  renderContent();
                },
              });

              if (selectButton) dynamicWidgets.push(selectButton);
              if (removeButton) dynamicWidgets.push(removeButton);
            });

            if (maxScroll > 0) {
              const upBtn = createWidget(widget.BUTTON, {
                x: SCROLL_BTN_X,
                y: LIST_TOP,
                w: scrollBtnW,
                h: BTN_H,
                radius: 6,
                text: "▲",
                text_size: scrollFontSize,
                normal_color: 0x333333,
                press_color: 0x555555,
                click_func: () => {
                  favScrollOffset = Math.max(0, favScrollOffset - ITEM_H);
                  renderContent();
                },
              });
              const downBtn = createWidget(widget.BUTTON, {
                x: SCROLL_BTN_X,
                y: LIST_TOP + LIST_H - BTN_H,
                w: scrollBtnW,
                h: BTN_H,
                radius: 6,
                text: "▼",
                text_size: scrollFontSize,
                normal_color: 0x333333,
                press_color: 0x555555,
                click_func: () => {
                  favScrollOffset = Math.min(maxScroll, favScrollOffset + ITEM_H);
                  renderContent();
                },
              });
              if (upBtn) dynamicWidgets.push(upBtn);
              if (downBtn) dynamicWidgets.push(downBtn);
            }
          }
        }

        function refreshInput() {
          if (!inputWidget) return;
          const currentSeq = ++requestSeq;
          const query = inputText;

          inputWidget.setProperty(prop.TEXT, query || "Type to add favorite...");

          if (!query.trim()) {
            searchScrollOffset = 0;
            currentSuggestionsData = [];
            renderContent();
            return;
          }

          refPage.fetchData(refPage, query, (data) => {
            if (currentSeq !== requestSeq) return;
            currentSuggestionsData = [];
            if (Array.isArray(data)) {
              data.forEach((item) => {
                if (item && item.name) {
                  currentSuggestionsData.push({
                    name: item.name,
                    rawPayload: item,
                  });
                }
              });
            }
            renderContent();
          });
        }

        function handleKeyInput(key) {
          inputText += key;
          searchScrollOffset = 0;
          currentSuggestionsData = [];
          renderContent();
          refreshInput();
        }

        // Larger, screen-relative keyboard keys bounded to the circular chord
        const keyboardStartY = rH(0.415);
        const rowHeight = rH(0.086);
        const keyGap = Math.max(2, rMin(0.004));
        const keyMarginX = Math.round(minDim * (isRound ? 0.065 : 0.035));
        const baseKeyW = Math.max(
            22,
            Math.floor((SCREEN_W - keyMarginX * 2 - keyGap * 8) / 9)
        );
        const keyH = Math.round(rowHeight * 0.88);
        const keyFontSize = Math.max(13, rMin(0.034));
        const toggleFontSize = Math.max(10, rMin(0.025));

        function getRowMetrics(keys, y) {
          const count = keys.length;
          const chordW = getCircleChordWidth(y + keyH / 2, isRound ? 0.94 : 0.92);
          const maxRowW = Math.max(120, Math.min(SCREEN_W - keyMarginX * 2, chordW));
          const fitKeyW = Math.floor((maxRowW - keyGap * (count - 1)) / count);
          const w = Math.max(20, Math.min(baseKeyW, fitKeyW));
          const totalW = count * w + (count - 1) * keyGap;
          const startX = Math.round((SCREEN_W - totalW) / 2);
          return { keyW: w, startX };
        }

        function renderKeyboard() {
          clearKeyboardWidgets();

          const rows = isNumericMode
              ? [
                {
                  keys: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
                  y: keyboardStartY,
                },
                {
                  keys: ["0", "-", "/", ":", ".", ",", "@", "(", ")"],
                  y: keyboardStartY + rowHeight,
                },
                {
                  keys: ["ABC", "_", "#", "+", "&", "!", "?", "00", ""],
                  y: keyboardStartY + rowHeight * 2,
                },
              ]
              : [
                {
                  keys: ["Q", "W", "E", "R", "T", "Y", "U", "I", "O"],
                  y: keyboardStartY,
                },
                {
                  keys: ["P", "A", "S", "D", "F", "G", "H", "J", "K"],
                  y: keyboardStartY + rowHeight,
                },
                {
                  keys: ["?123", "L", "Z", "X", "C", "V", "B", "N", "M"],
                  y: keyboardStartY + rowHeight * 2,
                },
              ];

          rows.forEach((row) => {
            const { keyW: rowKeyW, startX } = getRowMetrics(row.keys, row.y);
            row.keys.forEach((key, index) => {
              if (key === "") return;

              const isToggle = key === "?123" || key === "ABC";
              const btn = createWidget(widget.BUTTON, {
                x: startX + index * (rowKeyW + keyGap),
                y: row.y,
                w: rowKeyW,
                h: keyH,
                radius: Math.max(5, rMin(0.015)),
                text: key,
                text_size: isToggle ? toggleFontSize : keyFontSize,
                normal_color: isToggle ? 0x1f3c5c : 0x2d2d2d,
                press_color: isToggle ? 0x2f557f : 0x444444,
                click_func: () => {
                  if (key === "?123") {
                    isNumericMode = true;
                    renderKeyboard();
                  } else if (key === "ABC") {
                    isNumericMode = false;
                    renderKeyboard();
                  } else {
                    handleKeyInput(key);
                  }
                },
              });
              if (btn) keyboardWidgets.push(btn);
            });
          });
        }

        // Control Row (BACK, SPACE, DEL) fitted to the lower circular chord
        const controlRowY = keyboardStartY + rowHeight * 3 + Math.max(4, rH(0.012));
        const controlH = Math.max(32, Math.round(rowHeight * 0.86));
        const ctrlGap = Math.max(4, rMin(0.01));

        const ctrlChordW = getCircleChordWidth(
            controlRowY + controlH / 2,
            isRound ? 0.9 : 0.88
        );
        const usableWidth = Math.min(
            SCREEN_W - Math.round(minDim * 0.12),
            Math.round(ctrlChordW)
        );
        const btnMargin = Math.round((SCREEN_W - usableWidth) / 2);
        const backW = Math.round(usableWidth * 0.22);
        const delW = Math.round(usableWidth * 0.22);
        const spaceW = Math.max(40, usableWidth - backW - delW - ctrlGap * 2);
        const spaceX = btnMargin + backW + ctrlGap;
        const delX = spaceX + spaceW + ctrlGap;
        const ctrlFontSize = Math.max(11, rMin(0.029));

        createWidget(widget.BUTTON, {
          x: btnMargin,
          y: controlRowY,
          w: backW,
          h: controlH,
          radius: 7,
          text: "BACK",
          text_size: ctrlFontSize,
          normal_color: 0x333333,
          press_color: 0x555555,
          click_func: () => back(),
        });

        createWidget(widget.BUTTON, {
          x: spaceX,
          y: controlRowY,
          w: spaceW,
          h: controlH,
          radius: 7,
          text: "SPACE",
          text_size: ctrlFontSize,
          normal_color: 0x222222,
          press_color: 0x444444,
          click_func: () => handleKeyInput(" "),
        });

        createWidget(widget.BUTTON, {
          x: delX,
          y: controlRowY,
          w: delW,
          h: controlH,
          radius: 7,
          text: "DEL",
          text_size: ctrlFontSize,
          normal_color: 0xaa2222,
          press_color: 0xcc3333,
          click_func: () => {
            inputText = inputText.slice(0, -1);
            searchScrollOffset = 0;
            currentSuggestionsData = [];
            renderContent();
            refreshInput();
          },
        });

        renderKeyboard();
        renderContent();
      },
    })
);
