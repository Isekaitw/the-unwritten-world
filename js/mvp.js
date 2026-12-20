import { drawSceneStatic } from "./scene-render.js";
import { loadScenePackage } from "./scene-data.js";

const $ = (selector) => document.querySelector(selector);
const titleScreen = $("#title-screen");
const gameScreen = $("#game-screen");
const startButton = $("#start-button");
const titleLoadStatus = $("#title-load-status");
const backButton = $("#back-to-title");
const questToggle = $("#quest-toggle");
const inventoryToggle = $("#inventory-toggle");
const questPanel = $("#quest-panel");
const inventoryPanel = $("#inventory-panel");
const inventoryGrid = $("#inventory-grid");
const inventoryWalletBalance = $("#inventory-wallet-balance");
const marketPanel = $("#market-panel");
const marketGrid = $("#market-grid");
const marketBalanceValue = $("#market-balance");
const playerStats = { health: 100, hunger: 100, water: 100, energy: 100, fatigue: 100, oxygen: 100 };
let inventoryCapacity = 20;
let inventoryQuantities = {};
let walletBalance = 100;
let dialogueAction = null;
const formatCurrency = (amount) => String.fromCharCode(36) + amount;
const MAX_INVENTORY_CAPACITY = 40;
const inventoryCatalog = [
  { id: "tide_imprint", category: "important", icon: "◈", name: "潮痕拓印", subtitle: "測量痕跡", description: "石面上的刻痕拓印。排列並非自然侵蝕形成，像是某種測量裝置留下的記號。", source: "調查潮痕標記" },
  { id: "echo_fragment", category: "important", icon: "✧", name: "微弱回聲", subtitle: "隱藏發現", description: "從遺跡角落捕捉到的一段微弱回響。內容尚不完整，暫時無法判讀。", source: "發現隱藏回聲" },
  { id: "device_record", category: "important", icon: "◎", name: "機關記錄", subtitle: "裝置資料", description: "測量裝置啟動時留下的狀態記錄。通路已解除封鎖，這份記錄可供之後查閱。", source: "啟動測量機關" },
  { id: "market_ration", category: "food", icon: "▣", name: "旅行乾糧", subtitle: "市集商品", description: "方便攜帶的乾糧。此商品目前用於測試購買、貨幣扣款與背包堆疊。", source: "向測試商人購買" },
  { id: "market_water", category: "food", icon: "◉", name: "清水", subtitle: "市集商品", description: "裝在小水瓶中的清水。此商品目前用於測試市集交易流程。", source: "向測試商人購買" },
  { id: "market_relic", category: "material", icon: "◆", name: "遺跡礦石", subtitle: "市集商品", description: "帶有微弱光澤的礦石。此商品目前用於測試材料類商品的購買與堆疊。", source: "向測試商人購買" }
];
const marketCatalog = [
  { itemId: "market_ration", price: 15 },
  { itemId: "market_water", price: 10 },
  { itemId: "market_relic", price: 25 }
];
let inventoryFilter = "equipment";
let selectedInventoryItem = null;
const SAVE_KEY = "unwritten-world-exploration-save-v2";
const CHECKPOINT_KEY = "unwritten-world-exploration-checkpoint-v1";
const SAVE_INTERVAL_MS = 1000;
const viewport = $("#scene");
const joystick = $("#mobile-joystick");
const joystickBase = joystick.querySelector(".mobile-joystick-base");
const joystickThumb = $("#mobile-joystick-thumb");
let joystickPointerId = null;
const world = $("#world");
const playerEl = $("#player");
const visionCanvas = $("#vision-canvas");
const visionContext = visionCanvas.getContext("2d");
const statusMessage = $("#status-message");
const statusChip = $("#status-chip");
const checkpointEl = $("#checkpoint");
const deathPanel = $("#death-panel");
const respawnButton = $("#respawn-button");
const deathTitleButton = $("#death-title-button");
const dialoguePanel = $("#dialogue-panel");
const dialogueTitle = $("#dialogue-title");
const dialogueText = $("#dialogue-text");
const coordinates = $("#coordinates");
const oxygenIndicator = $("#oxygen-indicator");
const oxygenBar = $("#oxygen-bar");
const healthHudValue = $("#health-hud-value");
const healthHudBar = $("#health-hud-bar");
const sceneCanvas = $("#scene-canvas");
const sceneContext = sceneCanvas.getContext("2d");
let lastSceneKey = "";

// 離屏 canvas 只建立一次，每幀重複使用（避免每幀配置兩張全解析度 canvas）
const maskCanvas = document.createElement("canvas");
const maskCtx = maskCanvas.getContext("2d");
const featherCanvas = document.createElement("canvas");
const featherCtx = featherCanvas.getContext("2d");
let lastVisionCacheKey = "";
let sceneResizeObserver = null;
const sceneEffects = new Set();

const WORLD = { width: 1600, height: 1000 };
const PLAYER = { width: 30, height: 42, speed: 180, hitWidth: 22, hitHeight: 12 };
// Temporary vision settings: brightness/fog are independent knobs for future systems.
const VISION = { baseRadius: 720, brightness: 1, fog: 0, darkness: 0.94, edgeSoftness: 0.38, shadowBlur: 12, shadowOpacity: 0.82 };
const state = {
  started: false,
  x: 180, y: 180,
  keys: new Set(),
  pointers: new Map(),
  joystick: { x: 0, y: 0 },
  gateOpen: false,
  secretFound: false,
  markerInspected: false,
  gateCrossed: false,
  dialogueOpen: false,
  target: null,
  lastTime: 0,
  lastSaveTime: 0,
  checkpointActive: false,
  frame: 0,
  questOpen: false,
  inventoryOpen: false,
  marketOpen: false,
  diving: false,
  dead: false,
  damageZoneContact: false,
  inventory: []
};

const damageZones = [
  // Deliberate test-only hazard: each fresh contact removes 25 health.
  { id: "test-damage-zone", x: 420, y: 500, w: 120, h: 100, damage: 25, label: "危險區", note: "接觸扣除 25 生命" }
];
// Versioned JSON scene data is converted into runtime geometry by scene-data.js.
let terrainRegions = [];
let waterAreas = [];
let obstacles = [];
// Static broad-phase index for wall collision. Exact polygon tests remain the
// final authority, and gate state is still checked on every query.
const COLLISION_GRID_CELL_SIZE = 128;
let collisionGrid = new Map();
function rebuildCollisionGrid() {
  collisionGrid = new Map();
  for (let obstacleIndex = 0; obstacleIndex < obstacles.length; obstacleIndex++) {
    const obstacle = obstacles[obstacleIndex];
    const minCellX = Math.floor(obstacle.x / COLLISION_GRID_CELL_SIZE);
    const maxCellX = Math.floor((obstacle.x + obstacle.w) / COLLISION_GRID_CELL_SIZE);
    const minCellY = Math.floor(obstacle.y / COLLISION_GRID_CELL_SIZE);
    const maxCellY = Math.floor((obstacle.y + obstacle.h) / COLLISION_GRID_CELL_SIZE);
    for (let cellY = minCellY; cellY <= maxCellY; cellY++) {
      for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
        const key = String(cellX) + "," + String(cellY);
        const bucket = collisionGrid.get(key) || [];
        bucket.push(obstacleIndex);
        collisionGrid.set(key, bucket);
      }
    }
  }
}
function collisionCandidates(rect) {
  const indexes = new Set();
  const minCellX = Math.floor(rect.x / COLLISION_GRID_CELL_SIZE);
  const maxCellX = Math.floor((rect.x + rect.w) / COLLISION_GRID_CELL_SIZE);
  const minCellY = Math.floor(rect.y / COLLISION_GRID_CELL_SIZE);
  const maxCellY = Math.floor((rect.y + rect.h) / COLLISION_GRID_CELL_SIZE);
  for (let cellY = minCellY; cellY <= maxCellY; cellY++) {
    for (let cellX = minCellX; cellX <= maxCellX; cellX++) {
      const bucket = collisionGrid.get(String(cellX) + "," + String(cellY));
      if (bucket) for (const index of bucket) indexes.add(index);
    }
  }
  return [...indexes].sort((a, b) => a - b).map((index) => obstacles[index]);
}
const objects = [
  { id: "test_interactable_tide_marker", el: $("#marker"), x: 250, y: 460, radius: 80, title: "潮痕標記" },
  { id: "test_secret_tide_echo", el: $("#secret"), x: 1320, y: 460, radius: 80, title: "微弱回聲" },
  { id: "test_puzzle_measurement_device", el: $("#switch"), x: 830, y: 760, radius: 80, title: "測量機關" },
  { id: "test_checkpoint", el: checkpointEl, x: 180, y: 300, radius: 80, title: "存檔點" },
  { id: "test_merchant_market", el: $("#merchant"), x: 430, y: 760, radius: 80, title: "商人" }
];
const keyMap = {
  ArrowUp: "up", w: "up", W: "up",
  ArrowDown: "down", s: "down", S: "down",
  ArrowLeft: "left", a: "left", A: "left",
  ArrowRight: "right", d: "right", D: "right"
};

function setStatus(message) {
  statusMessage.textContent = message;
}

function addInventoryItem(id, quantity = 1, persist = true) {
  const item = inventoryCatalog.find((entry) => entry.id === id);
  if (!item) return false;
  const amount = Math.max(1, Math.floor(Number(quantity) || 1));
  const alreadyOwned = state.inventory.includes(id);
  if (!alreadyOwned && state.inventory.length >= inventoryCapacity) {
    setStatus("背包已滿。需要先擴充背包空間，才能收納更多物品。");
    return false;
  }
  if (!alreadyOwned) state.inventory.push(id);
  inventoryQuantities[id] = (inventoryQuantities[id] || 0) + amount;
  renderInventory();
  if (persist) saveProgress();
  setStatus(`已放入背包：${item.name} ×${inventoryQuantities[id]}。`);
  return true;
}

// Story events can call this when a capacity upgrade is earned.
function expandInventoryCapacity(additionalSlots = 4) {
  const amount = Math.max(1, Math.floor(Number(additionalSlots) || 0));
  const nextCapacity = Math.min(MAX_INVENTORY_CAPACITY, inventoryCapacity + amount);
  if (nextCapacity === inventoryCapacity) return false;
  inventoryCapacity = nextCapacity;
  renderInventory();
  saveProgress();
  return true;
}

function renderPlayerStats() {
  for (const [key, value] of Object.entries(playerStats)) {
    const label = document.querySelector(`#stat-${key}-value`);
    const bar = document.querySelector(`#stat-${key}-bar`);
    if (label) label.textContent = `${value} / 100`;
    if (bar) bar.style.width = `${value}%`;
  }
  if (healthHudValue) healthHudValue.textContent = `${Math.round(playerStats.health)} / 100`;
  if (healthHudBar) healthHudBar.style.width = `${playerStats.health}%`;
  updateOxygenIndicator();
}

function updateOxygenIndicator() {
  const oxygen = playerStats.oxygen;
  const oxygenLabel = document.querySelector("#stat-oxygen-value");
  const oxygenStatBar = document.querySelector("#stat-oxygen-bar");
  if (oxygenLabel) oxygenLabel.textContent = `${oxygen.toFixed(1)} / 100`;
  if (oxygenStatBar) oxygenStatBar.style.width = `${oxygen}%`;
  // Keep the character-side oxygen gauge visible underwater and until
  // the tank has fully recovered on land. Use a compositor transform so
  // fractional per-frame changes are not quantized to whole layout pixels.
  if (oxygenIndicator) oxygenIndicator.hidden = !state.diving && oxygen >= 100;
  if (oxygenBar) {
    oxygenBar.style.height = "100%";
    oxygenBar.style.transformOrigin = "bottom";
    oxygenBar.style.transform = "scaleY(" + (Math.max(0, Math.min(100, oxygen)) / 100) + ")";
  }
}

// Story and exploration events can toggle the diving display. Oxygen drains
// at a steady rate while diving: a full tank lasts exactly 60 seconds.
function setDivingState(isDiving) {
  state.diving = Boolean(isDiving);
  updateOxygenIndicator();
  return state.diving;
}

// Future food, water and sleep interactions can update a parameter through
// this single entry point; no automatic drain or recovery is active yet.
function setPlayerStat(stat, value) {
  if (!Object.prototype.hasOwnProperty.call(playerStats, stat)) return false;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return false;
  playerStats[stat] = Math.max(0, Math.min(100, Math.round(numericValue)));
  renderPlayerStats();
  if (stat === "health" && playerStats.health === 0 && state.started) handlePlayerDeath();
  else saveProgress();
  return true;
}

function renderInventory() {
  const owned = inventoryCatalog.filter((item) => state.inventory.includes(item.id));
  const visible = owned.filter((item) => item.category === inventoryFilter);
  inventoryGrid.replaceChildren();

  for (let index = 0; index < inventoryCapacity; index++) {
    const item = visible[index] || null;
    const slot = document.createElement(item ? "button" : "div");
    if (item) {
      slot.type = "button";
      slot.className = "inventory-slot";
      slot.setAttribute("aria-label", `${item.name}。懸停查看物品介紹`);
      slot.dataset.tooltip = `${item.name}｜${item.description} 取得方式：${item.source}`;
      slot.title = `${item.name}\n${item.description}\n取得方式：${item.source}`;
      const icon = document.createElement("span");
      icon.className = "inventory-slot-icon";
      icon.textContent = item.icon;
      const name = document.createElement("span");
      name.className = "inventory-slot-name";
      name.textContent = item.name;
      const quantity = document.createElement("span");
      quantity.className = "inventory-slot-quantity";
      quantity.textContent = `×${inventoryQuantities[item.id] || 1}`;
      slot.append(icon, name, quantity);
    } else {
      slot.className = "inventory-slot is-empty";
      slot.setAttribute("aria-hidden", "true");

    }
    inventoryGrid.append(slot);
  }
}
// Public hooks for future story rewards and survival-system events.
window.expandInventoryCapacity = expandInventoryCapacity;
window.setPlayerStat = setPlayerStat;
window.setDivingState = setDivingState;

