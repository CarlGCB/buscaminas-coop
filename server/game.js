function createBoard(rows, cols, mines) {
  const board = Array.from({ length: rows }, () => Array(cols).fill(0));
  let placed = 0;
  while (placed < mines) {
    const r = Math.floor(Math.random() * rows);
    const c = Math.floor(Math.random() * cols);
    if (board[r][c] !== "M") {
      board[r][c] = "M";
      placed++;
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (board[r][c] === "M") continue;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (board[r + dr]?.[c + dc] === "M") count++;
        }
      }
      board[r][c] = count;
    }
  }
  return board;
}

function revealCascade(board, revealed, r, c) {
  const rows = board.length;
  const cols = board[0].length;
  const stack = [[r, c]];
  const revealedCells = [];

  while (stack.length > 0) {
    const [cr, cc] = stack.pop();
    if (cr < 0 || cc < 0 || cr >= rows || cc >= cols) continue;
    if (revealed[cr][cc]) continue;

    revealed[cr][cc] = true;
    revealedCells.push({ r: cr, c: cc, value: board[cr][cc] });

    if (board[cr][cc] === 0) {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr !== 0 || dc !== 0) stack.push([cr + dr, cc + dc]);
        }
      }
    }
  }
  return revealedCells;
}

module.exports = { createBoard, revealCascade };
