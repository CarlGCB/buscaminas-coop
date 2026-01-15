/* docs/client.js — front (para GitHub Pages). Ajusta WS_URL para producción. */

const PALETTE = ["red", "lime", "cyan", "magenta", "yellow", "orange", "purple", "gray"];

/* --- CONFIG: pon aquí la URL pública de tu servidor Render --- */
const RENDER_WS = "wss://buscaminas-coop.onrender.com"; // <-- si tu subdominio es distinto cámbialo aquí

/* Detectar entorno: local vs producción (GitHub Pages) */
const WS_URL = (() => {
  const host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return "ws://localhost:3000";
  }
  return RENDER_WS;
})();

let socket; // declaración global del socket

/* --- resto del código (idéntico al que ya usas) --- */
/* Copio aquí todo el client.js actualizado para que lo pegues entero en docs/client.js */
const menu = document.getElementById("menu");
const createRoomScreen = document.getElementById("create-room");
const joinRoomScreen = document.getElementById("join-room");
const pickPlayerModal = document.getElementById("pick-player");
const gameScreen = document.getElementById("game-screen");
const roomsList = document.getElementById("rooms-list");

const btnCreate = document.getElementById("btn-create");
const btnJoin = document.getElementById("btn-join");
const btnCreateRoom = document.getElementById("btn-create-room");
const btnBack = document.querySelectorAll(".btn-back");
const btnLeave = document.getElementById("btn-leave");
const btnRestart = document.getElementById("btn-restart");

const roomTitle = document.getElementById("room-title");
const statusText = document.getElementById("status-text");
const minesSpan = document.getElementById("total-mines");
const flagsSpan = document.getElementById("flags-count");

const createError = document.getElementById("create-error");
const joinError = document.getElementById("join-error");
const pickError = document.getElementById("pick-error");

const creatorPalette = document.getElementById("creator-palette");
const pickerPalette = document.getElementById("picker-palette");

const creatorPlayerNameInput = document.getElementById("creator-player-name");
const pickerPlayerNameInput = document.getElementById("picker-player-name");
const pickRoomIdInput = document.getElementById("pick-room-id");

const btnPickConfirm = document.getElementById("btn-pick-confirm");
const btnPickCancel = document.getElementById("btn-pick-cancel");

const canvasWrapper = document.querySelector(".canvas-wrapper");
const canvasInner = document.querySelector(".canvas-inner");
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const playersPanel = document.getElementById("players-panel");

const CELL = 40;
let ROWS = 0;
let COLS = 0;
let revealed = [];
let flags = [];
let board = [];
let myId = null;
let cursors = {};
let colors = {}; // id -> color
let gameOver = false;
let gameStarted = false;
let lastSend = 0;

let roomIdCurrent = null;
let playersCount = 0;
let maxPlayers = 0;
let isCreator = false;
let amAlive = true;

let latestRooms = [];
let playersList = []; // lista de jugadores [{id,name,color},...]

function renderPalette(container, palette, disabledColors, selectedColor = null) {
  container.innerHTML = "";
  palette.forEach(col => {
    const el = document.createElement("div");
    el.className = "color-square";
    el.style.background = col;
    if (disabledColors && disabledColors.includes(col)) {
      el.classList.add("disabled");
    } else {
      el.addEventListener("click", () => {
        container.querySelectorAll(".color-square").forEach(s => s.classList.remove("selected"));
        el.classList.add("selected");
        container.dataset.selected = col;
      });
    }
    if (selectedColor && selectedColor === col) el.classList.add("selected");
    container.appendChild(el);
  });
}

btnCreate.addEventListener("click", () => {
  menu.classList.add("hidden");
  createRoomScreen.classList.remove("hidden");
  createError.textContent = "";
  renderPalette(creatorPalette, PALETTE, []);
});

btnJoin.addEventListener("click", () => {
  menu.classList.add("hidden");
  joinRoomScreen.classList.remove("hidden");
  joinError.textContent = "";
  requestRoomsList();
});

btnBack.forEach(btn => btn.addEventListener("click", () => {
  createRoomScreen.classList.add("hidden");
  joinRoomScreen.classList.add("hidden");
  gameScreen.classList.add("hidden");
  pickPlayerModal.classList.add("hidden");
  menu.classList.remove("hidden");
  cleanupSocket();
}));