function updateQuestUI() {
  const objectives = [
    { id: "quest-marker", done: state.markerInspected },
    { id: "quest-gate", done: state.gateOpen },
    { id: "quest-cross", done: state.gateCrossed }
  ];
  objectives.forEach(({ id, done }) => {
    const item = $(`#${id}`);
    item.classList.toggle("is-complete", done);
    item.classList.toggle("is-active", !done && (
      (id === "quest-marker") ||
      (id === "quest-gate" && state.markerInspected) ||
      (id === "quest-cross" && state.gateOpen)
    ));
  });
  const completed = objectives.filter((objective) => objective.done).length;
  $("#quest-progress").textContent = `${completed} / ${objectives.length} 完成`;
  $("#quest-message").textContent = state.gateCrossed
    ? "探索流程完成！你已穿越通路；返回標題可重新開始本局測試。"
    : state.gateOpen
      ? "通路已開啟，沿著機關旁的通路向上穿越。"
      : state.markerInspected
        ? "線索已記錄。接著找到測量機關，啟動它以打開通路。"
        : "先找到潮痕標記，調查留下的線索。";
  $("#quest-secret").classList.toggle("is-complete", state.secretFound);
  $("#quest-secret-status").textContent = state.secretFound ? "已發現" : "未發現";
}
function updateWalletUI() {
  const balanceText = formatCurrency(walletBalance);
  if (inventoryWalletBalance) inventoryWalletBalance.textContent = balanceText;
  if (marketBalanceValue) marketBalanceValue.textContent = balanceText;
}
function renderMarket() {
  if (!marketGrid) return; updateWalletUI(); marketGrid.replaceChildren();
  marketCatalog.forEach((product) => {
    const item = inventoryCatalog.find((entry) => entry.id === product.itemId); if (!item) return;
    const card = document.createElement('article'); card.className = 'market-item-card';
    const icon = document.createElement('span'); icon.className = 'market-item-icon'; icon.textContent = item.icon;
    const name = document.createElement('h4'); name.textContent = item.name;
    const description = document.createElement('p'); description.textContent = item.description;
    const price = document.createElement('strong'); price.className = 'market-item-price'; price.textContent = formatCurrency(product.price);
    const owned = document.createElement('small'); owned.textContent = '持有：' + (inventoryQuantities[item.id] || 0);
    const buy = document.createElement('button'); buy.type = 'button'; buy.className = 'primary-button market-buy-button'; buy.textContent = '購買';
    buy.disabled = walletBalance < product.price || (!state.inventory.includes(item.id) && state.inventory.length >= inventoryCapacity);
    buy.addEventListener('click', () => purchaseMarketItem(item.id));
    card.append(icon, name, description, price, owned, buy); marketGrid.append(card);
  });
}
function openMarketPanel() {
  if (!state.started || state.dead) return; stopInput();
  overlayPanels.forEach((entry) => { state[entry.stateKey] = false; entry.panel.hidden = true; entry.panel.removeAttribute('aria-modal'); entry.panel.removeAttribute('role'); entry.toggle.setAttribute('aria-expanded', 'false'); });
  state.marketOpen = true; marketPanel.hidden = false;
  marketPanel.setAttribute('role', 'dialog'); marketPanel.setAttribute('aria-modal', 'true');
  renderMarket(); saveProgress();
}
function closeMarketPanel() {
  if (!state.marketOpen) return; state.marketOpen = false; marketPanel.hidden = true;
  marketPanel.removeAttribute('role'); marketPanel.removeAttribute('aria-modal');
  if (state.started) setStatus('已離開市集。'); saveProgress();
}
function purchaseMarketItem(itemId) {
  const product = marketCatalog.find((entry) => entry.itemId === itemId); const item = inventoryCatalog.find((entry) => entry.id === itemId);
  if (!product || !item || !state.marketOpen) return;
  if (walletBalance < product.price) { setStatus('錢幣不足，無法購買這項商品。'); return; }
  if (!addInventoryItem(itemId, 1, false)) { renderMarket(); return; }
  walletBalance -= product.price;
updateWalletUI(); renderMarket(); saveProgress();
  setStatus('已購買' + item.name + '，支付 ' + formatCurrency(product.price) + '。');
}
function openDialogue(title, message) {
  stopInput();
  state.dialogueOpen = true; dialogueAction = null;
  dialogueTitle.textContent = title; dialogueText.textContent = message;
  dialoguePanel.hidden = false; dialoguePanel.focus();
}
function openMerchantDialogue() {
  openDialogue("商人", "你好，請問今天要買什麼呢？");
  dialogueAction = () => openMarketPanel();
}
function closeDialogue() {
  state.dialogueOpen = false; dialogueAction = null;
  dialoguePanel.hidden = true;
  if (state.started) setStatus(state.target ? `靠近「${state.target.title}」了，按 F 互動。` : "使用方向控制探索；靠近標記、回聲或機關即可互動。");
}
function showTitle() {
  saveProgress();
  stopInput();
  state.started = false;
  state.lastTime = 0;
  if (state.frame) cancelAnimationFrame(state.frame);
  state.frame = 0;
  disposeSceneEffects();
  titleScreen.hidden = false;
  gameScreen.hidden = true;
  gameScreen.classList.remove("immersive-fallback");
  if (document.fullscreenElement === gameScreen && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  dialoguePanel.hidden = true;
  marketPanel.hidden = true;
  deathPanel.hidden = true;
  state.dialogueOpen = false;
  state.marketOpen = false;
  startButton.disabled = Boolean(sceneDataLoadError);
  startButton.focus();
}
function startExploration() {
  stopInput();
  const saved = loadProgress();
  if (!saved) {
    for (const key of Object.keys(playerStats)) playerStats[key] = 100;
    inventoryQuantities = {};
    inventoryCapacity = 20;
    walletBalance = 100;
    selectedInventoryItem = null;
    state.inventory = [];
    state.questOpen = false;
    state.inventoryOpen = false;
    state.checkpointActive = false;
    state.damageZoneContact = false;
    try { localStorage.removeItem(CHECKPOINT_KEY); } catch (error) {
      console.warn("Unable to clear an old checkpoint for a new game:", error);
    }
  }
  state.x = saved ? saved.x : 180; state.y = saved ? saved.y : 180;
  state.diving = false;
  state.dead = Boolean(saved?.dead);
  state.checkpointActive = Boolean(saved?.checkpointActive);
  state.gateOpen = saved ? Boolean(saved.gateOpen) : false;
  state.secretFound = saved ? Boolean(saved.secretFound) : false;
  state.markerInspected = saved ? Boolean(saved.markerInspected) : false;
  state.gateCrossed = saved ? Boolean(saved.gateCrossed) : false;
  state.inventory = saved && Array.isArray(saved.inventory) ? saved.inventory.filter((id, index, list) => inventoryCatalog.some((item) => item.id === id) && list.indexOf(id) === index) : [];
  inventoryCapacity = Math.min(MAX_INVENTORY_CAPACITY, Math.max(20, Number.isInteger(saved?.inventoryCapacity) ? saved.inventoryCapacity : 20, state.inventory.length));
  selectedInventoryItem = state.inventory[0] || null;
  renderInventory();
  renderPlayerStats();
  state.target = null;
  state.started = true;
  state.lastTime = 0;
  lastSceneKey = "";
  $("#secret").classList.toggle("is-found", state.secretFound);
  $("#switch").classList.toggle("is-active", state.gateOpen);
  statusChip.lastChild.textContent = state.gateOpen ? " 機關已啟動 · 通路開啟" : " 機關未啟動";
  checkpointEl.classList.toggle("is-active", state.checkpointActive);
  titleScreen.hidden = true;
  gameScreen.hidden = false;
  dialoguePanel.hidden = true;
  state.dialogueOpen = false;
  questPanel.hidden = !state.questOpen;
  inventoryPanel.hidden = !state.inventoryOpen;
  marketPanel.hidden = true;
  state.marketOpen = false;
  questToggle.setAttribute("aria-expanded", String(state.questOpen));
  inventoryToggle.setAttribute("aria-expanded", String(state.inventoryOpen));
  updateWalletUI();
  setStatus(saved ? "已載入本機進度。WASD／方向鍵移動，靠近物件後按 F 互動。" : "使用 WASD／方向鍵移動，靠近物件後按 F 互動。");
  // Wait until the game viewport has participated in layout before the first
  // camera/vision calculation. A second frame lets CSS geometry settle fully.
  lastVisionCacheKey = "";
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!state.started) return;
    updateScene();
    state.lastTime = 0;
    deathPanel.hidden = !state.dead;
    if (state.dead) setStatus("角色已死亡，請從最近啟動的存檔點復活。");
    else state.frame = requestAnimationFrame(tick);
  }));
  startButton.textContent = saved ? "繼續探索 ↗" : "開始探索 ↗";
}
function resetJoystick() {
  state.joystick.x = 0; state.joystick.y = 0; joystickPointerId = null;
  joystickThumb.style.transform = "translate(-50%, -50%)"; joystick.classList.remove("is-active");
}
function stopInput() {
  const hadActiveInput = state.keys.size > 0 || state.pointers.size > 0 ||
    state.joystick.x !== 0 || state.joystick.y !== 0;
  if (hadActiveInput) perfRecordInputEvent("input-reset", { reason: "stopInput", accepted: true });
  state.keys.clear(); state.pointers.clear(); resetJoystick();
  document.querySelectorAll(".direction.is-pressed").forEach((button) => button.classList.remove("is-pressed"));
}
function getInput() {
  let x = 0, y = 0;
  const active = new Set([...state.keys, ...state.pointers.values()]);
  if (active.has("left")) x -= 1; if (active.has("right")) x += 1;
  if (active.has("up")) y -= 1; if (active.has("down")) y += 1;
  x += state.joystick.x; y += state.joystick.y;
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  return { x, y };
}
function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
const obstacleGeometryCache = new WeakMap();
function obstacleCollisionPolygons(obstacle) {
  const cached = obstacleGeometryCache.get(obstacle);
  if (cached) return cached;
  const polygons = Array.isArray(obstacle.collisionPolygons)
    ? obstacle.collisionPolygons
    : obstacle.path
      ? pathGeometryToCollisionPolygons(obstacle.path)
      : [{ points: obstacle.verts || (Array.isArray(obstacle.points)
        ? obstacle.points.map(([x,y])=>({x:obstacle.x+x,y:obstacle.y+y}))
        : [{x:obstacle.x,y:obstacle.y},{x:obstacle.x+obstacle.w,y:obstacle.y},
           {x:obstacle.x+obstacle.w,y:obstacle.y+obstacle.h},{x:obstacle.x,y:obstacle.y+obstacle.h}]),
        closed: true }];
  obstacleGeometryCache.set(obstacle, polygons);
  return polygons;
}
function obstacleRings(obstacle) {
  return obstacleCollisionPolygons(obstacle).map((ring) => ring.points);
}
// Vision geometry is immutable for the lifetime of a loaded scene. Keep its
// ring and flattened vertex arrays across player movement; gate visibility is
// filtered separately, so toggling a gate never invalidates wall geometry.
const visionGeometryCache = new WeakMap();
function getVisionGeometry(obstacle) {
  const cached = visionGeometryCache.get(obstacle);
  if (cached) {
    if (PERF_ENABLED) perfCounters.visionGeometryCacheHits += 1;
    return cached;
  }
  const rings = obstacleRings(obstacle);
  const geometry = { rings, vertices: rings.flat(), bounds: obstacle };
  visionGeometryCache.set(obstacle, geometry);
  if (PERF_ENABLED) perfCounters.visionGeometryBuilds += 1;
  return geometry;
}
function pointInPolygon(p,poly) {
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;}
  return inside;
}
function segmentsIntersect(a,b,c,d) {
  const orient=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
  const on=(p,q,r)=>q.x>=Math.min(p.x,r.x)-1e-8&&q.x<=Math.max(p.x,r.x)+1e-8&&q.y>=Math.min(p.y,r.y)-1e-8&&q.y<=Math.max(p.y,r.y)+1e-8;
  const o1=orient(a,b,c),o2=orient(a,b,d),o3=orient(c,d,a),o4=orient(c,d,b);
  if(((o1>0&&o2<0)||(o1<0&&o2>0))&&((o3>0&&o4<0)||(o3<0&&o4>0)))return true;
  return (Math.abs(o1)<1e-8&&on(a,c,b))||(Math.abs(o2)<1e-8&&on(a,d,b))||(Math.abs(o3)<1e-8&&on(c,a,d))||(Math.abs(o4)<1e-8&&on(c,b,d));
}
function polygonIntersectsRect(poly,r) {
  const corners=[{x:r.x,y:r.y},{x:r.x+r.w,y:r.y},{x:r.x+r.w,y:r.y+r.h},{x:r.x,y:r.y+r.h}];
  if(poly.some(p=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h))return true;
  if(corners.some(p=>pointInPolygon(p,poly)))return true;
  for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];for(let j=0;j<4;j++)if(segmentsIntersect(a,b,corners[j],corners[(j+1)%4]))return true;}
  return false;
}
function pointInPolygonSet(point, rings) {
  let inside = false;
  for (const ring of rings) {
    if (pointInPolygon(point, ring.points)) inside = !inside;
  }
  return inside;
}
function polygonSetIntersectsRect(rings, rect) {
  const corners = [{x:rect.x,y:rect.y},{x:rect.x+rect.w,y:rect.y},
    {x:rect.x+rect.w,y:rect.y+rect.h},{x:rect.x,y:rect.y+rect.h}];
  if (corners.some((corner) => pointInPolygonSet(corner, rings))) return true;
  for (const ring of rings) {
    const poly = ring.points;
    if (poly.some(p=>p.x>=rect.x&&p.x<=rect.x+rect.w&&p.y>=rect.y&&p.y<=rect.y+rect.h)) return true;
    for (let i=0;i<poly.length;i++) {
      const a=poly[i], b=poly[(i+1)%poly.length];
      for (let j=0;j<4;j++) if (segmentsIntersect(a,b,corners[j],corners[(j+1)%4])) return true;
    }
  }
  return false;
}

