import { useEffect, useState } from "react";
import { io } from "socket.io-client";

const socket = io("http://localhost:3000");

// Team info: colours + (optional) logo URLs
const TEAM_INFO = {
  CSK: {
    name: "Chennai Super Kings",
    color: "#f9d423",
    logo: "https://assets.iplt20.com/IPLTeamLogos/CSK.png",
  },
  MI: {
    name: "Mumbai Indians",
    color: "#005da0",
    logo: "https://assets.iplt20.com/IPLTeamLogos/MI.png",
  },
  RCB: {
    name: "Royal Challengers Bengaluru",
    color: "#d11f3a",
    logo: "https://assets.iplt20.com/IPLTeamLogos/RCB.png",
  },
  KKR: {
    name: "Kolkata Knight Riders",
    color: "#3b1a57",
    logo: "https://assets.iplt20.com/IPLTeamLogos/KKR.png",
  },
  RR: {
    name: "Rajasthan Royals",
    color: "#ea4c89",
    logo: "https://assets.iplt20.com/IPLTeamLogos/RR.png",
  },
  DC: {
    name: "Delhi Capitals",
    color: "#004c97",
    logo: "https://assets.iplt20.com/IPLTeamLogos/DC.png",
  },
  SRH: {
    name: "Sunrisers Hyderabad",
    color: "#f97316",
    logo: "https://assets.iplt20.com/IPLTeamLogos/SRH.png",
  },
  LSG: {
    name: "Lucknow Super Giants",
    color: "#0ea5e9",
    logo: "https://assets.iplt20.com/IPLTeamLogos/LSG.png",
  },
  GT: {
    name: "Gujarat Titans",
    color: "#0f172a",
    logo: "https://assets.iplt20.com/IPLTeamLogos/GT.png",
  },
  PBKS: {
    name: "Punjab Kings",
    color: "#e11d48",
    logo: "https://assets.iplt20.com/IPLTeamLogos/PBKS.png",
  },
};

const TEAMS = Object.keys(TEAM_INFO);
const TIMER_DEFAULT = 15;
const RTM_WINDOW_SECONDS = 10;

