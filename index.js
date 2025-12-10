const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

// ---------- CONFIG ----------

// Load full IPL 2024 players from JSON (you will fill this file)
const BASE_PLAYERS = require("./players2024_converted.json");

const TIMER_DEFAULT = 15;
const RTM_WINDOW_SECONDS = 10;
const MIN_PLAYERS_TO_START = 2;
const TEAM_START_PURSE = 120; // Cr
const MAX_FOREIGN = 8; // overseas players per team
const MAX_RTM_PER_TEAM = 2; // RTMs per team

// code -> room state
const rooms = {};

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function sanitizeRoomState(code) {
  const room = rooms[code];
  if (!room) return null;
  const { timerInterval, ...rest } = room;
  return { code, ...rest };
}

function broadcastRoom(code) {
  const state = sanitizeRoomState(code);
  if (state) {
    io.to(code).emit("room-update", state);
  }
}

// ---------- AUCTION FLOW ----------

function startNextPlayer(code) {
  const room = rooms[code];
  if (!room) return;

  room.currentBid = null;
  room.currentBidTeam = null;
  room.currentIndex += 1;
  room.phase = "idle";
  room.rtmEligibleTeamId = null;

  if (room.currentIndex >= room.playersList.length) {
    room.started = false;
    room.finished = true;
    room.currentPlayer = null;
    if (room.timerInterval) {
      clearInterval(room.timerInterval);
      room.timerInterval = null;
    }
    broadcastRoom(code);
    return;
  }

  room.currentPlayer = room.playersList[room.currentIndex];
  room.currentBid = null;
  room.currentBidTeam = null;
  room.phase = "bidding";
  room.timer = TIMER_DEFAULT;
  room.rtmEligibleTeamId = null;

  if (room.timerInterval) clearInterval(room.timerInterval);
  room.timerInterval = setInterval(function () {
    tickTimer(code);
  }, 1000);

  broadcastRoom(code);
}

function tickTimer(code) {
  const room = rooms[code];
  if (!room || !room.started) return;

  room.timer -= 1;
  if (room.timer > 0) {
    broadcastRoom(code);
    return;
  }

  if (room.phase === "bidding") {
    endBiddingPhase(code);
  } else if (room.phase === "rtm") {
    finalizeSaleAndMoveNext(code);
  }
}

function endBiddingPhase(code) {
  const room = rooms[code];
  if (!room) return;
  const player = room.currentPlayer;
  if (!player) return;

  if (room.currentBid == null || !room.currentBidTeam) {
    room.unsold.push({ player: player });
    room.phase = "idle";
    startNextPlayer(code);
    return;
  }

  const price = room.currentBid;
  const bidderTeamId = room.currentBidTeam.teamId;
  const rtmTeamId = player.prevTeam || null;

  let canUseRTM = false;
  if (
    rtmTeamId &&
    rtmTeamId !== bidderTeamId &&
    room.rtmLeft &&
    room.rtmLeft[rtmTeamId] > 0 &&
    room.teamPurses &&
    room.teamPurses[rtmTeamId] != null &&
    room.teamPurses[rtmTeamId] >= price
  ) {
    canUseRTM = true;
  }

  if (!canUseRTM) {
    finalizeSaleAndMoveNext(code);
    return;
  }

  room.phase = "rtm";
  room.timer = RTM_WINDOW_SECONDS;
  room.rtmEligibleTeamId = rtmTeamId;
  broadcastRoom(code);
}