// Parametric PathGeometry collision helpers. These evaluate the source curves
// directly; flattened polygons remain available for rendering and vision only.
function pathCurveSegments(path) {
  const segments=[]; let current=null, start=null;
  const point=(x,y)=>({x,y});
  const add=(type, p0, p1, p2=null, p3=null, extra={})=>segments.push({type,p0,p1,p2,p3,...extra});
  for(const c of path.commands){
    if(c.type==="moveTo"){current=point(c.x,c.y);start=current;continue;}
    if(!current)continue;
    if(c.type==="lineTo"){const end=point(c.x,c.y);add("line",current,end);current=end;}
    else if(c.type==="quadraticCurveTo"){const end=point(c.x,c.y);add("quad",current,point(c.cpx,c.cpy),end);current=end;}
    else if(c.type==="bezierCurveTo"){const end=point(c.x,c.y);add("cubic",current,point(c.cp1x,c.cp1y),point(c.cp2x,c.cp2y),end);current=end;}
    else if(c.type==="arc"||c.type==="ellipse"){
      const rx=c.type==="arc"?c.radius:c.radiusX, ry=c.type==="arc"?c.radius:c.radiusY;
      let sweep=c.endAngle-c.startAngle; const tau=Math.PI*2;
      if(!c.counterclockwise){if(sweep>=tau)sweep=tau;else while(sweep<0)sweep+=tau;}
      else {if(sweep<=-tau)sweep=-tau;else while(sweep>0)sweep-=tau;}
      const rot=c.type==="arc"?0:c.rotation;
      const at=a=>({x:c.x+rx*Math.cos(a)*Math.cos(rot)-ry*Math.sin(a)*Math.sin(rot),
        y:c.y+rx*Math.cos(a)*Math.sin(rot)+ry*Math.sin(a)*Math.cos(rot)});
      const first=at(c.startAngle);
      if(Math.hypot(current.x-first.x,current.y-first.y)>1e-7)add("line",current,first);
      add("ellipse",point(c.x,c.y),null,null,null,{rx,ry,rotation:rot,startAngle:c.startAngle,sweep});
      current=at(c.startAngle+sweep);
    } else if(c.type==="closePath"&&start){add("line",current,start);current=start;}
  }
  return segments;
}
function curvePoint(seg,t){
  const u=1-t;
  if(seg.type==="line")return {x:seg.p0.x+ (seg.p1.x-seg.p0.x)*t,y:seg.p0.y+(seg.p1.y-seg.p0.y)*t};
  if(seg.type==="quad")return {x:u*u*seg.p0.x+2*u*t*seg.p1.x+t*t*seg.p2.x,y:u*u*seg.p0.y+2*u*t*seg.p1.y+t*t*seg.p2.y};
  if(seg.type==="cubic")return {x:u*u*u*seg.p0.x+3*u*u*t*seg.p1.x+3*u*t*t*seg.p2.x+t*t*t*seg.p3.x,y:u*u*u*seg.p0.y+3*u*u*t*seg.p1.y+3*u*t*t*seg.p2.y+t*t*t*seg.p3.y};
  const a=seg.startAngle+seg.sweep*t, cr=Math.cos(seg.rotation),sr=Math.sin(seg.rotation);
  return {x:seg.p0.x+seg.rx*Math.cos(a)*cr-seg.ry*Math.sin(a)*sr,y:seg.p0.y+seg.rx*Math.cos(a)*sr+seg.ry*Math.sin(a)*cr};
}
function curveTangent(seg,t){
  const u=1-t;
  if(seg.type==="line")return {x:seg.p1.x-seg.p0.x,y:seg.p1.y-seg.p0.y};
  if(seg.type==="quad")return {x:2*u*(seg.p1.x-seg.p0.x)+2*t*(seg.p2.x-seg.p1.x),y:2*u*(seg.p1.y-seg.p0.y)+2*t*(seg.p2.y-seg.p1.y)};
  if(seg.type==="cubic")return {x:3*u*u*(seg.p1.x-seg.p0.x)+6*u*t*(seg.p2.x-seg.p1.x)+3*t*t*(seg.p3.x-seg.p2.x),y:3*u*u*(seg.p1.y-seg.p0.y)+6*u*t*(seg.p2.y-seg.p1.y)+3*t*t*(seg.p3.y-seg.p2.y)};
  const a=seg.startAngle+seg.sweep*t, cr=Math.cos(seg.rotation),sr=Math.sin(seg.rotation),k=seg.sweep;
  return {x:k*(-seg.rx*Math.sin(a)*cr-seg.ry*Math.cos(a)*sr),y:k*(-seg.rx*Math.sin(a)*sr+seg.ry*Math.cos(a)*cr)};
}
function polynomialValue(coefficients,t){
  let value=0;
  for(let i=coefficients.length-1;i>=0;i--)value=value*t+coefficients[i];
  return value;
}
function polynomialDerivative(coefficients){
  return coefficients.slice(1).map((value,index)=>value*(index+1));
}
function polynomialAdd(a,b){
  const result=Array(Math.max(a.length,b.length)).fill(0);
  for(let i=0;i<a.length;i++)result[i]+=a[i];
  for(let i=0;i<b.length;i++)result[i]+=b[i];
  return result;
}
function polynomialMultiply(a,b){
  const result=Array(a.length+b.length-1).fill(0);
  for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)result[i+j]+=a[i]*b[j];
  return result;
}
function curveAxisPolynomial(seg,axis){
  const p=axis==="x"?"x":"y",a=seg.p0[p];
  if(seg.type==="line")return [a,seg.p1[p]-a];
  if(seg.type==="quad")return [a,2*(seg.p1[p]-a),a-2*seg.p1[p]+seg.p2[p]];
  if(seg.type==="cubic")return [a,3*(seg.p1[p]-a),3*(a-2*seg.p1[p]+seg.p2[p]),-a+3*seg.p1[p]-3*seg.p2[p]+seg.p3[p]];
  return null;
}
// Isolate every real polynomial root in [0,1], including even-multiplicity
// roots at derivative critical points. PathGeometry Bezier coordinates are <= cubic.
function polynomialRootsUnit(coefficients){
  let c=coefficients.slice();
  while(c.length>1&&Math.abs(c[c.length-1])<1e-13)c.pop();
  const degree=c.length-1;
  if(degree<=0)return [];
  if(degree===1){
    const t=-c[0]/c[1];
    return t>=-1e-10&&t<=1+1e-10?[Math.max(0,Math.min(1,t))]:[];
  }
  const critical=polynomialRootsUnit(polynomialDerivative(c)).filter(t=>t>1e-10&&t<1-1e-10);
  const cuts=[0,...critical,1],scale=Math.max(1,...c.map(Math.abs)),tol=1e-10*scale,roots=[];
  for(const t of cuts)if(Math.abs(polynomialValue(c,t))<=tol)roots.push(t);
  for(let i=0;i<cuts.length-1;i++){
    let lo=cuts[i],hi=cuts[i+1],flo=polynomialValue(c,lo),fhi=polynomialValue(c,hi);
    if(flo===0||fhi===0||flo*fhi>0)continue;
    for(let n=0;n<64;n++){
      const mid=(lo+hi)/2,fmid=polynomialValue(c,mid);
      if(Math.abs(fmid)<=tol*0.01){lo=hi=mid;break;}
      if((flo<0&&fmid>0)||(flo>0&&fmid<0)){hi=mid;fhi=fmid;}
      else{lo=mid;flo=fmid;}
    }
    roots.push((lo+hi)/2);
  }
  return roots.sort((a,b)=>a-b).filter((t,i,list)=>i===0||Math.abs(t-list[i-1])>1e-7);
}
function ellipseAxisTerms(seg,axis){
  const cr=Math.cos(seg.rotation),sr=Math.sin(seg.rotation);
  return axis==="x"
    ? {center:seg.p0.x,A:seg.rx*cr,B:-seg.ry*sr}
    : {center:seg.p0.y,A:seg.rx*sr,B:seg.ry*cr};
}
function ellipseAnglesToTs(seg,angles){
  const tau=Math.PI*2,low=Math.min(seg.startAngle,seg.startAngle+seg.sweep),high=Math.max(seg.startAngle,seg.startAngle+seg.sweep),roots=[];
  if(Math.abs(seg.sweep)<1e-14)return [0];
  for(const base of angles){
    const first=Math.floor((low-base)/tau)-1,last=Math.ceil((high-base)/tau)+1;
    for(let k=first;k<=last;k++){
      const angle=base+k*tau,t=(angle-seg.startAngle)/seg.sweep;
      if(t>=-1e-9&&t<=1+1e-9)roots.push(Math.max(0,Math.min(1,t)));
    }
  }
  return roots.sort((a,b)=>a-b).filter((t,i,list)=>i===0||Math.abs(t-list[i-1])>1e-7);
}
function curveRoots(seg,axis,value){
  const polynomial=curveAxisPolynomial(seg,axis);
  if(polynomial)return polynomialRootsUnit([polynomial[0]-value,...polynomial.slice(1)]);
  const terms=ellipseAxisTerms(seg,axis),target=value-terms.center,radius=Math.hypot(terms.A,terms.B);
  if(radius<1e-14)return Math.abs(target)<1e-9?[0,1]:[];
  const ratio=target/radius;
  if(ratio>1+1e-10||ratio< -1-1e-10)return [];
  const phase=Math.atan2(terms.B,terms.A),offset=Math.acos(Math.max(-1,Math.min(1,ratio)));
  return ellipseAnglesToTs(seg,[phase+offset,phase-offset]);
}
function curveCriticalTs(seg,axis){
  const polynomial=curveAxisPolynomial(seg,axis);
  if(polynomial)return polynomialRootsUnit(polynomialDerivative(polynomial));
  const terms=ellipseAxisTerms(seg,axis);
  if(Math.hypot(terms.A,terms.B)<1e-14)return [];
  const base=Math.atan2(terms.B,terms.A);
  return ellipseAnglesToTs(seg,[base,base+Math.PI]).filter(t=>t>1e-9&&t<1-1e-9);
}
function pointInCurvePath(point,segments){
  // Split each segment at its Y extrema. Half-open monotone intervals count
  // crossings once and discard tangencies instead of relying on sampled signs.
  const rayY=point.y+1e-8;
  let inside=false;
  for(const seg of segments){
    const cuts=[0,...curveCriticalTs(seg,"y"),1].sort((a,b)=>a-b);
    for(let i=0;i<cuts.length-1;i++){
      const ta=cuts[i],tb=cuts[i+1],ya=curvePoint(seg,ta).y,yb=curvePoint(seg,tb).y;
      if(!((ya<=rayY&&rayY<yb)||(yb<=rayY&&rayY<ya)))continue;
      const roots=curveRoots(seg,"y",rayY);
      const t=roots.find(value=>value>=ta-1e-8&&value<=tb+1e-8);
      if(t===undefined)continue;
      if(curvePoint(seg,t).x>point.x)inside=!inside;
    }
  }
  return inside;
}
function curvePathIntersectsRect(segments,r){
  const left=r.x,right=r.x+r.w,top=r.y,bottom=r.y+r.h;
  const corners=[{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}];
  if(corners.some(p=>pointInCurvePath(p,segments)))return true;
  for(const seg of segments){
    const candidates=[0,1,...curveCriticalTs(seg,"x"),...curveCriticalTs(seg,"y")];
    if(candidates.some(t=>{const p=curvePoint(seg,t);return p.x>=left-1e-8&&p.x<=right+1e-8&&p.y>=top-1e-8&&p.y<=bottom+1e-8;}))return true;
    for(const y of [top,bottom])for(const t of curveRoots(seg,"y",y)){
      const p=curvePoint(seg,t);if(p.x>=left-1e-8&&p.x<=right+1e-8)return true;
    }
    for(const x of [left,right])for(const t of curveRoots(seg,"x",x)){
      const p=curvePoint(seg,t);if(p.y>=top-1e-8&&p.y<=bottom+1e-8)return true;
    }
  }
  return false;
}
function closestPointOnCurvePath(segments,rect){
  let best=null,bestD=Infinity;
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  for(const seg of segments){
    const cuts=[0,1,...curveRoots(seg,"x",rect.x),...curveRoots(seg,"x",rect.x+rect.w),
      ...curveRoots(seg,"y",rect.y),...curveRoots(seg,"y",rect.y+rect.h)].sort((a,b)=>a-b)
      .filter((t,i,list)=>i===0||Math.abs(t-list[i-1])>1e-8);
    const consider=t=>{
      const p=curvePoint(seg,t),q={x:clamp(p.x,rect.x,rect.x+rect.w),y:clamp(p.y,rect.y,rect.y+rect.h)};
      const dx=q.x-p.x,dy=q.y-p.y,d=dx*dx+dy*dy;
      if(d<bestD){bestD=d;best={point:p,rectPoint:q,tangent:curveTangent(seg,t),distanceSquared:d};}
    };
    for(const t of cuts)consider(t);
    for(let i=0;i<cuts.length-1;i++){
      const lo=cuts[i],hi=cuts[i+1],mid=(lo+hi)/2,pm=curvePoint(seg,mid);
      const useX=pm.x<rect.x||pm.x>rect.x+rect.w,useY=pm.y<rect.y||pm.y>rect.y+rect.h;
      if(!useX&&!useY){consider(mid);continue;}
      const px=curveAxisPolynomial(seg,"x"),py=curveAxisPolynomial(seg,"y");
      if(px&&py){
        let derivative=[];
        if(useX){
          const boundary=pm.x<rect.x?rect.x:rect.x+rect.w;
          derivative=polynomialAdd(derivative,polynomialMultiply(
            [px[0]-boundary,...px.slice(1)],polynomialDerivative(px)));
        }
        if(useY){
          const boundary=pm.y<rect.y?rect.y:rect.y+rect.h;
          derivative=polynomialAdd(derivative,polynomialMultiply(
            [py[0]-boundary,...py.slice(1)],polynomialDerivative(py)));
        }
        const stationary=polynomialRootsUnit(derivative).filter(t=>t>lo+1e-9&&t<hi-1e-9);
        for(const t of stationary)consider(t);
      }else{
        // Ellipse distance is trigonometric; isolate every sampled local basin
        // within each boundary-stable interval, then refine each independently.
        const count=96,values=[];
        const distance=t=>{const p=curvePoint(seg,t),dx=p.x-clamp(p.x,rect.x,rect.x+rect.w),dy=p.y-clamp(p.y,rect.y,rect.y+rect.h);return dx*dx+dy*dy;};
        for(let j=0;j<=count;j++)values.push(distance(lo+(hi-lo)*j/count));
        const ratio=(Math.sqrt(5)-1)/2;
        for(let j=1;j<count;j++)if(values[j]<=values[j-1]&&values[j]<=values[j+1]){
          let a=lo+(hi-lo)*(j-1)/count,b=lo+(hi-lo)*(j+1)/count;
          let u=b-ratio*(b-a),v=a+ratio*(b-a);
          for(let n=0;n<40;n++){if(distance(u)<distance(v)){b=v;v=u;u=b-ratio*(b-a);}else{a=u;u=v;v=a+ratio*(b-a);}}
          consider((a+b)/2);
        }
      }
    }
  }
  return best;
}
const curveCollisionCache=new WeakMap();
function obstacleCurveSegments(obstacle){
  if(!obstacle.path)return null;
  let cached=curveCollisionCache.get(obstacle);
  if(!cached){cached=pathCurveSegments(obstacle.path);curveCollisionCache.set(obstacle,cached);}
  return cached;
}

function obstacleIntersectsRect(o,r) {
  if (!rectsOverlap(r,o)) return false;
  if (o.path) return curvePathIntersectsRect(obstacleCurveSegments(o),r);
  if (o.collisionPolygons || Array.isArray(o.points) || o.verts) return polygonSetIntersectsRect(obstacleCollisionPolygons(o),r);
  return true;
}
function playerHitRect(x, y) {
  return {
    x: x - PLAYER.hitWidth / 2,
    y: y + PLAYER.height - PLAYER.hitHeight,
    w: PLAYER.hitWidth,
    h: PLAYER.hitHeight
  };
}
function collides(x,y) {
  const hit = playerHitRect(x, y);
  if(hit.x<0||hit.y<0||hit.x+hit.w>WORLD.width||hit.y+hit.h>WORLD.height)return true;
  return collisionCandidates(hit).some(o=>!(o.gate&&state.gateOpen)&&obstacleIntersectsRect(o,hit));
}
// Find the contact normal from the pre-collision hitbox's nearest point
// to the source curve. The candidate hitbox confirms which obstacle blocked
// the step; the previous, non-overlapping hitbox supplies the actual contact
// direction. Polygon edges remain the fallback for non-PathGeometry obstacles.
function collisionNormal(x, y, moveX, moveY, referenceX = x, referenceY = y) {
  const hit = playerHitRect(x, y);
  const referenceHit = playerHitRect(referenceX, referenceY);
  const center = { x: hit.x + hit.w / 2, y: hit.y + hit.h / 2 };
  const referenceCenter = {
    x: referenceHit.x + referenceHit.w / 2,
    y: referenceHit.y + referenceHit.h / 2
  };
  let nearest = null, nearestDistanceSquared = Infinity;
  for (const obstacle of collisionCandidates(hit)) {
    if ((obstacle.gate && state.gateOpen) || !obstacleIntersectsRect(obstacle, hit)) continue;
    const segments = obstacleCurveSegments(obstacle);
    if (segments) {
      const centerInside = pointInCurvePath(referenceCenter, segments);
      const contact = closestPointOnCurvePath(segments, referenceHit);
      if (!contact) continue;
      let nx = contact.rectPoint.x - contact.point.x;
      let ny = contact.rectPoint.y - contact.point.y;
      let distanceSquared = contact.distanceSquared;

      // If the previous hitbox was already intersecting the curve, the
      // rectangle-to-curve distance is zero. Fall back to its center only for
      // that recovery case; normal movement uses the real rectangle contact.
      if (distanceSquared < 1e-8) {
        const centerPoint = {
          x: referenceCenter.x, y: referenceCenter.y, w: 0, h: 0
        };
        const centerContact = closestPointOnCurvePath(segments, centerPoint);
        if (!centerContact) continue;
        nx = referenceCenter.x - centerContact.point.x;
        ny = referenceCenter.y - centerContact.point.y;
        distanceSquared = centerContact.distanceSquared;
      }
      if (centerInside) { nx = -nx; ny = -ny; }
      let length = Math.hypot(nx, ny);
      if (length < 1e-7) {
        const tangent = contact.tangent;
        length = Math.hypot(tangent.x, tangent.y) || 1;
        nx = tangent.y / length;
        ny = -tangent.x / length;
        const centerSide = (referenceCenter.x - contact.point.x) * nx +
          (referenceCenter.y - contact.point.y) * ny;
        if ((!centerInside && centerSide < 0) || (centerInside && centerSide > 0)) {
          nx = -nx; ny = -ny;
        }
        if (Math.abs(centerSide) < 1e-7 && nx * moveX + ny * moveY > 0) {
          nx = -nx; ny = -ny;
        }
      } else {
        nx /= length; ny /= length;
      }
      if (distanceSquared >= nearestDistanceSquared) continue;
      nearest = { x: nx, y: ny };
      nearestDistanceSquared = distanceSquared;
      continue;
    }
    const polygons = obstacleCollisionPolygons(obstacle);
    const centerInside = pointInPolygonSet(center, polygons);
    for (const ring of polygons) {
      const points = ring.points;
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const edgeX = b.x - a.x, edgeY = b.y - a.y;
        const lengthSquared = edgeX * edgeX + edgeY * edgeY;
        if (lengthSquared < 1e-10) continue;
        const t = Math.max(0, Math.min(1, ((center.x-a.x)*edgeX+(center.y-a.y)*edgeY)/lengthSquared));
        const pointX=a.x+edgeX*t,pointY=a.y+edgeY*t,offsetX=center.x-pointX,offsetY=center.y-pointY;
        const distanceSquared=offsetX*offsetX+offsetY*offsetY;
        if(distanceSquared>=nearestDistanceSquared)continue;
        let nx=centerInside?-offsetX:offsetX,ny=centerInside?-offsetY:offsetY,length=Math.hypot(nx,ny);
        if(length>1e-7){nx/=length;ny/=length;}else{length=Math.sqrt(lengthSquared);nx=edgeY/length;ny=-edgeX/length;if(nx*moveX+ny*moveY>0){nx=-nx;ny=-ny;}}
        nearest={x:nx,y:ny};nearestDistanceSquared=distanceSquared;
      }
    }
  }
  return nearest;
}
function curveSignedDistanceAt(obstacle, x, y) {
  const segments = obstacleCurveSegments(obstacle);
  if (!segments) return null;
  const hit = playerHitRect(x, y);
  const center = { x: hit.x + hit.w / 2, y: hit.y + hit.h / 2 };
  const pointRect = { x: center.x, y: center.y, w: 0, h: 0 };
  const contact = closestPointOnCurvePath(segments, pointRect);
  if (!contact) return null;
  const distance = Math.sqrt(contact.distanceSquared);
  return pointInCurvePath(center, segments) ? -distance : distance;
}