export default function App() {
  const [socketId, setSocketId] = useState("");
  const [screen, setScreen] = useState("home"); // home | lobby | auction | finished
  const [name, setName] = useState("");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [roomState, setRoomState] = useState(null);
  const [myTeam, setMyTeam] = useState("");
  const [teamView, setTeamView] = useState("");

  useEffect(() => {
    socket.on("connect", () => setSocketId(socket.id));

    socket.on("room-created", ({ code }) => {
      setRoomCode(code);
      setScreen("lobby");
    });

    socket.on("room-update", (state) => {
      setRoomState(state);
      setRoomCode(state.code);
      if (state.finished) setScreen("finished");
      else if (state.started) setScreen("auction");
      else setScreen("lobby");
    });

    socket.on("error-message", (msg) => alert(msg));
  }, []);

  const isHost = roomState && roomState.hostId === socketId;
  const currentPlayer = roomState?.currentPlayer || null;
  const currentBid = roomState?.currentBid;
  const timer = roomState?.timer ?? 0;
  const phase = roomState?.phase || "idle"; // bidding | rtm | idle
  const rtmEligibleTeamId = roomState?.rtmEligibleTeamId || null;

  const sold = roomState?.sold || [];
  const unsold = roomState?.unsold || [];
  const players = roomState?.players || [];
  const teamPurses = roomState?.teamPurses || {};
  const rtmLeftMap = roomState?.rtmLeft || {};

  // build squads and overseas count
  const squadByTeam = {};
  const foreignCountByTeam = {};
  const spentByTeam = {};

  sold.forEach((s) => {
    const tid = s.teamId;
    if (!squadByTeam[tid]) squadByTeam[tid] = [];
    squadByTeam[tid].push({ player: s.player, amount: s.amount });
    if (!foreignCountByTeam[tid]) foreignCountByTeam[tid] = 0;
    if (s.player.country && s.player.country !== "India") {
      foreignCountByTeam[tid] += 1;
    }
    if (!spentByTeam[tid]) spentByTeam[tid] = 0;
    spentByTeam[tid] = parseFloat((spentByTeam[tid] + s.amount).toFixed(2));
  });

  const myPurse = myTeam ? teamPurses[myTeam] : null;
  const hasBidder = !!roomState?.currentBidTeam;
  const viewedSquad =
    teamView && squadByTeam[teamView] ? squadByTeam[teamView] : [];
  const isMyTurnBlocked =
    roomState?.currentBidTeam &&
    roomState.currentBidTeam.teamId === myTeam;
  const myRtmLeft = myTeam && rtmLeftMap ? rtmLeftMap[myTeam] ?? 0 : 0;

  const inRtmWindow = phase === "rtm";
  const isMyRtmAllowed =
    inRtmWindow &&
    !!currentPlayer &&
    !!currentPlayer.prevTeam &&
    currentPlayer.prevTeam === myTeam &&
    rtmEligibleTeamId === myTeam;

  // -------- actions --------

  function handleCreateRoom() {
    if (!name.trim()) return alert("Enter your name");
    socket.emit("create-room", { name: name.trim() });
  }

  function handleJoinRoom() {
    if (!name.trim()) return alert("Enter your name");
    if (!roomCodeInput.trim()) return alert("Enter room code");
    const code = roomCodeInput.trim().toUpperCase();
    socket.emit("join-room", { code, name: name.trim() });
    setRoomCode(code);
    setScreen("lobby");
  }

  function handleSelectTeam(teamId) {
    if (!roomCode) return;
    setMyTeam(teamId);
    socket.emit("select-team", { code: roomCode, team: teamId });
  }

  function handleStartAuction() {
    if (!roomCode) return;
    socket.emit("start-auction", { code: roomCode });
  }

  // first base bid (only in bidding phase)
  function handleBaseBid() {
    if (!roomCode || !myTeam || !currentPlayer) return;
    if (inRtmWindow) return;
    const base = currentPlayer.base;
    if (myPurse != null && base > myPurse) {
      alert("You don't have enough purse");
      return;
    }
    socket.emit("place-base-bid", {
      code: roomCode,
      teamId: myTeam,
      teamName: myTeam,
    });
  }

  // increment bid (only in bidding phase)
  function handleBid(increment) {
    if (!roomCode || !myTeam || !currentPlayer) return;
    if (!hasBidder || inRtmWindow) return;

    const baseForCalc =
      roomState?.currentBid != null ? roomState.currentBid : currentPlayer.base;
    const newAmount = parseFloat((baseForCalc + increment).toFixed(2));

    if (myPurse != null && newAmount > myPurse) {
      alert("You don't have enough purse for that bid");
      return;
    }

    socket.emit("place-bid", {
      code: roomCode,
      teamId: myTeam,
      teamName: myTeam,
      increment,
    });
  }

  // use RTM in RTM window
  function handleUseRTM() {
    if (!roomCode || !myTeam || !currentPlayer) return;
    if (!inRtmWindow || !hasBidder || currentBid == null) return;
    if (isMyTurnBlocked) return;
    if (!isMyRtmAllowed) {
      alert("Your team is not eligible to use RTM for this player");
      return;
    }

    if (myRtmLeft <= 0) {
      alert("You have no RTMs left");
      return;
    }

    if (myPurse != null && currentBid > myPurse) {
      alert("You don't have enough purse to use RTM");
      return;
    }

    socket.emit("use-rtm", {
      code: roomCode,
      teamId: myTeam,
      teamName: myTeam,
    });
  }

  // ---------- SCREENS ----------

  if (screen === "home") {
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <h1 style={{ marginBottom: 4 }}>IPL Mock Auction 2024</h1>
          <p style={{ opacity: 0.9, marginBottom: 16 }}>
            Create a room and play full IPL mega auction with your friends.
          </p>

          <input
            style={inputStyle}
            placeholder="Your Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />

          <div style={{ marginTop: 16 }}>
            <button style={buttonPrimary} onClick={handleCreateRoom}>
              Create Room
            </button>
          </div>

          <div style={{ marginTop: 24 }}>
            <input
              style={inputStyle}
              placeholder="Enter Room Code"
              value={roomCodeInput}
              onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
            />
            <button style={buttonSecondary} onClick={handleJoinRoom}>
              Join Room
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "lobby") {
    return (
      <div style={pageStyle}>
        <div style={cardStyleWide}>
          <h2 style={{ marginBottom: 4 }}>Room: {roomCode}</h2>
          <p style={{ marginBottom: 16 }}>Welcome, {name}</p>

          <h3>Select your franchise</h3>

          <div style={teamGridStyle}>
            {TEAMS.map((t) => {
              const takenBy = players.find((p) => p.team === t);
              const isTaken = !!takenBy && takenBy.id !== socketId;
              const isMine =
                myTeam === t || (!!takenBy && takenBy.id === socketId);
              const info = TEAM_INFO[t] || { name: t, color: "#0ea5e9" };

              return (
                <button
                  key={t}
                  style={{
                    ...teamButtonStyle,
                    borderColor: info.color,
                    background: isMine
                      ? info.color
                      : isTaken
                      ? "#1f2937"
                      : "transparent",
                    color: isMine ? "#0f172a" : "white",
                    cursor: isTaken ? "not-allowed" : "pointer",
                  }}
                  disabled={isTaken}
                  onClick={() => handleSelectTeam(t)}
                >
                  {info.logo && (
                    <img
                      src={info.logo}
                      alt={t}
                      style={{ height: 28, marginRight: 6 }}
                    />
                  )}
                  <div style={{ textAlign: "left" }}>
                    <div style={{ fontWeight: 700 }}>{t}</div>
                    <div style={{ fontSize: 11 }}>{info.name}</div>
                    {isTaken && !isMine && (
                      <div style={{ fontSize: 10, color: "#fca5a5" }}>
                        taken
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div style={{ marginTop: 16 }}>
            <h3>Players in room</h3>
            <ul style={{ listStyle: "none", padding: 0, fontSize: 14 }}>
              {players.map((p) => (
                <li key={p.id}>
                  {p.name} —{" "}
                  <strong>{p.team || "No team yet"}</strong>
                  {p.id === roomState.hostId ? " (Host)" : ""}
                  {p.id === socketId ? " (You)" : ""}
                </li>
              ))}
            </ul>
          </div>

          <div style={{ marginTop: 16, display: "flex", gap: 12 }}>
            {isHost && (
              <button style={buttonPrimary} onClick={handleStartAuction}>
                Start Auction
              </button>
            )}
            {!isHost && (
              <p style={{ fontSize: 14, marginTop: 6 }}>
                Waiting for host to start…
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (screen === "auction" && currentPlayer) {
    const phaseLabel =
      phase === "bidding"
        ? "Bidding"
        : phase === "rtm"
        ? "RTM Window"
        : "Idle";

    const myTeamInfo = myTeam ? TEAM_INFO[myTeam] : null;

    return (
      <div style={pageStyle}>
        <div style={cardStyleWide}>
          {/* top IPL style bar */}
          <div style={topBarStyle}>
            <div>
              <strong>Room:</strong> {roomCode}
              <span style={{ marginLeft: 8, fontSize: 12 }}>
                | Phase: {phaseLabel}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {myTeamInfo && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    padding: "4px 8px",
                    borderRadius: 999,
                    background: myTeamInfo.color,
                    color: "#0f172a",
                    fontSize: 12,
                  }}
                >
                  {myTeamInfo.logo && (
                    <img
                      src={myTeamInfo.logo}
                      alt={myTeam}
                      style={{ height: 20, marginRight: 4 }}
                    />
                  )}
                  <strong>{myTeam}</strong>
                </div>
              )}
              <span style={{ fontSize: 12 }}>
                {name} • Purse:{" "}
                {myPurse != null ? "₹" + myPurse.toFixed(2) + " Cr" : "-"}
                {myTeam &&
                  foreignCountByTeam[myTeam] != null &&
                  " • Overseas: " + foreignCountByTeam[myTeam]}
                {myTeam && " • RTM left: " + myRtmLeft}
              </span>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0,2fr) minmax(0,1.4fr)",
              gap: 16,
            }}
          >
            {/* LEFT: current player */}
            <div
              style={{
                border: "1px solid #1e293b",
                borderRadius: 12,
                padding: 16,
                background:
                  "linear-gradient(to bottom right,#020617,#1e3a8a)",
              }}
            >
              <h2 style={{ marginBottom: 4 }}>{currentPlayer.name}</h2>
              <p style={{ fontSize: 14, marginBottom: 4 }}>
                {currentPlayer.role || "Player"} • {currentPlayer.country}
              </p>
              <p style={{ fontSize: 14, marginBottom: 4 }}>
                Base price: ₹{currentPlayer.base.toFixed(2)} Cr
              </p>
              {currentPlayer.prevTeam && (
                <p style={{ fontSize: 13, opacity: 0.9 }}>
                  Previous team (2023): {currentPlayer.prevTeam}
                </p>
              )}

              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 14 }}>Current bid:</div>
                <div
                  style={{
                    fontSize: 30,
                    fontWeight: "bold",
                    marginTop: 4,
                    color: "#facc15",
                  }}
                >
                  {currentBid != null
                    ? "₹" + currentBid.toFixed(2) + " Cr"
                    : "No bid yet"}
                </div>
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 14,
                    color: "#cbd5f5",
                  }}
                >
                  {roomState.currentBidTeam
                    ? "By: " + roomState.currentBidTeam.teamId
                    : "No team has bid yet"}
                </div>
              </div>

              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 14 }}>
                  {inRtmWindow
                    ? "RTM time left (for " +
                      (rtmEligibleTeamId || "N/A") +
                      "):"
                    : "Time left:"}
                </div>
                <div style={{ fontSize: 32, fontWeight: "bold" }}>
                  {timer}s
                </div>
                <div
                  style={{
                    marginTop: 4,
                    height: 8,
                    background: "#1f2937",
                    borderRadius: 6,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width:
                        (timer /
                          (inRtmWindow
                            ? RTM_WINDOW_SECONDS
                            : TIMER_DEFAULT)) *
                          100 +
                        "%",
                      background: inRtmWindow ? "#f97316" : "#22c55e",
                      transition: "width 0.25s linear",
                    }}
                  />
                </div>
              </div>

              {/* Buttons */}
              <div
                style={{
                  marginTop: 16,
                  display: "flex",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <button
                  style={buttonPrimary}
                  onClick={handleBaseBid}
                  disabled={
                    !myTeam ||
                    !currentPlayer ||
                    hasBidder ||
                    inRtmWindow ||
                    (myPurse != null && currentPlayer.base > myPurse)
                  }
                >
                  Bid @ Base (₹{currentPlayer.base.toFixed(2)} Cr)
                </button>

                <button
                  style={buttonBidGreen}
                  onClick={() => handleBid(0.2)}
                  disabled={
                    !myTeam || !hasBidder || isMyTurnBlocked || inRtmWindow
                  }
                >
                  +20 Lakhs
                </button>
                <button
                  style={buttonBidBlue}
                  onClick={() => handleBid(0.5)}
                  disabled={
                    !myTeam || !hasBidder || isMyTurnBlocked || inRtmWindow
                  }
                >
                  +50 Lakhs
                </button>
                <button
                  style={buttonBidRed}
                  onClick={() => handleBid(1)}
                  disabled={
                    !myTeam || !hasBidder || isMyTurnBlocked || inRtmWindow
                  }
                >
                  +1 Cr
                </button>

                <button
                  style={{
                    ...buttonSecondary,
                    backgroundColor: "#f97316",
                    marginLeft: 0,
                  }}
                  onClick={handleUseRTM}
                  disabled={
                    !myTeam ||
                    !hasBidder ||
                    currentBid == null ||
                    !inRtmWindow ||
                    isMyTurnBlocked ||
                    myRtmLeft <= 0 ||
                    !isMyRtmAllowed ||
                    (myPurse != null && currentBid > myPurse)
                  }
                >
                  Use RTM (x{myRtmLeft})
                </button>
              </div>
            </div>

            {/* RIGHT side: sold, unsold, teams, squad */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={sideBoxStyle}>
                <h3>Sold</h3>
                {sold.length === 0 && (
                  <p style={{ fontSize: 14 }}>No players sold yet.</p>
                )}
                {sold.map((s, idx) => (
                  <div key={idx} style={sideRowStyle}>
                    {s.player.name} → {s.teamId} for ₹
                    {s.amount.toFixed(2)} Cr
                  </div>
                ))}
              </div>

              <div style={sideBoxStyle}>
                <h3>Unsold</h3>
                {unsold.length === 0 && (
                  <p style={{ fontSize: 14 }}>No unsold players yet.</p>
                )}
                {unsold.map((u, idx) => (
                  <div key={idx} style={sideRowStyle}>
                    {u.player.name}
                    {u.reason === "foreign-limit" ? " (foreign limit)" : ""}
                  </div>
                ))}
              </div>

              <div style={sideBoxStyle}>
                <h3>Teams & Purses (tap to view squad)</h3>
                {Object.keys(teamPurses).length === 0 && (
                  <p style={{ fontSize: 14 }}>
                    Purses will appear after auction starts.
                  </p>
                )}
                {Object.entries(teamPurses).map(([tid, purse]) => {
                  const info = TEAM_INFO[tid] || { name: tid, color: "#0ea5e9" };
                  return (
                    <div
                      key={tid}
                      style={{
                        ...sideRowStyle,
                        backgroundColor:
                          teamView === tid ? "#0f172a" : "transparent",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                      }}
                      onClick={() => setTeamView(tid)}
                    >
                      <div
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 999,
                          background: info.color,
                          marginRight: 6,
                        }}
                      />
                      <strong>{tid}</strong> — ₹{purse.toFixed(2)} Cr • Squad:{" "}
                      {(squadByTeam[tid] || []).length} (
                      {foreignCountByTeam[tid] || 0} overseas)
                    </div>
                  );
                })}
              </div>

              <div style={sideBoxStyle}>
                <h3>{teamView ? teamView + " Squad" : "Team Squad"}</h3>

                {!teamView && (
                  <p style={{ fontSize: 14 }}>
                    Tap a team above to see its players.
                  </p>
                )}

                {teamView && viewedSquad.length === 0 && (
                  <p style={{ fontSize: 14 }}>No players bought yet.</p>
                )}

                {teamView &&
                  viewedSquad.map((entry, idx) => (
                    <div
                      key={idx}
                      style={{
                        ...sideRowStyle,
                        cursor: "default",
                        pointerEvents: "none",
                      }}
                    >
                      {entry.player.name} ({entry.player.country}) – ₹
                      {entry.amount.toFixed(2)} Cr
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "finished") {
    return (
      <div style={pageStyle}>
        <div style={cardStyleWide}>
          <h2 style={{ marginBottom: 8 }}>Auction Finished</h2>
          <p style={{ fontSize: 14, marginBottom: 16 }}>
            Final squads and purse remaining for each franchise.
          </p>

          <div style={teamGridStyle}>
            {TEAMS.map((tid) => {
              if (teamPurses[tid] == null && !squadByTeam[tid]) return null;
              const info = TEAM_INFO[tid] || { name: tid, color: "#0ea5e9" };
              const squad = squadByTeam[tid] || [];
              const spent = spentByTeam[tid] || 0;
              const remaining =
                teamPurses[tid] != null ? teamPurses[tid] : 120 - spent;
              const overseas = foreignCountByTeam[tid] || 0;

              return (
                <div
                  key={tid}
                  style={{
                    background: "#020617",
                    borderRadius: 12,
                    padding: 10,
                    border: "1px solid " + info.color,
                    minWidth: 0,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      marginBottom: 6,
                    }}
                  >
                    {info.logo && (
                      <img
                        src={info.logo}
                        alt={tid}
                        style={{ height: 30, marginRight: 6 }}
                      />
                    )}
                    <div>
                      <div style={{ fontWeight: 700 }}>{tid}</div>
                      <div style={{ fontSize: 11 }}>{info.name}</div>
                    </div>
                  </div>
                  <div style={{ fontSize: 12, marginBottom: 4 }}>
                    Squad: {squad.length} • Overseas: {overseas}
                  </div>
                  <div style={{ fontSize: 12, marginBottom: 4 }}>
                    Spent: ₹{spent.toFixed(2)} Cr
                  </div>
                  <div style={{ fontSize: 12, marginBottom: 6 }}>
                    Remaining purse: ₹{remaining.toFixed(2)} Cr
                  </div>
                  <div
                    style={{
                      maxHeight: 140,
                      overflowY: "auto",
                      fontSize: 12,
                      borderTop: "1px solid #1e293b",
                      paddingTop: 4,
                    }}
                  >
                    {squad.length === 0 && (
                      <div>No players bought.</div>
                    )}
                    {squad.map((entry, idx) => (
                      <div key={idx}>
                        {entry.player.name} ({entry.player.country}) – ₹
                        {entry.amount.toFixed(2)} Cr
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ marginTop: 16 }}>
            <h3>Unsold Players</h3>
            <ul style={{ fontSize: 13 }}>
              {unsold.map((u, i) => (
                <li key={i}>
                  {u.player.name}
                  {u.reason === "foreign-limit" ? " (foreign limit)" : ""}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

// ---------- styles ----------

const pageStyle = {
  minHeight: "100vh",
  background: "radial-gradient(circle at top,#1d4ed8,#020617 55%)",
  padding: 12,
  display: "flex",
  justifyContent: "center",
  alignItems: "flex-start",
};

const cardStyle = {
  background: "rgba(15,23,42,0.96)",
  color: "white",
  padding: 16,
  borderRadius: 12,
  width: "100%",
  maxWidth: 520,
  boxShadow: "0 18px 40px rgba(0,0,0,0.45)",
};

const cardStyleWide = {
  ...cardStyle,
  maxWidth: 1040,
};

const inputStyle = {
  padding: 8,
  borderRadius: 8,
  border: "1px solid #64748b",
  width: "100%",
  maxWidth: 260,
};

const buttonPrimary = {
  padding: "10px 18px",
  borderRadius: 8,
  border: "none",
  background: "#22c55e",
  color: "white",
  fontWeight: "600",
  cursor: "pointer",
};

const buttonSecondary = {
  padding: "8px 12px",
  borderRadius: 8,
  border: "none",
  background: "#0ea5e9",
  color: "white",
  fontWeight: "500",
  cursor: "pointer",
  marginLeft: 8,
};

const buttonBidGreen = { ...buttonPrimary, background: "#22c55e" };
const buttonBidBlue = { ...buttonPrimary, background: "#0ea5e9" };
const buttonBidRed = { ...buttonPrimary, background: "#ef4444" };

const sideBoxStyle = {
  border: "1px solid #1e293b",
  borderRadius: 12,
  padding: 8,
  maxHeight: 150,
  overflowY: "auto",
  background: "rgba(15,23,42,0.95)",
};

const sideRowStyle = {
  fontSize: 13,
  borderBottom: "1px solid #1e293b",
  paddingBottom: 3,
  marginBottom: 3,
};

const teamGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))",
  gap: 10,
  marginTop: 10,
};

const teamButtonStyle = {
  display: "flex",
  alignItems: "center",
  padding: 8,
  borderRadius: 12,
  borderWidth: 1,
  borderStyle: "solid",
  background: "transparent",
  color: "white",
  width: "100%",
};

const topBarStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  padding: "8px 10px",
  borderRadius: 10,
  background: "rgba(15,23,42,0.9)",
  border: "1px solid #1e293b",
  marginBottom: 10,
};