function finalizeSaleAndMoveNext(code) {
  const room = rooms[code];
  if (!room) return;
  const player = room.currentPlayer;
  if (!player) return;

  if (room.currentBid != null && room.currentBidTeam) {
    const amount = room.currentBid;
    const teamId = room.currentBidTeam.teamId;

    const isForeign = player.country && player.country !== "India";
    let foreignCount = 0;
    room.sold.forEach(function (s) {
      if (
        s.teamId === teamId &&
        s.player.country &&
        s.player.country !== "India"
      ) {
        foreignCount += 1;
      }
    });

    if (isForeign && foreignCount >= MAX_FOREIGN) {
      room.unsold.push({ player: player, reason: "foreign-limit" });
    } else {
      room.sold.push({
        player: player,
        amount: amount,
        teamId: teamId,
        teamName: room.currentBidTeam.teamName,
      });

      if (room.teamPurses && room.teamPurses[teamId] != null) {
        room.teamPurses[teamId] = parseFloat(
          (room.teamPurses[teamId] - amount).toFixed(2)
        );
        if (room.teamPurses[teamId] < 0) room.teamPurses[teamId] = 0;
      }
    }
  } else {
    room.unsold.push({ player: player });
  }

  room.phase = "idle";
  room.rtmEligibleTeamId = null;
  startNextPlayer(code);
}

// ---------- SOCKET HANDLERS ----------