function canMoveOutOfCurvedCollision(currentX, currentY, nextX, nextY) {
  const nextHit = playerHitRect(nextX, nextY);
  const currentHit = playerHitRect(currentX, currentY);
  const center = {
    x: currentHit.x + currentHit.w / 2,
    y: currentHit.y + currentHit.h / 2
  };
  const moveX = nextX - currentX;
  const moveY = nextY - currentY;
  let foundCurveOverlap = false;
  for (const obstacle of collisionCandidates(nextHit)) {
    if ((obstacle.gate && state.gateOpen) || !obstacleIntersectsRect(obstacle, nextHit)) continue;
    const segments = obstacleCurveSegments(obstacle);
    if (!segments) return false;
    const currentDistance = curveSignedDistanceAt(obstacle, currentX, currentY);
    const nextDistance = curveSignedDistanceAt(obstacle, nextX, nextY);
    if (currentDistance === null || nextDistance === null) return false;

    const distanceImproved = nextDistance > currentDistance + 1e-5;
    if (!distanceImproved) {
      // A legal tangent step has almost no first-order motion along the
      // curve normal. Curvature can still make the center-distance estimate
      // dip slightly over a finite substep, so do not demand strict growth.
      const contact = closestPointOnCurvePath(segments, {
        x: center.x, y: center.y, w: 0, h: 0
      });
      if (!contact) return false;
      let nx = center.x - contact.point.x;
      let ny = center.y - contact.point.y;
      const inside = pointInCurvePath(center, segments);
      if (inside) { nx = -nx; ny = -ny; }
      let length = Math.hypot(nx, ny);
      if (length < 1e-7) {
        length = Math.hypot(contact.tangent.x, contact.tangent.y) || 1;
        nx = contact.tangent.y / length;
        ny = -contact.tangent.x / length;
      } else {
        nx /= length; ny /= length;
      }
      const normalMotion = moveX * nx + moveY * ny;
      const tangentTolerance = Math.max(1e-4, Math.hypot(moveX, moveY) * 1e-3);
      const tangentStep = Math.abs(normalMotion) <= tangentTolerance;
      const distanceWithinCurveTolerance = nextDistance >= currentDistance - 0.05;
      if (!tangentStep || !distanceWithinCurveTolerance) return false;
    }
    foundCurveOverlap = true;
  }
  return foundCurveOverlap;
}

function tryCurvedTangentStep(currentX, currentY, moveX, moveY, bounds) {
  const nextX = Math.max(bounds.minX, Math.min(bounds.maxX, currentX + moveX));
  const nextY = Math.max(bounds.minY, Math.min(bounds.maxY, currentY + moveY));
  const nextHit = playerHitRect(nextX, nextY);
  const blockingCurves = collisionCandidates(nextHit).filter((obstacle) =>
    !(obstacle.gate && state.gateOpen) &&
    obstacle.path &&
    obstacleIntersectsRect(obstacle, nextHit)
  );
  if (!blockingCurves.length) return null;

  const currentHit = playerHitRect(currentX, currentY);
  const center = {
    x: currentHit.x + currentHit.w / 2,
    y: currentHit.y + currentHit.h / 2
  };
  let best = null;
  for (const obstacle of blockingCurves) {
    const segments = obstacleCurveSegments(obstacle);
    const contact = closestPointOnCurvePath(segments, currentHit);
    if (contact && (!best || contact.distanceSquared < best.contact.distanceSquared)) {
      best = { segments, contact };
    }
  }
  if (!best) return null;

  const { segments } = best;
  let { contact } = best;
  const centerInside = pointInCurvePath(center, segments);
  let nx = contact.rectPoint.x - contact.point.x;
  let ny = contact.rectPoint.y - contact.point.y;
  if (contact.distanceSquared < 1e-8) {
    const centerContact = closestPointOnCurvePath(segments, {
      x: center.x, y: center.y, w: 0, h: 0
    });
    if (!centerContact) return null;
    nx = center.x - centerContact.point.x;
    ny = center.y - centerContact.point.y;
    contact = centerContact;
  }
  if (centerInside) { nx = -nx; ny = -ny; }

  let normalLength = Math.hypot(nx, ny);
  if (normalLength < 1e-7) {
    const tangentLength = Math.hypot(contact.tangent.x, contact.tangent.y);
    if (tangentLength < 1e-7) return null;
    nx = contact.tangent.y / tangentLength;
    ny = -contact.tangent.x / tangentLength;
    normalLength = 1;
  }
  nx /= normalLength;
  ny /= normalLength;

  // Confirm that the normal points toward free space. This matters at closed
  // PathGeometry seams, where the same local curve can bound either side of
  // the walkable region.
  const probe = 0.25;
  const positiveProbe = !collides(
    Math.max(bounds.minX, Math.min(bounds.maxX, currentX + nx * probe)),
    Math.max(bounds.minY, Math.min(bounds.maxY, currentY + ny * probe))
  );
  const negativeProbe = !collides(
    Math.max(bounds.minX, Math.min(bounds.maxX, currentX - nx * probe)),
    Math.max(bounds.minY, Math.min(bounds.maxY, currentY - ny * probe))
  );
  if (!positiveProbe && negativeProbe) { nx = -nx; ny = -ny; }

  // Use the actual Bézier derivative at the closest contact, not a tangent
  // inferred from an AABB corner-to-curve vector. The latter can rotate
  // abruptly as the nearest rectangle edge changes around a bend.
  let tx = contact.tangent.x;
  let ty = contact.tangent.y;
  const tangentLength = Math.hypot(tx, ty);
  if (tangentLength < 1e-7) return null;
  tx /= tangentLength;
  ty /= tangentLength;
  let tangentDistance = moveX * tx + moveY * ty;
  if (Math.abs(tangentDistance) < 1e-7) return null;
  if (tangentDistance < 0) { tx = -tx; ty = -ty; tangentDistance = -tangentDistance; }
  const tangentX = tx * tangentDistance;
  const tangentY = ty * tangentDistance;

  // A straight tangent chord can cut into a curved boundary. Search a small,
  // bounded set of outward corrections and shorter tangent steps, validating
  // every candidate against the exact PathGeometry collision test.
  const attempts = [
    [1, 0], [1, 0.25], [0.5, 0.125], [0.25, 0]
  ];
  for (const [scale, clearance] of attempts) {
    const candidateX = Math.max(bounds.minX, Math.min(
      bounds.maxX, currentX + tangentX * scale + nx * clearance
    ));
    const candidateY = Math.max(bounds.minY, Math.min(
      bounds.maxY, currentY + tangentY * scale + ny * clearance
    ));
    if (Math.hypot(candidateX - currentX, candidateY - currentY) < 1e-7) continue;
    if (!collides(candidateX, candidateY)) return { x: candidateX, y: candidateY };
  }
  return null;
}

function movePlayer(dx, dy) {
  // Keep the original speed and substep size. Resolve a blocked step along the
  // actual contact tangent so curved walls do not behave like solid rectangles.
  const minX = PLAYER.width / 2;
  const maxX = WORLD.width - PLAYER.width / 2;
  const minY = 0;
  const maxY = WORLD.height - PLAYER.height;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 4));
  const stepX = dx / steps;
  const stepY = dy / steps;
  for (let i = 0; i < steps; i++) {
    let moveX = stepX;
    let moveY = stepY;
    let moved = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const nextX = Math.max(minX, Math.min(maxX, state.x + moveX));
      const nextY = Math.max(minY, Math.min(maxY, state.y + moveY));
      if (!collides(nextX, nextY)) {
        state.x = nextX;
        state.y = nextY;
        moved = true;
        break;
      }
      // If the player is already overlapping a curved boundary, allow small
      // steps that increase signed distance from every overlapping curve.
      // This lets the hitbox escape a concave mouth instead of freezing while
      // it is still touching the arc.
      if (collides(state.x, state.y) &&
          canMoveOutOfCurvedCollision(state.x, state.y, nextX, nextY)) {
        state.x = nextX;
        state.y = nextY;
        moved = true;
        break;
      }
      const curvedStep = tryCurvedTangentStep(state.x, state.y, moveX, moveY, {
        minX, maxX, minY, maxY
      });
      if (curvedStep) {
        state.x = curvedStep.x;
        state.y = curvedStep.y;
        moved = true;
        break;
      }
      const normal = collisionNormal(nextX, nextY, moveX, moveY, state.x, state.y);
      if (!normal) break;
      const intoWall = moveX * normal.x + moveY * normal.y;
      // The step is already known to intersect the obstacle. Do not let the
      // normal's orientation veto tangent motion: closed concave paths can
      // select either side of a narrow wall band, while the exact collision
      // check below remains the authority for accepting the projected step.
      const slideX = moveX - intoWall * normal.x;
      const slideY = moveY - intoWall * normal.y;
      if (Math.hypot(slideX, slideY) < 1e-7) break;
      moveX = slideX;
      moveY = slideY;
    }
    if (moved) continue;
    // Preserve the established axis fallback for world edges, flat walls and
    // tight corners when no safe tangent step is available.
    const nextX = Math.max(minX, Math.min(maxX, state.x + stepX));
    if (!collides(nextX, state.y)) state.x = nextX;
    const nextY = Math.max(minY, Math.min(maxY, state.y + stepY));
    if (!collides(state.x, nextY)) state.y = nextY;
  }
}

