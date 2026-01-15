// server/index.js
const http = require("http");
const WebSocket = require("ws");
const crypto = require("crypto");
const { createBoard, revealCascade } = require("./game");

const PORT = process.env.PORT || 3000;

const server = http.createServer(); // Servidor HTTP vacío (necesario para plataformas)
const wss = new WebSocket.Server({ server });

const PALETTE = ["red", "lime", "cyan", "magenta", "yellow", "orange", "purple", "gray"];
const rooms = [];

function createRoom(config, creatorId) {
  const ROWS = config.rows || 10;
  const COLS = config.cols || 10;
  const MINES = config.mines || 15;
  const MAX_PLAYERS = config.maxPlayers || 2;
  const NAME = config.name || `Sala-${crypto.randomUUID().slice(0,6)}`;

  return {
    id: crypto.randomUUID(),
    creatorId,
    name: NAME,
    players: [],
    board: createBoard(ROWS, COLS, MINES),
    revealed: Array.from({ length: ROWS }, () => Array(COLS).fill(false)),
    flags: Array.from({ length: ROWS }, () => Array(COLS).fill(null)), // ownerId or null
    rows: ROWS,
    cols: COLS,
    mines: MINES,
    maxPlayers: MAX_PLAYERS,
    started: false,
    finished: false
  };
}

function flagsOwnerColors(room) {
  return room.flags.map(row =>
    row.map(ownerId => {
      if (!ownerId) return null;
      const p = room.players.find(x => x.id === ownerId);
      return p ? p.color : null;
    })
  );
}

function findRoomToJoin(roomId) {
  if (roomId) return rooms.find(r => r.id === roomId);
  return rooms.find(r => !r.started && r.players.length < r.maxPlayers);
}