io.on("connection", function (socket) {
  console.log("Client connected:", socket.id);

  socket.on("create-room", function (data) {
    const name = data.name;
    const code = Math.random().toString(36).substring(2, 7).toUpperCase();

    rooms[code] = {
      hostId: socket.id,
      players: [{ id: socket.id, name: name, team: null }],
      started: false,
      finished: false,
      playersList: [],
      currentIndex: -1,
      currentPlayer: null,
      currentBid: null,
      currentBidTeam: null,
      timer: TIMER_DEFAULT,
      timerInterval: null,
      sold: [],
      unsold: [],
      teamPurses: {},
      rtmLeft: {},
      phase: "idle",
      rtmEligibleTeamId: null,
    };

    socket.join(code);
    socket.emit("room-created", { code: code });
    broadcastRoom(code);
  });

  socket.on("join-room", function (data) {
    let code = data.code;
    const name = data.name;
    if (!code) return;
    code = code.toUpperCase();

    const room = rooms[code];
    if (!room) {
      socket.emit("error-message", "Room not found");
      return;
    }

    if (!room.players.some(function (p) { return p.id === socket.id; })) {
      room.players.push({ id: socket.id, name: name, team: null });
      socket.join(code);
      broadcastRoom(code);
    }
  });

  socket.on("select-team", function (data) {
    let code = data.code;
    const team = data.team;
    if (!code) return;
    code = code.toUpperCase();

    const room = rooms[code];
    if (!room) return;

    const takenByOther = room.players.some(function (p) {
      return p.team === team && p.id !== socket.id;
    });
    if (takenByOther) return;

    const player = room.players.find(function (p) { return p.id === socket.id; });
    if (player) player.team = team;

    broadcastRoom(code);
  });

  socket.on("start-auction", function (data) {
    let code = data.code;
    if (!code) return;
    code = code.toUpperCase();

    const room = rooms[code];
    if (!room) return;

    if (room.hostId !== socket.id) return;
    if (room.started) return;

    const playersWithTeams = room.players.filter(function (p) {
      return !!p.team;
    });

    if (playersWithTeams.length < MIN_PLAYERS_TO_START) {
      socket.emit(
        "error-message",
        "Need at least " + MIN_PLAYERS_TO_START + " players with teams"
      );
      return;
    }

    room.playersList = shuffle(BASE_PLAYERS);
    room.currentIndex = -1;
    room.started = true;
    room.finished = false;
    room.sold = [];
    room.unsold = [];
    room.phase = "idle";
    room.rtmEligibleTeamId = null;

    room.teamPurses = {};
    room.rtmLeft = {};
    playersWithTeams.forEach(function (p) {
      room.teamPurses[p.team] = TEAM_START_PURSE;
      room.rtmLeft[p.team] = MAX_RTM_PER_TEAM;
    });

    startNextPlayer(code);
  });

  socket.on("place-base-bid", function (data) {
    let code = data.code;
    const teamId = data.teamId;
    const teamName = data.teamName;

    if (!code) return;
    code = code.toUpperCase();

    const room = rooms[code];
    if (!room || !room.started) return;
    if (room.phase !== "bidding") return;

    const player = room.currentPlayer;
    if (!player) return;

    const me = room.players.find(function (p) { return p.id === socket.id; });
    if (!me || !me.team) return;
    if (me.team !== teamId) return;

    if (room.currentBidTeam) {
      return;
    }

    const purse = room.teamPurses ? room.teamPurses[teamId] : null;
    if (purse == null) return;

    const newAmount = player.base;
    if (newAmount > purse) {
      socket.emit("error-message", "Not enough purse for this bid");
      return;
    }

    room.currentBid = newAmount;
    room.currentBidTeam = { teamId: teamId, teamName: teamName };
    room.timer = TIMER_DEFAULT;
    broadcastRoom(code);
  });

  socket.on("place-bid", function (data) {
    let code = data.code;
    const teamId = data.teamId;
    const teamName = data.teamName;
    const increment = data.increment;

    if (!code) return;
    code = code.toUpperCase();

    const room = rooms[code];
    if (!room || !room.started) return;
    if (room.phase !== "bidding") return;

    const player = room.currentPlayer;
    if (!player) return;

    const me = room.players.find(function (p) { return p.id === socket.id; });
    if (!me || !me.team) return;
    if (me.team !== teamId) return;

    if (!room.currentBidTeam) return;

    const currentHolder = room.currentBidTeam;
    if (currentHolder && currentHolder.teamId === teamId) {
      socket.emit("error-message", "Wait for another team to bid");
      return;
    }

    const purse = room.teamPurses ? room.teamPurses[teamId] : null;
    if (purse == null) return;

    const currentAmount =
      room.currentBid != null ? room.currentBid : player.base;
    const newAmount = parseFloat((currentAmount + increment).toFixed(2));

    if (newAmount > purse) {
      socket.emit("error-message", "Not enough purse for this bid");
      return;
    }

    room.currentBid = newAmount;
    room.currentBidTeam = { teamId: teamId, teamName: teamName };
    room.timer = TIMER_DEFAULT;
    broadcastRoom(code);
  });

  socket.on("use-rtm", function (data) {
    let code = data.code;
    const teamId = data.teamId;
    const teamName = data.teamName;

    if (!code) return;
    code = code.toUpperCase();

    const room = rooms[code];
    if (!room || !room.started) return;
    if (room.phase !== "rtm") return;

    const player = room.currentPlayer;
    if (!player) return;
    if (!room.currentBidTeam || room.currentBid == null) return;

    const me = room.players.find(function (p) { return p.id === socket.id; });
    if (!me || !me.team) return;
    if (me.team !== teamId) return;

    if (!player.prevTeam || player.prevTeam !== teamId) {
      socket.emit(
        "error-message",
        "Only " + (player.prevTeam || "previous team") + " can use RTM for this player"
      );
      return;
    }

    if (!room.rtmEligibleTeamId || room.rtmEligibleTeamId !== teamId) {
      socket.emit("error-message", "RTM window is not for your team");
      return;
    }

    if (!room.rtmLeft || room.rtmLeft[teamId] == null) {
      socket.emit("error-message", "No RTMs available for your team");
      return;
    }
    if (room.rtmLeft[teamId] <= 0) {
      socket.emit("error-message", "You have used all RTMs");
      return;
    }

    const purse = room.teamPurses ? room.teamPurses[teamId] : null;
    if (purse == null) return;

    const price = room.currentBid;
    if (price > purse) {
      socket.emit("error-message", "Not enough purse to use RTM");
      return;
    }

    room.rtmLeft[teamId] = room.rtmLeft[teamId] - 1;
    room.currentBidTeam = { teamId: teamId, teamName: teamName };

    finalizeSaleAndMoveNext(code);
  });

  socket.on("disconnect", function () {
    console.log("Client disconnected:", socket.id);
    Object.keys(rooms).forEach(function (code) {
      const room = rooms[code];
      const before = room.players.length;
      room.players = room.players.filter(function (p) {
        return p.id !== socket.id;
      });
      if (room.players.length !== before) {
        if (room.hostId === socket.id && room.players.length > 0) {
          room.hostId = room.players[0].id;
        }
        broadcastRoom(code);
      }
    });
  });
});

server.listen(3000, function () {
  console.log("✅ Auction server running on http://localhost:3000");
});