function rayPolygonDistance(ox,oy,dx,dy,poly){
  let nearest=Infinity;
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],ex=b.x-a.x,ey=b.y-a.y,ax=a.x-ox,ay=a.y-oy,den=dx*ey-dy*ex;
    if(Math.abs(den)<1e-9)continue;
    const t=(ax*ey-ay*ex)/den,u=(ax*dy-ay*dx)/den;
    if(t>1e-6&&u>=-1e-8&&u<=1+1e-8&&t<nearest)nearest=t;
  }
  return nearest;
}
// Return the first positive intersection with an opaque rectangle. If the
// origin is inside a rectangle, use its exit edge so the ray never produces
// Infinity/NaN geometry or a discontinuous polygon.
function rayRectDistance(originX, originY, dirX, dirY, rect) {
  let near = -Infinity;
  let far = Infinity;
  for (const axis of [
    { origin: originX, dir: dirX, min: rect.x, max: rect.x + rect.w },
    { origin: originY, dir: dirY, min: rect.y, max: rect.y + rect.h }
  ]) {
    if (Math.abs(axis.dir) < 1e-8) {
      if (axis.origin < axis.min || axis.origin > axis.max) return Infinity;
      continue;
    }
    let t1 = (axis.min - axis.origin) / axis.dir;
    let t2 = (axis.max - axis.origin) / axis.dir;
    if (t1 > t2) [t1, t2] = [t2, t1];
    near = Math.max(near, t1);
    far = Math.min(far, t2);
    if (near > far + 1e-8) return Infinity;
  }
  if (far <= 1e-6) return Infinity;
  return near > 1e-6 ? near : far;
}
function rayViewportDistance(originX, originY, dirX, dirY, rect) {
  let distance = Infinity;
  if (dirX > 0.000001) distance = Math.min(distance, (rect.x + rect.w - originX) / dirX);
  else if (dirX < -0.000001) distance = Math.min(distance, (rect.x - originX) / dirX);
  if (dirY > 0.000001) distance = Math.min(distance, (rect.y + rect.h - originY) / dirY);
  else if (dirY < -0.000001) distance = Math.min(distance, (rect.y - originY) / dirY);
  return distance > 0 ? distance : 0;
}
function drawVision() {
  const width = WORLD.width;
  const height = WORLD.height;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  if (visionCanvas.width !== pixelWidth || visionCanvas.height !== pixelHeight) {
    visionCanvas.width = pixelWidth;
    visionCanvas.height = pixelHeight;
    lastVisionCacheKey = "";
  }
  // The vision mask is world-space. Reuse the exact previous frame when its
  // origin, occluder state and backing resolution have not changed.
  const cacheKey = [state.x, state.y, state.gateOpen, pixelWidth, pixelHeight, VISION.baseRadius, VISION.brightness, VISION.fog].join("|");
  if (cacheKey === lastVisionCacheKey) { if (PERF_ENABLED) perfCounters.visionCacheHits += 1; return; }

  let phaseStartedAt = PERF_ENABLED ? performance.now() : 0;
  const ctx = visionContext;
  const scaleX = pixelWidth / width;
  const scaleY = pixelHeight / height;
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.clearRect(0, 0, width, height);

  const sourceX = state.x;
  const sourceY = state.y + PLAYER.height - PLAYER.hitHeight / 2;
  const brightness = Math.max(0.12, Math.min(1, VISION.brightness));
  const fog = Math.max(0, Math.min(1, VISION.fog));
  const restricted = brightness < 1 || fog > 0;
  const radius = VISION.baseRadius * (0.48 + brightness * 0.52) * (1 - fog * 0.68);
  const opaque = obstacles.filter((o) => !(o.gate && state.gateOpen));
  const visionGeometry = opaque.map((obstacle) => ({
    obstacle,
    ...getVisionGeometry(obstacle)
  }));
  if (PERF_ENABLED) {
    perfCounters.lastObstacleCount = visionGeometry.length;
    perfCounters.lastVertexCount = visionGeometry.reduce((sum, geometry) => sum + geometry.vertices.length, 0);
    perfMeasureVisionPhase("geometry", phaseStartedAt);
    phaseStartedAt = performance.now();
  }
  const view = { x: 0, y: 0, w: width, h: height };

  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);

  const angles = [];
  const epsilon = 1e-5;
  const addCorner = (x, y) => {
    const angle = Math.atan2(y - sourceY, x - sourceX);
    angles.push(angle - epsilon, angle, angle + epsilon);
  };
  addCorner(view.x, view.y);
  addCorner(view.x + view.w, view.y);
  addCorner(view.x + view.w, view.y + view.h);
  addCorner(view.x, view.y + view.h);
  for (const geometry of visionGeometry) {
    for (const point of geometry.vertices) addCorner(point.x, point.y);
  }
  angles.sort((a, b) => a - b);

  const uniqueAngles = [];
  for (const angle of angles) {
    if (!uniqueAngles.length || Math.abs(angle - uniqueAngles[uniqueAngles.length - 1]) > 1e-7) {
      uniqueAngles.push(angle);
    }
  }

  if (PERF_ENABLED) perfCounters.lastRayCount = uniqueAngles.length;

  const points = [];
  let rayAabbChecks = 0;
  let rayPolygonChecks = 0;
  for (const angle of uniqueAngles) {
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    let distance = rayViewportDistance(sourceX, sourceY, dirX, dirY, view);
    if (restricted) distance = Math.min(distance, radius);
    for (const geometry of visionGeometry) {
      // AABB rejection is conservative; polygon intersection remains authoritative.
      const bounds = geometry.bounds;
      if (PERF_ENABLED) rayAabbChecks += 1;
      const originInsideBounds = sourceX >= bounds.x && sourceX <= bounds.x + bounds.w &&
        sourceY >= bounds.y && sourceY <= bounds.y + bounds.h;
      const boundsHit = rayRectDistance(sourceX, sourceY, dirX, dirY, bounds);
      // If the origin is inside a concave polygon's AABB, its first polygon
      // edge can occur before the AABB exit; always keep the exact test.
      if (originInsideBounds || boundsHit < distance) {
        for (const ring of geometry.rings) {
          if (PERF_ENABLED) rayPolygonChecks += 1;
          const hit = rayPolygonDistance(sourceX, sourceY, dirX, dirY, ring);
          if (hit < distance) distance = hit;
        }
      }
    }
    if (!Number.isFinite(distance) || distance < 0) continue;

    let hitX = sourceX + dirX * distance;
    let hitY = sourceY + dirY * distance;
    let nearestCorner = null;
    let nearestCornerErrorSquared = 0.75 * 0.75;
    for (const geometry of visionGeometry) {
      for (const corner of geometry.vertices) {
        const dx = hitX - corner.x;
        const dy = hitY - corner.y;
        const errorSquared = dx * dx + dy * dy;
        if (errorSquared < nearestCornerErrorSquared) {
          nearestCorner = corner;
          nearestCornerErrorSquared = errorSquared;
        }
      }
    }
    if (nearestCorner) {
      hitX = nearestCorner.x;
      hitY = nearestCorner.y;
    }
    points.push({ x: hitX, y: hitY });
  }
  if (PERF_ENABLED) {
    perfCounters.lastRayAabbChecks = rayAabbChecks;
    perfCounters.lastRayPolygonChecks = rayPolygonChecks;
    perfMeasureVisionPhase("raycast", phaseStartedAt);
    phaseStartedAt = performance.now();
  }

  if (points.length >= 3) {
    const S = 0.5;
    const mw = Math.max(1, Math.round(width * S));
    const mh = Math.max(1, Math.round(height * S));
    for (const c of [maskCanvas, featherCanvas]) {
      if (c.width !== mw || c.height !== mh) {
        c.width = mw;
        c.height = mh;
      }
    }
    maskCtx.setTransform(S, 0, 0, S, 0, 0);
    maskCtx.clearRect(0, 0, width, height);
    maskCtx.fillStyle = "#fff";
    maskCtx.beginPath();
    maskCtx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) maskCtx.lineTo(points[i].x, points[i].y);
    maskCtx.closePath();
    maskCtx.fill();

    featherCtx.setTransform(1, 0, 0, 1, 0, 0);
    featherCtx.clearRect(0, 0, mw, mh);
    featherCtx.filter = "blur(2.5px)";
    featherCtx.drawImage(maskCanvas, 0, 0);
    featherCtx.filter = "none";

    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(featherCanvas, 0, 0, mw, mh, 0, 0, width, height);
  }
  if (PERF_ENABLED) {
    perfMeasureVisionPhase("mask-feather", phaseStartedAt);
    phaseStartedAt = performance.now();
  }

  const FAR = 4000;
  // Projection coordinates are calculated once per obstacle for this frame.
  for (const geometry of visionGeometry) {
    geometry.shadowPolygons = [];
    for (const ring of geometry.rings) {
      const corners = ring.map((point) => [point.x, point.y]);
      const projected = corners.map(([x, y]) => {
        const dx = x - sourceX, dy = y - sourceY;
        const length = Math.hypot(dx, dy) || 1;
        return [x + dx / length * FAR, y + dy / length * FAR];
      });
      for (let i = 0; i < corners.length; i++) {
        const j = (i + 1) % corners.length;
        const polygon = [corners[i], corners[j], projected[j], projected[i]];
        let area = 0;
        for (let k = 0; k < polygon.length; k++) {
          const p = polygon[k], q = polygon[(k + 1) % polygon.length];
          area += p[0] * q[1] - q[0] * p[1];
        }
        if (area < 0) polygon.reverse();
        geometry.shadowPolygons.push(polygon);
      }
    }
  }
  if (PERF_ENABLED) {
    perfCounters.lastShadowPolygonCount = visionGeometry.reduce((sum, geometry) => sum + geometry.shadowPolygons.length, 0);
    perfMeasureVisionPhase("shadow-projection", phaseStartedAt);
    phaseStartedAt = performance.now();
  }

  const padX = 1 / scaleX;
  const padY = 1 / scaleY;
  const snapX = (x) => Math.floor(x * scaleX) / scaleX;
  const snapY = (y) => Math.floor(y * scaleY) / scaleY;
  const ceilX = (x) => Math.ceil(x * scaleX) / scaleX;
  const ceilY = (y) => Math.ceil(y * scaleY) / scaleY;

  for (const geometry of visionGeometry) {
    const wall = geometry.obstacle;
    const vertices = geometry.vertices;
    const trace = () => {
      ctx.beginPath();
      for (const ring of geometry.rings) {
        if (!ring.length) continue;
        ctx.moveTo(ring[0].x, ring[0].y);
        for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i].x, ring[i].y);
        ctx.closePath();
      }
    };
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    trace();
    ctx.fill("evenodd");
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowColor = "rgba(0,0,0,0.38)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 9;
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    trace();
    ctx.fill();
    ctx.restore();
    ctx.globalCompositeOperation = "destination-out";
    trace();
    ctx.fill("evenodd");
    ctx.save();
    trace();
    ctx.clip("evenodd");
    ctx.globalCompositeOperation = "source-over";
    ctx.beginPath();
    for (const other of visionGeometry) {
      if (other.obstacle === wall) continue;
      for (const polygon of other.shadowPolygons) {
        ctx.moveTo(polygon[0][0], polygon[0][1]);
        for (let i = 1; i < polygon.length; i++) ctx.lineTo(polygon[i][0], polygon[i][1]);
        ctx.closePath();
      }
    }
    ctx.fill();
    ctx.restore();
  }

  if (PERF_ENABLED) perfMeasureVisionPhase("shadow-composite", phaseStartedAt);
  // The player is a sibling of #world and remains above this world-space overlay.
  ctx.globalCompositeOperation = "source-over";
  lastVisionCacheKey = cacheKey;
}
// Static world layer (water, hazard, walls, gate) drawn on one canvas. It is
// redrawn only when its backing resolution or the gate state changes, so
// dynamic effects never depend on this cache.
function drawSceneLayer() {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const zoom = viewport.clientWidth / 1200 || 1;
  const scale = Math.min(2, dpr * Math.max(1, zoom));
  const pixelWidth = Math.max(1, Math.round(WORLD.width * scale));
  const pixelHeight = Math.max(1, Math.round(WORLD.height * scale));
  const key = `${pixelWidth}|${pixelHeight}|${state.gateOpen}`;
  if (key === lastSceneKey) return;
  if (sceneCanvas.width !== pixelWidth || sceneCanvas.height !== pixelHeight) {
    sceneCanvas.width = pixelWidth;
    sceneCanvas.height = pixelHeight;
  }
  sceneContext.setTransform(pixelWidth / WORLD.width, 0, 0, pixelHeight / WORLD.height, 0, 0);
  drawSceneStatic(sceneContext, {
    width: WORLD.width, height: WORLD.height,
    walls: obstacles, waters: [], terrains: terrainRegions, hazards: damageZones,
    gateOpen: state.gateOpen
  });
  lastSceneKey = key;
}
function updateScene() {
  // Keep the horizontal world-space view fixed while adapting the vertical
  // view to the viewport's actual height. This preserves object proportions
  // and avoids revealing more world just because the display is wider.
  const zoom = viewport.clientWidth / 1200;
  const viewW = 1200;
  const viewH = Math.min(WORLD.height, viewport.clientHeight / zoom);
  const maxX = Math.max(0, WORLD.width - viewW);
  const maxY = Math.max(0, WORLD.height - viewH);
  const px = state.x;
  const py = state.y;
  const cameraX = Math.max(0, Math.min(maxX, px - viewW / 2));
  const cameraY = Math.max(0, Math.min(maxY, py + PLAYER.height / 2 - viewH / 2));

  world.style.transform = `scale(${zoom}) translate3d(${-cameraX}px, ${-cameraY}px, 0)`;
  playerEl.style.left = `${(px - cameraX - PLAYER.width / 2) * zoom}px`;
  playerEl.style.top = `${(py - cameraY) * zoom}px`;
  playerEl.style.transform = `scale(${zoom})`;
  playerEl.style.transformOrigin = "top left";
  const playerCenter = { x: px, y: py + PLAYER.height / 2 };
  const isInWater = waterAreas.some((area) => pointInPolygonSet(playerCenter, area.collisionPolygons));
  if (isInWater !== state.diving) {
    setDivingState(isInWater);
    setStatus(isInWater ? "已進入測試水域，角色現在處於潛水狀態。" : "已離開測試水域，角色結束潛水。");
  }
  if (oxygenIndicator) {
    oxygenIndicator.style.left = `${(px - cameraX + PLAYER.width / 2 + 10) * zoom}px`;
    oxygenIndicator.style.top = `${(py - cameraY + 4) * zoom}px`;
    oxygenIndicator.style.transform = `translateY(-100%) scale(${zoom})`;
    oxygenIndicator.style.transformOrigin = "top left";
    updateOxygenIndicator();
  }
  drawSceneLayer();
  drawVision();
  const playerHitbox = { x: px - PLAYER.hitWidth / 2, y: py + PLAYER.height - PLAYER.hitHeight, w: PLAYER.hitWidth, h: PLAYER.hitHeight };
  const touchingDamageZone = damageZones.some((zone) => rectsOverlap(playerHitbox, zone));
  if (touchingDamageZone && !state.damageZoneContact) {
    state.damageZoneContact = true;
    setPlayerStat("health", Math.max(0, playerStats.health - (damageZones.find((zone) => rectsOverlap(playerHitbox, zone))?.damage || 25)));
    if (!state.dead) setStatus("進入危險區，生命值減少 25。離開後再次進入可重複測試。");
  } else if (!touchingDamageZone) {
    state.damageZoneContact = false;
  }
  const coordText = `X ${Math.round(state.x)} · Y ${Math.round(state.y)}`;
  if (coordText !== updateScene.lastCoord) {
    updateScene.lastCoord = coordText;
    coordinates.textContent = coordText;
  }
  if (state.gateOpen && !state.gateCrossed && state.x > 775 && state.x < 925 && state.y + PLAYER.height < 600) {
    state.gateCrossed = true;
    saveProgress();
  }
  const questKey = `${state.markerInspected}|${state.gateOpen}|${state.gateCrossed}|${state.secretFound}`;
  if (questKey !== updateScene.lastQuest) {
    updateScene.lastQuest = questKey;
    updateQuestUI();
  }
  const previousTargetId = state.target?.id || null;
  let nearest = null;
  let nearestDistance = Infinity;
  const interactionY = state.y + PLAYER.height / 2;
  for (const object of objects) {
    if (object.id === "test_secret_tide_echo" && state.secretFound) continue;
    const distance = Math.hypot(object.x - state.x, object.y - interactionY);
    if (distance <= object.radius && distance < nearestDistance) {
      nearest = object;
      nearestDistance = distance;
    }
  }
  state.target = nearest;
  if (previousTargetId !== nearest?.id) {
    for (const object of objects) {
      if (object.id === previousTargetId || object.id === nearest?.id) {
        object.el.classList.toggle("is-near", object === nearest);
      }
    }
  }
}
function handlePlayerDeath() {
  if (state.dead) return;
  state.dead = true;
  state.diving = false;
  stopInput();
  state.questOpen = false;
  state.inventoryOpen = false;
  state.marketOpen = false;
  state.dialogueOpen = false;
  questPanel.hidden = true;
  inventoryPanel.hidden = true;
  marketPanel.hidden = true;
  dialoguePanel.hidden = true;
  dialogueAction = null;
  questPanel.removeAttribute("aria-modal");
  questPanel.removeAttribute("role");
  inventoryPanel.removeAttribute("aria-modal");
  inventoryPanel.removeAttribute("role");
  marketPanel.removeAttribute("aria-modal");
  marketPanel.removeAttribute("role");
  questToggle.setAttribute("aria-expanded", "false");
  inventoryToggle.setAttribute("aria-expanded", "false");
  playerStats.health = 0;
  renderPlayerStats();
  deathPanel.hidden = false;
  setStatus("角色已死亡。請從最近啟動的存檔點復活。");
  saveProgress();
}