btnLeave.addEventListener("click", () => {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "leaveRoom" }));
    try { socket.close(); } catch {}
  }
  createRoomScreen.classList.add("hidden");
  joinRoomScreen.classList.add("hidden");
  gameScreen.classList.add("hidden");
  pickPlayerModal.classList.add("hidden");
  menu.classList.remove("hidden");
  cleanupSocket();
});

btnRestart.addEventListener("click", () => {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  if (!isCreator) { alert("Solo el creador"); return; }
  socket.send(JSON.stringify({ type: "reset" }));
  btnRestart.disabled = true;
});

btnCreateRoom.addEventListener("click", () => {
  createError.textContent = "";
  const roomName = document.getElementById("input-room-name").value.trim();
  if (!roomName) { createError.textContent = "Debes introducir un nombre para la sala."; return; }
  const playerName = (creatorPlayerNameInput.value || "").toString().trim();
  if (!playerName) { createError.textContent = "Debes introducir tu nombre para crear la sala."; return; }
  const rows = parseInt(document.getElementById("input-rows").value);
  const cols = parseInt(document.getElementById("input-cols").value);
  const mines = parseInt(document.getElementById("input-mines").value);
  const maxPlayersVal = parseInt(document.getElementById("input-maxPlayers").value);
  const chosenColor = creatorPalette.dataset.selected || PALETTE[0];
  connectToServer(null, { name: roomName, rows, cols, mines, maxPlayers: maxPlayersVal }, playerName, chosenColor);
});

btnPickCancel.addEventListener("click", () => { pickPlayerModal.classList.add("hidden"); });
btnPickConfirm.addEventListener("click", () => {
  pickError.textContent = "";
  const name = (pickerPlayerNameInput.value || "").trim();
  if (!name) { pickError.textContent = "Introduce tu nombre."; return; }
  const color = pickerPalette.dataset.selected;
  if (!color) { pickError.textContent = "Selecciona un color."; return; }
  const roomId = pickRoomIdInput.value;
  connectToServer(roomId, null, name, color);
  pickPlayerModal.classList.add("hidden");
});

function requestRoomsList() {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    connectToServer();
    socket.onopen = () => socket.send(JSON.stringify({ type: "listRooms" }));
  } else {
    socket.send(JSON.stringify({ type: "listRooms" }));
  }
}