function sendToClient(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

function broadcastRoom(room, data) {
  room.players.forEach(p => sendToClient(p.ws, data));
}

function roomPlayersForUpdate(room) {
  return room.players.map(p => ({ id: p.id, name: p.name, color: p.color }));
}

function countAlive(room) {
  return room.players.reduce((acc, p) => acc + (p.alive ? 1 : 0), 0);
}

function checkAllMinesFlagged(room) {
  let correctFlags = 0;
  for (let r = 0; r < room.rows; r++) {
    for (let c = 0; c < room.cols; c++) {
      if (room.flags[r][c] && room.board[r][c] === "M") correctFlags++;
    }
  }
  return correctFlags === room.mines;
}

wss.on("connection", ws => {
  let currentRoom = null;
  const playerId = crypto.randomUUID();
  const fallbackColor = PALETTE[Math.floor(Math.random() * PALETTE.length)];
  console.log(`[SERVER] conn ${playerId}`);

  ws.on("message", msg => {
    let data;
    try { data = JSON.parse(msg); } catch (err) { console.warn("invalid json", err); return; }
    console.log(`[SERVER] <- ${playerId}`, data.type || data);

    if (data.type === "create") {
      const providedName = (data.playerName || "").toString().trim();
      if (!providedName) { sendToClient(ws, { type: "error", message: "Debes introducir tu nombre para crear la sala." }); return; }
      if (!data.config || !String(data.config.name || "").trim()) { sendToClient(ws, { type: "error", message: "Debes dar nombre a la sala." }); return; }

      currentRoom = createRoom(data.config, playerId);
      rooms.push(currentRoom);
      const chosenColor = data.color || fallbackColor;
      currentRoom.players.push({ id: playerId, ws, color: chosenColor, name: providedName, alive: true });
      currentRoom.creatorId = playerId;

      sendToClient(ws, {
        type: "init",
        id: playerId,
        color: chosenColor,
        playerName: providedName,
        rows: currentRoom.rows,
        cols: currentRoom.cols,
        revealed: currentRoom.revealed,
        flags: flagsOwnerColors(currentRoom),
        mines: currentRoom.mines,
        roomId: currentRoom.id,
        roomName: currentRoom.name,
        playersCount: currentRoom.players.length,
        maxPlayers: currentRoom.maxPlayers,
        started: currentRoom.started,
        isCreator: true
      });

      broadcastRoom(currentRoom, {
        type: "roomUpdate",
        roomId: currentRoom.id,
        roomName: currentRoom.name,
        playersCount: currentRoom.players.length,
        maxPlayers: currentRoom.maxPlayers,
        players: roomPlayersForUpdate(currentRoom)
      });

      console.log(`[SERVER] room created ${currentRoom.id} by ${playerId}`);
      return;
    }

    if (data.type === "join") {
      currentRoom = findRoomToJoin(data.roomId);
      if (!currentRoom) { sendToClient(ws, { type: "error", message: "No hay salas disponibles." }); return; }
      if (currentRoom.players.length >= currentRoom.maxPlayers) { sendToClient(ws, { type: "error", message: "Sala llena." }); return; }
      if (currentRoom.started && !currentRoom.finished) { sendToClient(ws, { type: "error", message: "Partida ya iniciada." }); return; }

      const requestedColor = data.color;
      const requestedName = (data.playerName || "Player").toString().trim() || "Player";
      const used = currentRoom.players.some(p => p.color === requestedColor);
      if (requestedColor && used) { sendToClient(ws, { type: "error", message: "Color ya seleccionado en la sala." }); return; }
      const assignedColor = requestedColor || fallbackColor;

      currentRoom.players.push({ id: playerId, ws, color: assignedColor, name: requestedName, alive: true });

      sendToClient(ws, {
        type: "init",
        id: playerId,
        color: assignedColor,
        playerName: requestedName,
        rows: currentRoom.rows,
        cols: currentRoom.cols,
        revealed: currentRoom.revealed,
        flags: flagsOwnerColors(currentRoom),
        mines: currentRoom.mines,
        roomId: currentRoom.id,
        roomName: currentRoom.name,
        playersCount: currentRoom.players.length,
        maxPlayers: currentRoom.maxPlayers,
        started: currentRoom.started,
        isCreator: currentRoom.creatorId === playerId
      });

      broadcastRoom(currentRoom, {
        type: "roomUpdate",
        roomId: currentRoom.id,
        roomName: currentRoom.name,
        playersCount: currentRoom.players.length,
        maxPlayers: currentRoom.maxPlayers,
        players: roomPlayersForUpdate(currentRoom)
      });

      if (!currentRoom.started && currentRoom.players.length === currentRoom.maxPlayers) {
        currentRoom.started = true;
        broadcastRoom(currentRoom, { type: "start" });
      }

      console.log(`[SERVER] player ${playerId} joined ${currentRoom.id}`);
      return;
    }

    if (data.type === "listRooms") {
      const list = rooms
        .filter(r => !r.started || (r.started && r.finished))
        .map(r => ({
          id: r.id,
          name: r.name,
          players: r.players.length,
          maxPlayers: r.maxPlayers,
          colorsUsed: r.players.map(p => p.color)
        }));
      sendToClient(ws, { type: "rooms", rooms: list });
      return;
    }

    if (data.type === "leaveRoom") {
      if (!currentRoom) return;
      currentRoom.players = currentRoom.players.filter(p => p.id !== playerId);
      for (let rr = 0; rr < currentRoom.rows; rr++) for (let cc = 0; cc < currentRoom.cols; cc++) if (currentRoom.flags[rr][cc] === playerId) currentRoom.flags[rr][cc] = null;
      broadcastRoom(currentRoom, { type: "leave", id: playerId });
      broadcastRoom(currentRoom, {
        type: "roomUpdate",
        roomId: currentRoom.id,
        roomName: currentRoom.name,
        playersCount: currentRoom.players.length,
        maxPlayers: currentRoom.maxPlayers,
        players: roomPlayersForUpdate(currentRoom)
      });
      if (currentRoom.players.length === 0) {
        const idx = rooms.indexOf(currentRoom);
        if (idx !== -1) rooms.splice(idx, 1);
      }
      currentRoom = null;
      return;
    }

    if (data.type === "reset") {
      if (!currentRoom) { sendToClient(ws, { type: "error", message: "No estás en una sala." }); return; }
      if (currentRoom.creatorId !== playerId) { sendToClient(ws, { type: "error", message: "Solo el creador puede reiniciar." }); return; }

      const ROWS = currentRoom.rows;
      const COLS = currentRoom.cols;
      const MINES = currentRoom.mines;
      currentRoom.board = createBoard(ROWS, COLS, MINES);
      currentRoom.revealed = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
      currentRoom.flags = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      currentRoom.finished = false;
      currentRoom.started = true;
      currentRoom.players.forEach(p => p.alive = true);

      broadcastRoom(currentRoom, {
        type: "reset",
        rows: ROWS,
        cols: COLS,
        revealed: currentRoom.revealed,
        flags: flagsOwnerColors(currentRoom),
        mines: currentRoom.mines
      });
      return;
    }

    if (!currentRoom || currentRoom.finished) return;
    const playerObj = currentRoom.players.find(p => p.id === playerId);
    if (!playerObj) return;

    if (data.type === "cursor") {
      broadcastRoom(currentRoom, { type: "cursor", id: playerId, x: data.x, y: data.y, color: playerObj.color });
      return;
    }

    if (!playerObj.alive) return;

    if (data.type === "reveal") {
      const { r, c } = data;
      if (r < 0 || c < 0 || r >= currentRoom.rows || c >= currentRoom.cols) return;
      if (currentRoom.revealed[r][c] || currentRoom.flags[r][c]) return;

      if (currentRoom.board[r][c] === "M") {
        currentRoom.revealed[r][c] = true;
        playerObj.alive = false;
        broadcastRoom(currentRoom, { type: "reveal", r, c, value: "M" });
        broadcastRoom(currentRoom, { type: "playerDied", id: playerId });
        const aliveCount = countAlive(currentRoom);
        if (aliveCount === 0) {
          currentRoom.finished = true;
          for (let i = 0; i < currentRoom.rows; i++) for (let j = 0; j < currentRoom.cols; j++) {
            if (currentRoom.board[i][j] === "M" && !currentRoom.revealed[i][j]) {
              currentRoom.revealed[i][j] = true;
              broadcastRoom(currentRoom, { type: "reveal", r: i, c: j, value: "M" });
            }
          }
          broadcastRoom(currentRoom, { type: "gameFinished", reason: "lost", creatorId: currentRoom.creatorId });
        }
        return;
      }

      const cells = revealCascade(currentRoom.board, currentRoom.revealed, r, c);
      cells.forEach(cell => broadcastRoom(currentRoom, { type: "reveal", r: cell.r, c: cell.c, value: cell.value }));

      if (checkAllMinesFlagged(currentRoom)) {
        currentRoom.finished = true;
        for (let i = 0; i < currentRoom.rows; i++) for (let j = 0; j < currentRoom.cols; j++) {
          if (currentRoom.board[i][j] === "M" && !currentRoom.revealed[i][j]) {
            currentRoom.revealed[i][j] = true;
            broadcastRoom(currentRoom, { type: "reveal", r: i, c: j, value: "M" });
          }
        }
        broadcastRoom(currentRoom, { type: "gameFinished", reason: "win", creatorId: currentRoom.creatorId });
      }
      return;
    }

    if (data.type === "flag") {
      const { r, c } = data;
      if (r < 0 || c < 0 || r >= currentRoom.rows || c >= currentRoom.cols) return;
      if (currentRoom.revealed[r][c]) return;

      if (!currentRoom.flags[r][c]) {
        currentRoom.flags[r][c] = playerId;
        console.log(`[SERVER] flag placed by ${playerId} at ${r},${c}`);
      } else {
        currentRoom.flags[r][c] = null;
        console.log(`[SERVER] flag removed by ${playerId} at ${r},${c}`);
      }

      const ownerIdNow = currentRoom.flags[r][c];
      const owner = ownerIdNow ? currentRoom.players.find(p => p.id === ownerIdNow) : null;
      const ownerColor = owner ? owner.color : null;

      const flagMsg = { type: "flag", r, c, value: !!ownerIdNow, ownerId: ownerIdNow, ownerColor };
      console.log("[SERVER] broadcast flag:", flagMsg);
      broadcastRoom(currentRoom, flagMsg);

      if (checkAllMinesFlagged(currentRoom)) {
        currentRoom.finished = true;
        for (let i = 0; i < currentRoom.rows; i++) for (let j = 0; j < currentRoom.cols; j++) {
          if (currentRoom.board[i][j] === "M" && !currentRoom.revealed[i][j]) {
            currentRoom.revealed[i][j] = true;
            broadcastRoom(currentRoom, { type: "reveal", r: i, c: j, value: "M" });
          }
        }
        broadcastRoom(currentRoom, { type: "gameFinished", reason: "win", creatorId: currentRoom.creatorId });
      }
      return;
    }
  });

  ws.on("close", () => {
    console.log(`[SERVER] closed ${playerId}`);
    if (!currentRoom) return;
    currentRoom.players = currentRoom.players.filter(p => p.id !== playerId);
    for (let rr = 0; rr < currentRoom.rows; rr++) for (let cc = 0; cc < currentRoom.cols; cc++) if (currentRoom.flags[rr][cc] === playerId) currentRoom.flags[rr][cc] = null;
    broadcastRoom(currentRoom, { type: "leave", id: playerId });
    broadcastRoom(currentRoom, {
      type: "roomUpdate",
      roomId: currentRoom.id,
      roomName: currentRoom.name,
      playersCount: currentRoom.players.length,
      maxPlayers: currentRoom.maxPlayers,
      players: roomPlayersForUpdate(currentRoom)
    });
    if (currentRoom.players.length === 0) {
      const idx = rooms.indexOf(currentRoom);
      if (idx !== -1) rooms.splice(idx, 1);
    }
  });
});

server.listen(PORT, () => {
  console.log("🟢 WebSocket server running on port", PORT);
});