// Dynamic scene effects have their own lifecycle and clock. They never depend
// on player movement or the static scene/vision cache being invalidated.
function registerSceneEffect(effect) {
  if (!effect || typeof effect.update !== "function" || typeof effect.render !== "function") {
    throw new TypeError("A scene effect must provide update(dt, context) and render(context).");
  }
  sceneEffects.add(effect);
  if (typeof effect.start === "function") effect.start({ state, viewport, world });
  return () => {
    if (!sceneEffects.delete(effect)) return;
    if (typeof effect.dispose === "function") effect.dispose();
  };
}
function updateSceneEffects(dt, timestamp) {
  if (!sceneEffects.size) return;
  const context = { state, viewport, world, timestamp };
  for (const effect of sceneEffects) effect.update(dt, context);
}
function renderSceneEffects(timestamp) {
  if (!sceneEffects.size) return;
  const context = { state, viewport, world, timestamp };
  for (const effect of sceneEffects) effect.render(context);
}
function disposeSceneEffects() {
  for (const effect of sceneEffects) {
    if (typeof effect.dispose === "function") effect.dispose();
  }
  sceneEffects.clear();
}
function tick(timestamp) {
  if (!state.started || state.dead) return;
  const elapsedSeconds = state.lastTime ? Math.max(0, (timestamp - state.lastTime) / 1000) : 0;
  const dt = Math.min(elapsedSeconds, 0.1);
  const perfFrame = PERF_ENABLED ? perfRecordFrame(timestamp) : null;
  const previousX = state.x, previousY = state.y;
  const movementEnabled = !state.dialogueOpen && !state.inventoryOpen && !state.questOpen && !state.marketOpen;
  let input = { x: 0, y: 0 };
  state.lastTime = timestamp;
  updateSceneEffects(dt, timestamp);
  if (movementEnabled) {
    input = getInput();
    if (input.x || input.y) {
      movePlayer(input.x * PLAYER.speed * dt, input.y * PLAYER.speed * dt);
      if (state.x !== previousX || state.y !== previousY) updateScene();
    }
  }
  if (state.diving) {
    const previousOxygen = playerStats.oxygen;
    playerStats.oxygen = Math.max(0, playerStats.oxygen - (100 / 60) * dt);
    updateOxygenIndicator();
    if (playerStats.oxygen === 0 && previousOxygen > 0) handlePlayerDeath();
  } else if (playerStats.oxygen < 100) {
    playerStats.oxygen = Math.min(100, playerStats.oxygen + (100 / 30) * dt);
    updateOxygenIndicator();
  }
  if (timestamp - state.lastSaveTime >= SAVE_INTERVAL_MS) {
    saveProgress(); state.lastSaveTime = timestamp;
  }
  renderSceneEffects(timestamp);
  if (PERF_ENABLED) perfFinishFrame(perfFrame, {
    simulationDeltaMs: dt * 1000, input, movementEnabled, previousX, previousY
  });
  state.frame = requestAnimationFrame(tick);
  if (PERF_ENABLED) perfRender(timestamp);
}
function interact() {
  if (!state.started) return;
  if (state.dead) return;
  if (state.questOpen || state.inventoryOpen) return;
  if (state.marketOpen) { closeMarketPanel(); return; }
  if (state.dialogueOpen) {
    const action = dialogueAction;
    closeDialogue();
    if (typeof action === "function") action();
    saveProgress();
    return;
  }
  if (!state.target) return;
  const target = state.target;
  if (target.id === "test_interactable_tide_marker") {
    state.markerInspected = true;
    addInventoryItem("tide_imprint");
    openDialogue("潮痕標記", "石面上留著一道不自然的刻痕。這是技術測試用互動物件；不新增正式劇情或世界觀設定。");
    setStatus("已調查潮痕標記。");
  } else if (target.id === "test_secret_tide_echo") {
    if (!state.secretFound) {
      state.secretFound = true;
      addInventoryItem("echo_fragment");
      target.el.classList.add("is-found");
      openDialogue("發現一次性秘密", "你捕捉到藏在遺跡角落的微弱回聲。秘密 ID：test_secret_tide_echo。本局只會記錄這一次發現。");
      setStatus("已發現一次性秘密：微弱回聲。");
    }
  } else if (target.id === "test_puzzle_measurement_device") {
    state.gateOpen = !state.gateOpen;
    $("#switch").classList.toggle("is-active", state.gateOpen);
    statusChip.lastChild.textContent = state.gateOpen ? " 機關已啟動 · 通路開啟" : " 機關已關閉 · 通路封閉";
    if (state.gateOpen) {
      addInventoryItem("device_record");
      openDialogue("通路已開啟", "測量裝置已啟動，封閉通路解除。再次操作即可關閉通路。");
      setStatus("通路已開啟。再次操作測量機關即可關閉。");
    } else {
      openDialogue("通路已關閉", "測量裝置已關閉，通路恢復封閉。");
      setStatus("通路已關閉；障礙碰撞已恢復。");
    }
  } else if (target.id === "test_merchant_market") {
    openMerchantDialogue();
    setStatus("商人正在等候你的選擇。");
  } else if (target.id === "test_checkpoint") {
    const previousCheckpointActive = state.checkpointActive;
    if (saveCheckpoint()) {
      state.checkpointActive = true;
      checkpointEl.classList.add("is-active");
      openDialogue("存檔點已啟動", "此處已設為最新復活位置。死亡後會從這個存檔點恢復。");
      setStatus("存檔點已啟動；死亡後將從此處復活。");
    } else {
      state.checkpointActive = previousCheckpointActive;
      checkpointEl.classList.toggle("is-active", previousCheckpointActive);
      openDialogue("存檔點無法啟動", "瀏覽器未能寫入本機存檔；目前復活位置不會變更。");
    }
  }
  updateScene();
  saveProgress();
}

// Optional, local-only performance diagnostics. Enable with ?perf=1.
// Disabled in normal play; no telemetry or network requests are made.
const PERF_ENABLED = (() => {
  const params = new URLSearchParams(window.location.search);
  const isOAuthCallback = params.has("code") || params.has("error");
  if (isOAuthCallback && sessionStorage.getItem("uw-perf-github-return-to-perf") === "1") {
    params.set("perf", "1");
    history.replaceState({}, document.title, window.location.pathname + "?" + params.toString() + window.location.hash);
  }
  return params.get("perf") === "1";
})();
const PERF_RECORD_WINDOW_MS = 120000;
const PERF_MAX_FRAME_RECORDS = 24000;
const PERF_MAX_INPUT_EVENTS = 4000;
const perfDurations = Object.create(null);
const perfFrameSamples = [];
const perfFrameRing = { items: new Array(PERF_MAX_FRAME_RECORDS), head: 0, count: 0 };
const perfInputRing = { items: new Array(PERF_MAX_INPUT_EVENTS), head: 0, count: 0 };
const perfCounters = {
  visionCacheHits: 0, visionGeometryBuilds: 0, visionGeometryCacheHits: 0,
  lastRayCount: 0, lastObstacleCount: 0, lastVertexCount: 0,
  lastRayAabbChecks: 0, lastRayPolygonChecks: 0, lastShadowPolygonCount: 0
};
const perfVisionPhases = Object.create(null);
const perfLastTimings = Object.create(null);
const perfLastVisionPhases = Object.create(null);
let perfPreviousFrame = 0;
let perfCurrentFrame = null;
let perfLastPaint = null;
let perfContainer = null;
let perfPanel = null;
let perfGithubClientIdInput = null;
let perfGithubUploadButton = null;
let perfGithubDisconnectButton = null;
let perfGithubStatusNode = null;
let perfGithubFileLink = null;

function perfRingPush(ring, record) {
  const index = ring.count < ring.items.length
    ? (ring.head + ring.count++) % ring.items.length
    : ring.head;
  if (ring.count === ring.items.length && ring.items[index] !== undefined) {
    ring.head = (ring.head + 1) % ring.items.length;
  }
  ring.items[index] = record;
}
function perfRingTrim(ring, cutoff) {
  while (ring.count > 0) {
    const oldest = ring.items[ring.head];
    if (oldest && oldest.timestampMs >= cutoff) break;
    ring.items[ring.head] = undefined;
    ring.head = (ring.head + 1) % ring.items.length;
    ring.count -= 1;
  }
}
function perfRingValues(ring) {
  return Array.from({ length: ring.count }, (_, offset) => ring.items[(ring.head + offset) % ring.items.length]);
}
function perfRingClear(ring) {
  ring.items.fill(undefined); ring.head = 0; ring.count = 0;
}
function perfWallTime(timestampMs) {
  const origin = Number.isFinite(performance.timeOrigin) ? performance.timeOrigin : Date.now() - performance.now();
  return new Date(origin + timestampMs).toISOString();
}
function perfMeasureVisionPhase(name, startedAt) {
  if (!PERF_ENABLED) return;
  const elapsed = performance.now() - startedAt;
  const metric = perfVisionPhases[name] || (perfVisionPhases[name] = { total: 0, max: 0, calls: 0 });
  metric.total += elapsed; metric.max = Math.max(metric.max, elapsed); metric.calls += 1;
  if (perfCurrentFrame) perfCurrentFrame.visionPhases[name] = (perfCurrentFrame.visionPhases[name] || 0) + elapsed;
}
function perfWrapFunction(name, original) {
  return function (...args) {
    const startedAt = performance.now();
    try { return original.apply(this, args); }
    finally {
      const elapsed = performance.now() - startedAt;
      const metric = perfDurations[name] || (perfDurations[name] = { total: 0, max: 0, calls: 0 });
      metric.total += elapsed; metric.max = Math.max(metric.max, elapsed); metric.calls += 1;
      if (perfCurrentFrame) perfCurrentFrame.timings[name] = (perfCurrentFrame.timings[name] || 0) + elapsed;
    }
  };
}
function perfRecordFrame(timestamp) {
  let interval = null;
  if (perfPreviousFrame) {
    const value = timestamp - perfPreviousFrame;
    if (Number.isFinite(value) && value > 0) {
      interval = value; perfFrameSamples.push(value);
      if (perfFrameSamples.length > 180) perfFrameSamples.shift();
    }
  }
  perfPreviousFrame = timestamp;
  perfCurrentFrame = {
    timestampMs: timestamp, wallTime: perfWallTime(timestamp), frameIntervalMs: interval,
    startedAt: performance.now(), timings: Object.create(null), visionPhases: Object.create(null)
  };
  return perfCurrentFrame;
}
function perfFinishFrame(frame, details) {
  if (!frame || frame !== perfCurrentFrame) return;
  const now = performance.now();
  const record = {
    timestampMs: frame.timestampMs, wallTime: frame.wallTime, frameIntervalMs: frame.frameIntervalMs,
    simulationDeltaMs: details.simulationDeltaMs, frameWorkMs: Math.max(0, now - frame.startedAt),
    input: {
      x: details.input.x, y: details.input.y, heldKeys: [...state.keys],
      heldPointers: [...state.pointers.entries()].map(([pointerId, direction]) => ({ pointerId, direction })),
      joystick: { x: state.joystick.x, y: state.joystick.y }, movementEnabled: details.movementEnabled
    },
    player: { x: state.x, y: state.y, deltaX: state.x - details.previousX, deltaY: state.y - details.previousY },
    timings: { ...frame.timings }, visionPhases: { ...frame.visionPhases },
    counters: { ...perfCounters },
    jsHeapBytes: performance.memory && Number.isFinite(performance.memory.usedJSHeapSize)
      ? performance.memory.usedJSHeapSize : null
  };
  perfCurrentFrame = null;
  perfRingPush(perfFrameRing, record);
  perfRingTrim(perfFrameRing, now - PERF_RECORD_WINDOW_MS);
  perfRingTrim(perfInputRing, now - PERF_RECORD_WINDOW_MS);
}
function perfRecordInputEvent(type, details = {}) {
  if (!PERF_ENABLED) return;
  const timestampMs = performance.now();
  perfRingPush(perfInputRing, {
    timestampMs, wallTime: perfWallTime(timestampMs), type, ...details,
    heldKeys: [...state.keys], heldPointerCount: state.pointers.size,
    joystick: { x: state.joystick.x, y: state.joystick.y }
  });
  perfRingTrim(perfInputRing, timestampMs - PERF_RECORD_WINDOW_MS);
}

function perfGetFrameStats() {
  const sortedFrames = [...perfFrameSamples].sort((a, b) => a - b);
  const sampleCount = sortedFrames.length;
  const averageMs = sampleCount
    ? sortedFrames.reduce((sum, value) => sum + value, 0) / sampleCount
    : 0;
  // Nearest-rank percentile: rank = ceil(p * n), converted to a zero-based index.
  const p95Ms = sampleCount
    ? sortedFrames[Math.max(0, Math.ceil(sampleCount * 0.95) - 1)]
    : 0;
  return {
    sampleCount,
    averageMs,
    p95Ms,
    maxMs: sampleCount ? sortedFrames[sampleCount - 1] : 0
  };
}

function perfRender(timestamp) {
  if (!perfPanel) return;
  if (perfLastPaint === null) {
    perfLastPaint = timestamp;
    return;
  }
  if (timestamp - perfLastPaint < 500) return;
  perfLastPaint = timestamp;
  const frameStats = perfGetFrameStats();
  const averageFrame = frameStats.averageMs;
  const p95Frame = frameStats.p95Ms;
  const lines = [
    "PERFORMANCE MONITOR",
    "FPS(avg): " + (averageFrame ? (1000 / averageFrame).toFixed(1) : "--"),
    "Frame avg / P95: " + averageFrame.toFixed(2) + " / " + p95Frame.toFixed(2) + " ms",
    "Frame samples: " + frameStats.sampleCount,
    "Recorded frames / input events: " + perfFrameRing.count + " / " + perfInputRing.count,
    "Recorder window: 120 seconds (memory only until export)"
  ];
  for (const name of ["updateScene", "drawVision", "movePlayer", "collides", "saveProgress"]) {
    const metric = perfDurations[name];
    lines.push(metric && metric.calls > 0
      ? name + ": avg " + (metric.total / metric.calls).toFixed(3) + " / max " + metric.max.toFixed(3) + " ms (" + metric.calls + ")"
      : name + ": --");
    if (metric && metric.calls > 0) {
      perfLastTimings[name] = {
        averageMs: metric.total / metric.calls, maxMs: metric.max, calls: metric.calls
      };
    }
    if (metric) {
      metric.total = 0;
      metric.max = 0;
      metric.calls = 0;
    }
  }
  const heap = performance.memory && performance.memory.usedJSHeapSize;
  lines.push("Vision cache hits: " + perfCounters.visionCacheHits);
  lines.push("Vision geometry builds / cache hits: " +
    perfCounters.visionGeometryBuilds + " / " + perfCounters.visionGeometryCacheHits);
  lines.push("Vision rays / DPR: " + perfCounters.lastRayCount + " / " + (window.devicePixelRatio || 1));
  lines.push("Occluders / vertices: " + perfCounters.lastObstacleCount + " / " + perfCounters.lastVertexCount);
  lines.push("Ray AABB / polygon checks: " + perfCounters.lastRayAabbChecks + " / " + perfCounters.lastRayPolygonChecks);
  lines.push("Shadow polygons: " + perfCounters.lastShadowPolygonCount);
  lines.push("Vision phases (avg / max ms):");
  for (const name of ["geometry", "raycast", "mask-feather", "shadow-projection", "shadow-composite"]) {
    const metric = perfVisionPhases[name];
    lines.push("  " + name + ": " + (metric && metric.calls > 0 ? (metric.total / metric.calls).toFixed(3) + " / " + metric.max.toFixed(3) : "--"));
    if (metric && metric.calls > 0) {
      perfLastVisionPhases[name] = {
        averageMs: metric.total / metric.calls, maxMs: metric.max, calls: metric.calls
      };
    }
    if (metric) {
      metric.total = 0;
      metric.max = 0;
      metric.calls = 0;
    }
  }
  lines.push("JS heap: " + (heap ? (heap / 1048576).toFixed(1) + " MB" : "not exposed"));
  perfCounters.visionCacheHits = 0;
  perfPanel.textContent = lines.join("\n");
}

function perfClearRecords() {
  perfRingClear(perfFrameRing); perfRingClear(perfInputRing);
  perfFrameSamples.length = 0; perfPreviousFrame = 0;
}
const PERF_GITHUB_REPO = "Isekaitw/the-unwritten-world";
const PERF_GITHUB_BRANCH = "main";
const PERF_GITHUB_CLIENT_ID_KEY = "uw-perf-github-client-id";
const PERF_GITHUB_ACCESS_TOKEN_KEY = "uw-perf-github-access-token";
const PERF_GITHUB_REFRESH_TOKEN_KEY = "uw-perf-github-refresh-token";
const PERF_GITHUB_ACCESS_EXPIRY_KEY = "uw-perf-github-access-expiry";
const PERF_GITHUB_REFRESH_EXPIRY_KEY = "uw-perf-github-refresh-expiry";