function updateRoomsList(rooms) {
  latestRooms = rooms;
  roomsList.innerHTML = "";
  if (rooms.length === 0) { roomsList.textContent = "No hay salas disponibles"; return; }
  rooms.forEach(r => {
    const li = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${r.name} - ${r.players}/${r.maxPlayers} jugadores`;
    li.appendChild(text);
    const btn = document.createElement("button");
    btn.textContent = "Unirse";
    btn.onclick = () => {
      pickRoomIdInput.value = r.id;
      document.getElementById("pick-player-title").textContent = `Únete a ${r.name}`;
      pickerPlayerNameInput.value = "";
      pickError.textContent = "";
      renderPalette(pickerPalette, PALETTE, r.colorsUsed || []);
      pickerPalette.dataset.selected = "";
      pickPlayerModal.classList.remove("hidden");
    };
    li.appendChild(btn);
    roomsList.appendChild(li);
  });
}

function connectToServer(roomId = null, config = null, playerName = null, playerColor = null) {
  cleanupSocket();
  socket = new WebSocket(WS_URL);

  socket.onopen = () => {
    console.log("[CLIENT] socket open ->", WS_URL);
    if (config) socket.send(JSON.stringify({ type: "create", config, playerName, color: playerColor }));
    else if (roomId) socket.send(JSON.stringify({ type: "join", roomId, playerName, color: playerColor }));
    else socket.send(JSON.stringify({ type: "listRooms" }));
  };

  socket.onmessage = e => {
    const data = JSON.parse(e.data);
    console.log("[CLIENT] <-", data);

    if (data.type === "rooms") updateRoomsList(data.rooms);
    if (data.type === "error") {
      console.warn("[CLIENT] server error:", data.message);
      if (!pickPlayerModal.classList.contains("hidden")) pickError.textContent = data.message;
      else if (!createRoomScreen.classList.contains("hidden")) createError.textContent = data.message;
      else joinError.textContent = data.message;
    }

    if (data.type === "init") {
      myId = data.id;
      colors[myId] = data.color;
      ROWS = data.rows; COLS = data.cols;
      revealed = data.revealed || Array.from({length: ROWS}, () => Array(COLS).fill(false));
      flags = data.flags || Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      minesSpan.textContent = data.mines;
      updateFlagsCount();

      roomIdCurrent = data.roomId || null;
      playersCount = data.playersCount || 1;
      maxPlayers = data.maxPlayers || 2;
      gameStarted = !!data.started;
      isCreator = !!data.isCreator;
      amAlive = true;
      gameOver = false;

      roomTitle.textContent = data.roomName ? `Sala: ${data.roomName}` : "Sala: --";
      updateStatus();

      canvas.width = COLS * CELL;
      canvas.height = ROWS * CELL;
      requestAnimationFrame(adjustCanvasMargins);

      createRoomScreen.classList.add("hidden");
      joinRoomScreen.classList.add("hidden");
      pickPlayerModal.classList.add("hidden");
      menu.classList.add("hidden");
      gameScreen.classList.remove("hidden");
      btnLeave.classList.remove("hidden");

      btnRestart.classList.add("muted");
      btnRestart.disabled = true;
    }

    if (data.type === "roomUpdate") {
      playersCount = data.playersCount;
      maxPlayers = data.maxPlayers;
      roomTitle.textContent = data.roomName ? `Sala: ${data.roomName}` : roomTitle.textContent;
      updateStatus();
      // update players list & palette disabled
      playersList = data.players || [];
      renderPlayersPanel();

      const pickRoomId = pickRoomIdInput.value;
      if (pickRoomId && pickRoomId === data.roomId && !pickerPalette.classList.contains("hidden")) {
        const disabled = (data.players || []).map(p => p.color);
        renderPalette(pickerPalette, PALETTE, disabled);
      }
    }

    if (data.type === "start") {
      gameStarted = true;
      statusText.classList.add("hidden");
      statusText.textContent = "";
    }

    if (data.type === "reveal") {
      revealed[data.r][data.c] = true;
      board[data.r][data.c] = data.value;
    }

    if (data.type === "flag") {
      console.log("[CLIENT] flag message:", data);
      flags[data.r] = flags[data.r] || Array(COLS).fill(null);
      let ownerColor = null;
      if (data.ownerColor) ownerColor = data.ownerColor;
      else if (data.ownerId && colors[data.ownerId]) ownerColor = colors[data.ownerId];
      flags[data.r][data.c] = data.value ? ownerColor : null;
      updateFlagsCount();
    }

    if (data.type === "cursor") {
      cursors[data.id] = { x: data.x, y: data.y };
      if (data.color) colors[data.id] = data.color;
    }

    if (data.type === "playerDied") {
      if (data.id === myId) amAlive = false;
    }

    if (data.type === "gameFinished") {
      gameOver = true;
      if (data.reason === "lost") statusText.textContent = "Partida finaliza: HAS PERDIDO";
      else if (data.reason === "win") statusText.textContent = "Partida finalizada: VICTORIA";
      else statusText.textContent = "Partida finalizada";
      statusText.classList.remove("hidden");

      btnRestart.classList.remove("muted");
      const creatorIdFromServer = data.creatorId || null;
      if (creatorIdFromServer) isCreator = (creatorIdFromServer === myId);
      btnRestart.disabled = !isCreator;
    }

    if (data.type === "leave") {
      delete cursors[data.id];
      delete colors[data.id];
    }

    if (data.type === "reset") {
      ROWS = data.rows; COLS = data.cols;
      revealed = data.revealed;
      flags = data.flags || Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      minesSpan.textContent = data.mines;
      updateFlagsCount();
      gameOver = false; gameStarted = true; amAlive = true;
      statusText.classList.add("hidden"); statusText.textContent = "";
      canvas.width = COLS * CELL; canvas.height = ROWS * CELL;
      requestAnimationFrame(adjustCanvasMargins);
      btnRestart.classList.add("muted");
      btnRestart.disabled = true;
    }
  };

  socket.onclose = () => { console.log("[CLIENT] socket closed"); };
  socket.onerror = e => { console.warn("[CLIENT] socket error", e); };
}

function updateFlagsCount() {
  let count = 0;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (flags[r]?.[c]) count++;
  flagsSpan.textContent = count;
}

function updateStatus() {
  if (gameStarted) { statusText.classList.add("hidden"); statusText.textContent = ""; return; }
  statusText.classList.remove("hidden");
  statusText.textContent = `Esperando jugadores — ${playersCount}/${maxPlayers}`;
}

canvas.addEventListener("mousemove", e => {
  if (!socket || gameOver || !gameStarted) return;
  const now = Date.now();
  if (now - lastSend < 16) return;
  lastSend = now;
  const rect = canvas.getBoundingClientRect();
  socket.send(JSON.stringify({ type: "cursor", x: e.clientX - rect.left, y: e.clientY - rect.top }));
});

canvas.addEventListener("click", e => {
  if (!socket || gameOver || !gameStarted) return;
  if (!amAlive) return;
  const rect = canvas.getBoundingClientRect();
  const r = Math.floor((e.clientY - rect.top) / CELL);
  const c = Math.floor((e.clientX - rect.left) / CELL);
  socket.send(JSON.stringify({ type: "reveal", r, c }));
});

canvas.addEventListener("contextmenu", e => {
  e.preventDefault();
  if (!socket || gameOver || !gameStarted) return;
  if (!amAlive) return;
  const rect = canvas.getBoundingClientRect();
  const r = Math.floor((e.clientY - rect.top) / CELL);
  const c = Math.floor((e.clientX - rect.left) / CELL);
  console.log("[CLIENT] send flag", r, c);
  socket.send(JSON.stringify({ type: "flag", r, c }));
});

// --- Panel de jugadores: render & toggle con Tab ---
function renderPlayersPanel() {
  if (!playersPanel) return;
  playersPanel.innerHTML = "";
  const title = document.createElement("h3");
  title.textContent = "Jugadores";
  playersPanel.appendChild(title);

  if (!playersList || playersList.length === 0) {
    const empty = document.createElement("div");
    empty.className = "player-item";
    empty.textContent = "No hay jugadores";
    playersPanel.appendChild(empty);
    return;
  }

  playersList.forEach(p => {
    const item = document.createElement("div");
    item.className = "player-item";

    const colorBox = document.createElement("div");
    colorBox.className = "player-color";
    colorBox.style.background = p.color || "transparent";

    const nameEl = document.createElement("div");
    nameEl.className = "player-name";
    nameEl.textContent = p.name + (p.id === myId ? " (Tú)" : "");

    item.appendChild(colorBox);
    item.appendChild(nameEl);
    playersPanel.appendChild(item);
  });
}

let playersPanelVisible = false;
function togglePlayersPanel(show = null) {
  // if show === null => toggle
  const prev = playersPanelVisible;
  playersPanelVisible = show === null ? !playersPanelVisible : !!show;
  if (playersPanelVisible) {
    playersPanel.classList.add("visible");
    playersPanel.classList.remove("hidden");
    playersPanel.setAttribute("aria-hidden", "false");
  } else {
    playersPanel.classList.remove("visible");
    playersPanel.classList.add("hidden");
    playersPanel.setAttribute("aria-hidden", "true");
  }
}

// handle Tab key toggle (but ignore if input/textarea focused)
window.addEventListener("keydown", (ev) => {
  if (ev.key === "Tab") {
    const active = document.activeElement;
    const tag = active && active.tagName ? active.tagName.toLowerCase() : null;
    if (tag === "input" || tag === "textarea") {
      // allow normal tab behavior (do nothing)
      return;
    }
    ev.preventDefault();
    togglePlayersPanel();
  }
});

// --- draw board (igual) ---
const numberColors = {1:"#2196f3",2:"#4caf50",3:"#f44336",4:"#0d47a1",5:"#b71c1c",6:"#009688",7:"#9c27b0",8:"#9e9e9e"};
function drawBoard() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = `${Math.max(12, Math.floor(CELL * 0.45))}px Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const x = c * CELL;
      const y = r * CELL;

      // base stroke
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#555";
      ctx.strokeRect(x, y, CELL, CELL);

      if (revealed[r]?.[c]) {
        ctx.fillStyle = board[r]?.[c] === "M" ? "#b71c1c" : "#333";
        ctx.fillRect(x, y, CELL, CELL);

        const value = board[r]?.[c];
        if (value > 0 && value !== "M") {
          ctx.fillStyle = numberColors[value];
          ctx.fillText(value, x + CELL/2, y + CELL/2);
        }

        if (value === "M") {
          ctx.fillStyle = "#fff";
          ctx.fillText("💣", x + CELL/2, y + CELL/2);
        }
      } else {
        ctx.fillStyle = "#111";
        ctx.fillRect(x, y, CELL, CELL);
      }

      // draw flag and colored border if flags[r][c] has color
      const ownerColor = flags[r]?.[c] || null;
      if (ownerColor) {
        ctx.fillStyle = "#fff";
        ctx.fillText("🚩", x + CELL/2, y + CELL/2);

        ctx.lineWidth = 4;
        ctx.strokeStyle = ownerColor;
        ctx.strokeRect(x + 2, y + 2, CELL - 4, CELL - 4);
        ctx.lineWidth = 1;
      }
    }
  }

  // draw cursors
  for (const id in cursors) {
    const c = cursors[id];
    ctx.beginPath();
    ctx.arc(c.x, c.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = colors[id] || "white";
    ctx.fill();
  }

  requestAnimationFrame(drawBoard);
}
drawBoard();

window.addEventListener('resize', () => {
  if (canvas.width > 1 && canvas.height > 1) requestAnimationFrame(adjustCanvasMargins);
});

function adjustCanvasMargins() {
  const visibleW = canvasWrapper.clientWidth;
  const visibleH = canvasWrapper.clientHeight;
  const canvasW = canvas.width;
  const canvasH = canvas.height;
  const needH = canvasW > visibleW;
  const needV = canvasH > visibleH;

  const MARGINS_SMALL = {
    top: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-top-small')?.trim() || '120px',
    bottom: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-bottom-small')?.trim() || '120px',
    left: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-left-small')?.trim() || '120px',
    right: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-right-small')?.trim() || '120px'
  };
  const MARGINS_LARGE = {
    top: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-top-large')?.trim() || '1300px',
    bottom: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-bottom-large')?.trim() || '80px',
    left: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-left-large')?.trim() || '390px',
    right: getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-right-large')?.trim() || '80px'
  };

  if (needH && needV) {
    canvasInner.style.marginTop = MARGINS_LARGE.top;
    canvasInner.style.marginBottom = MARGINS_LARGE.bottom;
    canvasInner.style.marginLeft = MARGINS_LARGE.left;
    canvasInner.style.marginRight = MARGINS_LARGE.right;
  } else {
    canvasInner.style.marginTop = MARGINS_SMALL.top;
    canvasInner.style.marginBottom = MARGINS_SMALL.bottom;
    canvasInner.style.marginLeft = MARGINS_SMALL.left;
    canvasInner.style.marginRight = MARGINS_SMALL.right;
  }
}

function cleanupSocket() {
  if (socket) { try { socket.close(); } catch {} socket = null; }
  cursors = {}; colors = {};
  gameOver = false; gameStarted = false; lastSend = 0;
  roomIdCurrent = null; playersCount = 0; maxPlayers = 0;
  isCreator = false; amAlive = true;
  statusText.classList.add("hidden"); statusText.textContent = "";
  btnLeave.classList.add("hidden");
  btnRestart.classList.add("muted"); btnRestart.disabled = true;
  canvas.width = 1; canvas.height = 1;
  canvasInner.style.marginTop = getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-top-small');
  canvasInner.style.marginBottom = getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-bottom-small');
  canvasInner.style.marginLeft = getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-left-small');
  canvasInner.style.marginRight = getComputedStyle(document.documentElement).getPropertyValue('--canvas-margin-right-small');
  playersList = [];
  renderPlayersPanel();
  togglePlayersPanel(false);
}
