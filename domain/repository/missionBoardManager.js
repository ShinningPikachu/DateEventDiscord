let missionBoard = null;

function getBoard() {
  return missionBoard;
}

function setBoard(channelId, messageId) {
  missionBoard = { channelId, messageId };
}

function clearBoard() {
  missionBoard = null;
}

module.exports = {
  getBoard,
  setBoard,
  clearBoard,
};