function perfGithubStatus(message, isError = false) {
  if (!perfGithubStatusNode) return;
  perfGithubStatusNode.textContent = message;
  perfGithubStatusNode.style.color = isError ? "#ffb7a9" : "#cce8dc";
}
function perfGithubRefreshControls() {
  const hasToken = Boolean(localStorage.getItem(PERF_GITHUB_ACCESS_TOKEN_KEY) ||
    localStorage.getItem(PERF_GITHUB_REFRESH_TOKEN_KEY));
  if (perfGithubUploadButton) perfGithubUploadButton.disabled = !hasToken;
  if (perfGithubDisconnectButton) perfGithubDisconnectButton.disabled = !hasToken;
  if (perfGithubClientIdInput && !perfGithubClientIdInput.value) {
    perfGithubClientIdInput.value = localStorage.getItem(PERF_GITHUB_CLIENT_ID_KEY) || "";
  }
  if (hasToken && perfGithubStatusNode && !perfGithubStatusNode.textContent) {
    perfGithubStatus("GitHub 已授權；上傳時會自動更新短效憑證。");
  }
}
function perfBase64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
function perfBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function perfGithubStartAuthorization() {
  const clientId = perfGithubClientIdInput?.value.trim();
  if (!clientId) {
    perfGithubStatus("請先填入 GitHub App 的 Client ID。", true);
    return;
  }
  if (!window.crypto?.subtle || !window.crypto?.getRandomValues) {
    perfGithubStatus("目前瀏覽器不支援安全授權所需的加密功能。", true);
    return;
  }
  try {
    localStorage.setItem(PERF_GITHUB_CLIENT_ID_KEY, clientId);
    const randomBytes = new Uint8Array(32);
    crypto.getRandomValues(randomBytes);
    const verifier = perfBase64Url(randomBytes);
    const stateBytes = new Uint8Array(24);
    crypto.getRandomValues(stateBytes);
    const oauthState = perfBase64Url(stateBytes);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = perfBase64Url(new Uint8Array(digest));
    const redirectUri = window.location.origin + window.location.pathname;
    sessionStorage.setItem("uw-perf-github-return-to-perf", "1");
    sessionStorage.setItem("uw-perf-github-code-verifier", verifier);
    sessionStorage.setItem("uw-perf-github-oauth-state", oauthState);
    sessionStorage.setItem("uw-perf-github-redirect-uri", redirectUri);
    const authorizationUrl = new URL("https://github.com/login/oauth/authorize");
    authorizationUrl.searchParams.set("client_id", clientId);
    authorizationUrl.searchParams.set("redirect_uri", redirectUri);
    authorizationUrl.searchParams.set("state", oauthState);
    authorizationUrl.searchParams.set("scope", "offline_access");
    authorizationUrl.searchParams.set("code_challenge", challenge);
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    perfGithubStatus("正在前往 GitHub 授權頁面……");
    window.location.assign(authorizationUrl.href);
  } catch (error) {
    perfGithubStatus("無法啟動 GitHub 授權：" + error.message, true);
  }
}
async function perfGithubHandleAuthorizationCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const oauthError = params.get("error");
  if (!code && !oauthError) return false;
  const cleanUrl = new URL(window.location.href);
  for (const key of ["code", "state", "error", "error_description"]) cleanUrl.searchParams.delete(key);
  history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  if (oauthError) {
    sessionStorage.removeItem("uw-perf-github-return-to-perf");
    perfGithubStatus("GitHub 授權未完成：" + (params.get("error_description") || oauthError), true);
    return true;
  }
  const clientId = localStorage.getItem(PERF_GITHUB_CLIENT_ID_KEY);
  const expectedState = sessionStorage.getItem("uw-perf-github-oauth-state");
  const returnedState = params.get("state");
  const verifier = sessionStorage.getItem("uw-perf-github-code-verifier");
  const redirectUri = sessionStorage.getItem("uw-perf-github-redirect-uri");
  sessionStorage.removeItem("uw-perf-github-return-to-perf");
  sessionStorage.removeItem("uw-perf-github-oauth-state");
  sessionStorage.removeItem("uw-perf-github-code-verifier");
  sessionStorage.removeItem("uw-perf-github-redirect-uri");
  if (!clientId || !expectedState || returnedState !== expectedState || !verifier || !redirectUri) {
    perfGithubStatus("授權驗證資料不完整或 state 不符。請重新連結 GitHub。", true);
    return true;
  }
  try {
    perfGithubStatus("正在完成 GitHub 授權……");
    const body = new URLSearchParams({
      client_id: clientId, code, redirect_uri: redirectUri, code_verifier: verifier
    });
    const response = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const token = await response.json();
    if (!response.ok || !token.access_token) {
      throw new Error(token.error_description || token.error || "GitHub 沒有回傳有效授權憑證");
    }
    localStorage.setItem(PERF_GITHUB_ACCESS_TOKEN_KEY, token.access_token);
    if (token.refresh_token) localStorage.setItem(PERF_GITHUB_REFRESH_TOKEN_KEY, token.refresh_token);
    if (token.expires_in) localStorage.setItem(PERF_GITHUB_ACCESS_EXPIRY_KEY, String(Date.now() + token.expires_in * 1000));
    if (token.refresh_token_expires_in) {
      localStorage.setItem(PERF_GITHUB_REFRESH_EXPIRY_KEY, String(Date.now() + token.refresh_token_expires_in * 1000));
    }
    perfGithubRefreshControls();
    perfGithubStatus("GitHub 已授權。效能紀錄只會寫入 " + PERF_GITHUB_REPO + "/performance-logs/。");
  } catch (error) {
    perfGithubStatus("GitHub 授權失敗：" + error.message, true);
  }
  return true;
}
async function perfGithubAccessToken() {
  const clientId = localStorage.getItem(PERF_GITHUB_CLIENT_ID_KEY);
  const accessToken = localStorage.getItem(PERF_GITHUB_ACCESS_TOKEN_KEY);
  const accessExpiry = Number(localStorage.getItem(PERF_GITHUB_ACCESS_EXPIRY_KEY) || 0);
  if (accessToken && (!accessExpiry || Date.now() < accessExpiry - 60000)) return accessToken;
  const refreshToken = localStorage.getItem(PERF_GITHUB_REFRESH_TOKEN_KEY);
  const refreshExpiry = Number(localStorage.getItem(PERF_GITHUB_REFRESH_EXPIRY_KEY) || 0);
  if (!clientId || !refreshToken || (refreshExpiry && Date.now() >= refreshExpiry)) {
    throw new Error("GitHub 授權已到期，請重新連結 GitHub。");
  }
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken })
  });
  const token = await response.json();
  if (!response.ok || !token.access_token) {
    throw new Error(token.error_description || token.error || "更新 GitHub 授權失敗，請重新連結。");
  }
  localStorage.setItem(PERF_GITHUB_ACCESS_TOKEN_KEY, token.access_token);
  if (token.refresh_token) localStorage.setItem(PERF_GITHUB_REFRESH_TOKEN_KEY, token.refresh_token);
  if (token.expires_in) localStorage.setItem(PERF_GITHUB_ACCESS_EXPIRY_KEY, String(Date.now() + token.expires_in * 1000));
  if (token.refresh_token_expires_in) {
    localStorage.setItem(PERF_GITHUB_REFRESH_EXPIRY_KEY, String(Date.now() + token.refresh_token_expires_in * 1000));
  }
  return token.access_token;
}
async function perfGithubUploadRecords() {
  if (perfGithubUploadButton) perfGithubUploadButton.disabled = true;
  try {
    const accessToken = await perfGithubAccessToken();
    const snapshot = window.__gamePerf.snapshot();
    if (!snapshot.frames.length) throw new Error("目前沒有逐幀資料；請先開始遊戲並移動角色。");
    const exportedAt = new Date().toISOString();
    const payload = {
      format: "the-unwritten-world-performance-log", schemaVersion: 1, exportedAt,
      metadata: {
        pageUrl: window.location.href, userAgent: navigator.userAgent,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        devicePixelRatio: window.devicePixelRatio || 1,
        recordingWindowMs: PERF_RECORD_WINDOW_MS,
        maxFrameRecords: PERF_MAX_FRAME_RECORDS, maxInputEvents: PERF_MAX_INPUT_EVENTS
      },
      ...snapshot
    };
    const json = JSON.stringify(payload, null, 2);
    const stamp = exportedAt.replace(/[:.]/g, "-");
    const suffix = crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : perfBase64Url(crypto.getRandomValues(new Uint8Array(6))).slice(0, 8);
    const path = "performance-logs/game-performance-" + stamp + "-" + suffix + ".json";
    perfGithubStatus("正在將 " + snapshot.frames.length + " 幀資料上傳至 GitHub……");
    const response = await fetch(
      "https://api.github.com/repos/" + PERF_GITHUB_REPO + "/contents/" + path,
      {
        method: "PUT",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + accessToken,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28"
        },
        body: JSON.stringify({
          message: "Add performance log " + stamp,
          branch: PERF_GITHUB_BRANCH,
          content: perfBase64Utf8(json)
        })
      }
    );
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401) {
        localStorage.removeItem(PERF_GITHUB_ACCESS_TOKEN_KEY);
        localStorage.removeItem(PERF_GITHUB_REFRESH_TOKEN_KEY);
      }
      throw new Error(result.message || ("GitHub API HTTP " + response.status));
    }
    const fileUrl = result.content?.html_url ||
      ("https://github.com/" + PERF_GITHUB_REPO + "/blob/" + PERF_GITHUB_BRANCH + "/" + path);
    perfGithubStatus("上傳成功：" + snapshot.frames.length + " 幀、" +
      snapshot.inputEvents.length + " 筆輸入事件。檔案：" + path);
    if (perfGithubFileLink) {
      perfGithubFileLink.href = fileUrl;
      perfGithubFileLink.textContent = "在 GitHub 開啟這份紀錄";
      perfGithubFileLink.hidden = false;
    }
  } catch (error) {
    perfGithubStatus("上傳失敗：" + error.message, true);
  } finally {
    perfGithubRefreshControls();
  }
}
function perfGithubDisconnect() {
  for (const key of [
    PERF_GITHUB_ACCESS_TOKEN_KEY, PERF_GITHUB_REFRESH_TOKEN_KEY,
    PERF_GITHUB_ACCESS_EXPIRY_KEY, PERF_GITHUB_REFRESH_EXPIRY_KEY
  ]) localStorage.removeItem(key);
  perfGithubRefreshControls();
  perfGithubStatus("已解除本瀏覽器的 GitHub 授權資料。若要完全撤銷 App 權限，請到 GitHub 設定中移除該 App。");
}

function perfExportRecords() {
  const snapshot = window.__gamePerf.snapshot();
  const payload = {
    format: "the-unwritten-world-performance-log", schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    metadata: {
      pageUrl: window.location.href, userAgent: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      devicePixelRatio: window.devicePixelRatio || 1,
      recordingWindowMs: PERF_RECORD_WINDOW_MS,
      maxFrameRecords: PERF_MAX_FRAME_RECORDS, maxInputEvents: PERF_MAX_INPUT_EVENTS
    },
    ...snapshot
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = "game-performance-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
  link.style.display = "none"; document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  return { frameCount: snapshot.frames.length, inputEventCount: snapshot.inputEvents.length };
}
if (PERF_ENABLED) {
  perfContainer = document.createElement("section");
  perfContainer.id = "game-performance-tools";
  Object.assign(perfContainer.style, {
    position: "fixed", top: "10px", right: "10px", zIndex: "2147483647",
    width: "min(380px, calc(100vw - 20px))", maxHeight: "55vh",
    display: "flex", flexDirection: "column", gap: "6px", pointerEvents: "auto"
  });
  const actionBar = document.createElement("div");
  Object.assign(actionBar.style, {
    display: "flex", justifyContent: "flex-end", gap: "6px",
    font: "11px/1.4 ui-sans-serif, system-ui, sans-serif"
  });
  const exportButton = document.createElement("button");
  exportButton.id = "game-performance-export"; exportButton.type = "button";
  exportButton.textContent = "匯出最近 120 秒 JSON";
  Object.assign(exportButton.style, {
    border: "1px solid rgba(180,210,205,.55)", borderRadius: "6px",
    padding: "6px 9px", background: "#17332f", color: "#e6f4ef", cursor: "pointer"
  });
  exportButton.addEventListener("click", perfExportRecords);
  const clearButton = document.createElement("button");
  clearButton.id = "game-performance-clear"; clearButton.type = "button";
  clearButton.textContent = "清除";
  Object.assign(clearButton.style, {
    border: "1px solid rgba(180,210,205,.4)", borderRadius: "6px",
    padding: "6px 9px", background: "rgba(5,12,18,.92)", color: "#dcebe6", cursor: "pointer"
  });
  clearButton.addEventListener("click", perfClearRecords);
  actionBar.append(exportButton, clearButton);

  const githubTools = document.createElement("div");
  githubTools.id = "game-performance-github-tools";
  Object.assign(githubTools.style, {
    display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto",
    gap: "5px", alignItems: "center", font: "11px/1.4 ui-sans-serif, system-ui, sans-serif"
  });
  perfGithubClientIdInput = document.createElement("input");
  perfGithubClientIdInput.id = "game-performance-github-client-id";
  perfGithubClientIdInput.type = "text";
  perfGithubClientIdInput.autocomplete = "off";
  perfGithubClientIdInput.spellcheck = false;
  perfGithubClientIdInput.placeholder = "GitHub App Client ID";
  Object.assign(perfGithubClientIdInput.style, {
    minWidth: "0", boxSizing: "border-box", padding: "6px 8px",
    border: "1px solid rgba(180,210,205,.45)", borderRadius: "6px",
    background: "rgba(5,12,18,.92)", color: "#e6f4ef"
  });
  const githubConnectButton = document.createElement("button");
  githubConnectButton.id = "game-performance-github-connect";
  githubConnectButton.type = "button";
  githubConnectButton.textContent = "連結 GitHub";
  Object.assign(githubConnectButton.style, {
    border: "1px solid rgba(180,210,205,.55)", borderRadius: "6px",
    padding: "6px 8px", background: "#17332f", color: "#e6f4ef", cursor: "pointer"
  });
  githubConnectButton.addEventListener("click", perfGithubStartAuthorization);
  perfGithubUploadButton = document.createElement("button");
  perfGithubUploadButton.id = "game-performance-github-upload";
  perfGithubUploadButton.type = "button";
  perfGithubUploadButton.textContent = "上傳 JSON 至 GitHub";
  Object.assign(perfGithubUploadButton.style, {
    gridColumn: "1 / 3", border: "1px solid rgba(180,210,205,.55)",
    borderRadius: "6px", padding: "6px 8px", background: "#214a42",
    color: "#e6f4ef", cursor: "pointer"
  });
  perfGithubUploadButton.addEventListener("click", perfGithubUploadRecords);
  perfGithubDisconnectButton = document.createElement("button");
  perfGithubDisconnectButton.id = "game-performance-github-disconnect";
  perfGithubDisconnectButton.type = "button";
  perfGithubDisconnectButton.textContent = "解除";
  Object.assign(perfGithubDisconnectButton.style, {
    border: "1px solid rgba(180,210,205,.4)", borderRadius: "6px",
    padding: "6px 8px", background: "rgba(5,12,18,.92)", color: "#dcebe6", cursor: "pointer"
  });
  perfGithubDisconnectButton.addEventListener("click", perfGithubDisconnect);
  githubTools.append(perfGithubClientIdInput, githubConnectButton, perfGithubDisconnectButton, perfGithubUploadButton);
  perfGithubStatusNode = document.createElement("div");
  perfGithubStatusNode.id = "game-performance-github-status";
  perfGithubStatusNode.setAttribute("role", "status");
  perfGithubStatusNode.setAttribute("aria-live", "polite");
  Object.assign(perfGithubStatusNode.style, {
    gridColumn: "1 / -1", color: "#cce8dc", font: "11px/1.45 ui-sans-serif, system-ui, sans-serif",
    overflowWrap: "anywhere"
  });
  perfGithubFileLink = document.createElement("a");
  perfGithubFileLink.id = "game-performance-github-file-link";
  perfGithubFileLink.target = "_blank";
  perfGithubFileLink.rel = "noopener noreferrer";
  perfGithubFileLink.hidden = true;
  Object.assign(perfGithubFileLink.style, { gridColumn: "1 / -1", color: "#9ed8c4", fontSize: "11px" });
  githubTools.append(perfGithubStatusNode, perfGithubFileLink);
  perfContainer.append(githubTools);
  perfGithubRefreshControls();
  perfGithubHandleAuthorizationCallback();

  perfPanel = document.createElement("pre");
  perfPanel.id = "game-performance-monitor";
  Object.assign(perfPanel.style, {
    width: "100%", maxHeight: "48vh", overflow: "auto", boxSizing: "border-box",
    margin: "0", padding: "10px 12px", border: "1px solid rgba(180,210,205,.45)",
    borderRadius: "8px", background: "rgba(5,12,18,.88)", color: "#dcebe6",
    font: "11px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace",
    whiteSpace: "pre-wrap", pointerEvents: "auto", backdropFilter: "blur(8px)"
  });
  perfContainer.append(actionBar, perfPanel); document.body.append(perfContainer);
  updateScene = perfWrapFunction("updateScene", updateScene);
  drawVision = perfWrapFunction("drawVision", drawVision);
  movePlayer = perfWrapFunction("movePlayer", movePlayer);
  collides = perfWrapFunction("collides", collides);
  saveProgress = perfWrapFunction("saveProgress", saveProgress);
  window.__gamePerf = {
    enabled: true,
    snapshot: () => {
      const frames = perfRingValues(perfFrameRing), inputEvents = perfRingValues(perfInputRing);
      return {
        frameIntervalsMs: [...perfFrameSamples], frameStats: perfGetFrameStats(),
        counters: { ...perfCounters },
        visionPhases: Object.fromEntries(Object.entries(perfLastVisionPhases).map(([key, value]) => [key, { ...value }])),
        timings: Object.fromEntries(Object.entries(perfLastTimings).map(([key, value]) => [key, { ...value }])),
        recording: {
          windowMs: PERF_RECORD_WINDOW_MS, maxFrameRecords: PERF_MAX_FRAME_RECORDS,
          maxInputEvents: PERF_MAX_INPUT_EVENTS, frameCount: frames.length,
          inputEventCount: inputEvents.length,
          oldestFrameTimestampMs: frames[0]?.timestampMs ?? null,
          newestFrameTimestampMs: frames[frames.length - 1]?.timestampMs ?? null
        },
        frames, inputEvents
      };
    },
    clear: perfClearRecords, export: perfExportRecords
  };
}

document.querySelectorAll("[data-quest-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    const selected = tab.dataset.questTab;
    document.querySelectorAll("[data-quest-tab]").forEach((item) => {
      const active = item === tab;
      item.classList.toggle("is-selected", active);
      item.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("[data-quest-category]").forEach((panel) => {
      panel.hidden = panel.dataset.questCategory !== selected;
      panel.classList.toggle("is-selected", !panel.hidden);
    });
  });
});
let sceneDataLoadError = null;
const sceneDataReady = loadScenePackage().then((packageData) => {
  if (packageData.world.width !== WORLD.width || packageData.world.height !== WORLD.height) throw new Error("Scene world dimensions do not match the current world contract.");
  terrainRegions = packageData.terrainRegions;
  waterAreas = packageData.waterAreas;
  obstacles = packageData.obstacles;
  rebuildCollisionGrid();
  const sceneTitle = $("#scene-title");
  if (sceneTitle) sceneTitle.textContent = packageData.name;
  startButton.disabled = false;
  titleLoadStatus.hidden = true;
  return packageData;
}).catch((error) => {
  sceneDataLoadError = error;
  console.error("Scene data failed to load:", error);
  titleLoadStatus.textContent = "場景資料載入失敗，請重新整理頁面後再試。";
  titleLoadStatus.hidden = false;
  startButton.disabled = true;
  return null;
});
startButton.addEventListener("click", async () => {
  if (state.started || startButton.disabled) return;
  startButton.disabled = true;
  const packageData = await sceneDataReady;
  if (!packageData || sceneDataLoadError) return;
  startExploration();
});
respawnButton.addEventListener("click", respawnAtCheckpoint);
deathTitleButton.addEventListener("click", showTitle);
backButton.addEventListener("click", showTitle);
let panelStack = 100;
// Register every full-screen page here so opening one automatically closes
// every other page. Add future pages to this list and the same rule applies.
const overlayPanels = [
  { panel: questPanel, toggle: questToggle, stateKey: "questOpen" },
  { panel: inventoryPanel, toggle: inventoryToggle, stateKey: "inventoryOpen" },
];
function toggleOverlayPanel(panel, toggle, stateKey) {
  const shouldOpen = !state[stateKey];

  if (shouldOpen) {
    stopInput();
    if (state.marketOpen) closeMarketPanel();
    overlayPanels.forEach((item) => {
      if (item.stateKey === stateKey) return;
      state[item.stateKey] = false;
      item.panel.hidden = true;
      item.panel.removeAttribute("aria-modal");
      item.panel.removeAttribute("role");
      item.toggle.setAttribute("aria-expanded", "false");
    });
  }

  state[stateKey] = shouldOpen;
  if (stateKey === "inventoryOpen" && !shouldOpen) {
  }
  panel.hidden = !shouldOpen;
  if (shouldOpen) {
    panel.style.setProperty("--panel-z-index", String(++panelStack));
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("role", "dialog");
  } else {
    panel.removeAttribute("aria-modal");
    panel.removeAttribute("role");
  }
  toggle.setAttribute("aria-expanded", String(shouldOpen));
  saveProgress();
}
questToggle.addEventListener("click", () => toggleOverlayPanel(questPanel, questToggle, "questOpen"));
inventoryToggle.addEventListener("click", () => toggleOverlayPanel(inventoryPanel, inventoryToggle, "inventoryOpen"));
document.querySelectorAll("[data-inventory-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    inventoryFilter = button.dataset.inventoryFilter;
    document.querySelectorAll("[data-inventory-filter]").forEach((filter) => {
      const active = filter === button;
      filter.classList.toggle("is-selected", active);
      filter.setAttribute("aria-pressed", String(active));
    });
    renderInventory();
  });
});
document.addEventListener("keydown", (event) => {
  const direction = keyMap[event.key];
  const accepted = Boolean(direction && state.started && !event.repeat &&
    !state.dialogueOpen && !state.marketOpen && !state.questOpen && !state.inventoryOpen);
  perfRecordInputEvent("keydown", {
    key: event.key, direction: direction || null, repeat: Boolean(event.repeat), accepted
  });
  if (!state.started || event.repeat) return;
  if (state.marketOpen) {
    if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      closeMarketPanel();
    }
    return;
  }
  if (event.key === "t" || event.key === "T") { event.preventDefault(); toggleOverlayPanel(questPanel, questToggle, "questOpen"); return; }
  if (event.key === "e" || event.key === "E") { event.preventDefault(); toggleOverlayPanel(inventoryPanel, inventoryToggle, "inventoryOpen"); return; }
  if (event.key === "f" || event.key === "F") { event.preventDefault(); interact(); return; }
  if (direction && state.started && !state.dialogueOpen && !state.marketOpen && !state.questOpen && !state.inventoryOpen) { event.preventDefault(); state.keys.add(direction); }
});
document.addEventListener("keyup", (event) => {
  const direction = keyMap[event.key];
  if (direction) {
    const wasHeld = state.keys.has(direction);
    state.keys.delete(direction);
    perfRecordInputEvent("keyup", { key: event.key, direction, accepted: wasHeld });
  }
});
function updateJoystick(event) {
  if (event.pointerId !== joystickPointerId) return;
  const rect = joystickBase.getBoundingClientRect();
  const radius = Math.max(1, rect.width / 2 - joystickThumb.offsetWidth / 2 - 8);
  const dx = event.clientX - (rect.left + rect.width / 2), dy = event.clientY - (rect.top + rect.height / 2);
  const distance = Math.hypot(dx, dy), scale = distance > radius ? radius / distance : 1;
  const knobX = dx * scale, knobY = dy * scale;
  let x = knobX / radius, y = knobY / radius;
  if (Math.hypot(x, y) < 0.08) { x = 0; y = 0; }
  state.joystick.x = x; state.joystick.y = y;
  joystickThumb.style.transform = `translate(-50%, -50%) translate(${knobX}px, ${knobY}px)`;
}
joystickBase.addEventListener("pointerdown", (event) => {
  if (!state.started || state.dead || state.dialogueOpen || state.marketOpen || state.questOpen || state.inventoryOpen || joystickPointerId !== null) {
    perfRecordInputEvent("joystick-pointerdown", { pointerId: event.pointerId, accepted: false }); return;
  }
  event.preventDefault(); joystickPointerId = event.pointerId; joystickBase.setPointerCapture(event.pointerId);
  perfRecordInputEvent("joystick-pointerdown", { pointerId: event.pointerId, pointerType: event.pointerType, accepted: true });
  joystick.classList.add("is-active"); updateJoystick(event);
});
joystickBase.addEventListener("pointermove", updateJoystick);
function releaseJoystick(event) {
  if (event.pointerId === joystickPointerId) {
    perfRecordInputEvent("joystick-" + event.type, { pointerId: event.pointerId, accepted: true }); resetJoystick();
  }
}
joystickBase.addEventListener("pointerup", releaseJoystick);
joystickBase.addEventListener("pointercancel", releaseJoystick);
joystickBase.addEventListener("lostpointercapture", releaseJoystick);
document.querySelectorAll(".direction").forEach((button) => {
  const direction = button.dataset.direction;
  button.addEventListener("pointerdown", (event) => {
    if (!state.started || state.dialogueOpen) {
      perfRecordInputEvent("direction-pointerdown", { pointerId: event.pointerId, direction, accepted: false }); return;
    }
    event.preventDefault(); button.setPointerCapture(event.pointerId);
    state.pointers.set(event.pointerId, direction);
    perfRecordInputEvent("direction-pointerdown", { pointerId: event.pointerId, pointerType: event.pointerType, direction, accepted: true });
    button.classList.add("is-pressed");
  });
  const release = (event) => {
    const wasHeld = state.pointers.has(event.pointerId);
    state.pointers.delete(event.pointerId);
    perfRecordInputEvent("direction-" + event.type, { pointerId: event.pointerId, direction, accepted: wasHeld });
    button.classList.remove("is-pressed");
  };
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
});
window.addEventListener("blur", () => {
  perfRecordInputEvent("window-blur", { accepted: true }); stopInput(); saveProgress();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    perfRecordInputEvent("document-hidden", { accepted: true }); stopInput(); saveProgress();
  }
});
window.addEventListener("pagehide", () => {
  perfRecordInputEvent("page-hide", { accepted: true }); stopInput(); saveProgress();
});
respawnButton.addEventListener("click", respawnAtCheckpoint);
function refreshSceneViewport() {
  if (!state.started || gameScreen.hidden) return;
  lastVisionCacheKey = "";
  updateScene();
}
window.addEventListener("resize", refreshSceneViewport);
if ("ResizeObserver" in window) {
  sceneResizeObserver = new ResizeObserver(refreshSceneViewport);
  sceneResizeObserver.observe(viewport);
}

function createSaveSnapshot() {
  return {
    version: 2, x: state.x, y: state.y,
    gateOpen: state.gateOpen, secretFound: state.secretFound,
    markerInspected: state.markerInspected, gateCrossed: state.gateCrossed,
    checkpointActive: state.checkpointActive,
    inventoryCapacity, inventory: [...state.inventory], inventoryQuantities: { ...inventoryQuantities },
    walletBalance,
    stats: { ...playerStats }, dead: state.dead
  };
}
function saveProgress() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(createSaveSnapshot()));
    return true;
  } catch (error) {
    console.warn("Unable to save exploration progress:", error);
    if (statusMessage) statusMessage.textContent = "本機儲存失敗，請確認瀏覽器未限制網站儲存空間。";
    return false;
  }
}
function applySnapshot(data) {
  if (!data || !Number.isFinite(data.x) || !Number.isFinite(data.y)) return false;
  state.x = Math.max(PLAYER.width / 2, Math.min(WORLD.width - PLAYER.width / 2, data.x));
  state.y = Math.max(0, Math.min(WORLD.height - PLAYER.height, data.y));
  state.gateOpen = Boolean(data.gateOpen);
  state.secretFound = Boolean(data.secretFound);
  state.markerInspected = Boolean(data.markerInspected);
  state.gateCrossed = Boolean(data.gateCrossed);
  state.inventory = Array.isArray(data.inventory)
    ? data.inventory.filter((id, index, list) => inventoryCatalog.some((item) => item.id === id) && list.indexOf(id) === index)
    : [];
  inventoryQuantities = {};
  for (const id of state.inventory) {
    const savedQuantity = Number(data.inventoryQuantities?.[id]);
    inventoryQuantities[id] = Number.isSafeInteger(savedQuantity) && savedQuantity > 0 ? savedQuantity : 1;
  }
  inventoryCapacity = Math.min(MAX_INVENTORY_CAPACITY, Math.max(20,
    Number.isInteger(data.inventoryCapacity) ? data.inventoryCapacity : 20,
    state.inventory.length));
  walletBalance = Number.isSafeInteger(data.walletBalance) && data.walletBalance >= 0 ? data.walletBalance : 100;
  for (const key of Object.keys(playerStats)) playerStats[key] = 100;
  if (data.stats && typeof data.stats === "object") {
    for (const key of Object.keys(playerStats)) {
      const value = Number(data.stats[key]);
      if (Number.isFinite(value)) playerStats[key] = Math.max(0, Math.min(100, value));
    }
  }
  return true;
}
function saveCheckpoint() {
  try {
    const snapshot = createSaveSnapshot();
    snapshot.dead = false;
    snapshot.checkpointActive = true;
    localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(snapshot));
    return true;
  } catch (error) {
    console.warn("Unable to save checkpoint:", error);
    setStatus("存檔點寫入失敗，請確認瀏覽器允許本機儲存。");
    return false;
  }
}
function loadCheckpoint() {
  try {
    const raw = localStorage.getItem(CHECKPOINT_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (applySnapshot(data)) return data;
    }
  } catch (error) {
    console.warn("Unable to load checkpoint:", error);
  }
  // A new game always has a safe fallback checkpoint at the starting area.
  return { x: 180, y: 180, gateOpen: false, secretFound: false, markerInspected: false,
    gateCrossed: false, inventory: [], inventoryCapacity: 20, stats: { ...playerStats } };
}
function respawnAtCheckpoint() {
  const checkpoint = loadCheckpoint();
  applySnapshot(checkpoint);
  playerStats.health = 100;
  playerStats.oxygen = 100;
  state.dead = false;
  state.diving = false;
  state.dialogueOpen = false;
  state.marketOpen = false;
  state.questOpen = false;
  state.inventoryOpen = false;
  state.checkpointActive = Boolean(checkpoint.checkpointActive);
  questPanel.hidden = true;
  inventoryPanel.hidden = true;
  marketPanel.hidden = true;
  dialoguePanel.hidden = true;
  dialogueAction = null;
  questPanel.removeAttribute("aria-modal");
  questPanel.removeAttribute("role");
  inventoryPanel.removeAttribute("aria-modal");
  inventoryPanel.removeAttribute("role");
  marketPanel.removeAttribute("aria-modal");
  marketPanel.removeAttribute("role");
  questToggle.setAttribute("aria-expanded", "false");
  inventoryToggle.setAttribute("aria-expanded", "false");
  state.keys.clear();
  state.pointers.clear();
  state.lastTime = 0;
  deathPanel.hidden = true;
  dialoguePanel.hidden = true;
  $("#secret").classList.toggle("is-found", state.secretFound);
  $("#switch").classList.toggle("is-active", state.gateOpen);
  checkpointEl.classList.toggle("is-active", Boolean(checkpoint.checkpointActive));
  statusChip.lastChild.textContent = state.gateOpen ? " 機關已啟動 · 通路開啟" : " 機關未啟動";
  renderInventory();
  renderPlayerStats();
  updateWalletUI();
  updateQuestUI();
  updateScene();
  setStatus("已從最近的存檔點復活。生命與氧氣已恢復。");
  saveProgress();
  state.frame = requestAnimationFrame(tick);
}
function loadProgress() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!applySnapshot(data)) return null;
    // Overlay visibility is session UI state, not saved progress. Always enter gameplay with quests closed.
    state.questOpen = false;
    state.inventoryOpen = false;
    state.checkpointActive = Boolean(data.checkpointActive);
    return data;
  } catch (error) {
    console.warn("Unable to load exploration progress:", error);
    return null;
  }
}

try {
  if (localStorage.getItem(SAVE_KEY)) startButton.textContent = "繼續探索 ↗";
} catch (error) {
  console.warn("Unable to inspect local save:", error);
}
