(() => {
  const { createGameEngine } = window.AvoidTraffic.engine;
  const { renderLeaderboard } = window.AvoidTraffic.storage;

  const canvas = document.getElementById("gameCanvas");
  const gameStage = document.getElementById("gameStage");
  const titleScreen = document.getElementById("titleScreen");
  const playerNameInput = document.getElementById("playerNameInput");
  const startGameBtn = document.getElementById("startGameBtn");
  const leaderboardList = document.getElementById("leaderboardList");
  const pauseBtn = document.getElementById("pauseBtn");
  const pauseMenu = document.getElementById("pauseMenu");
  const pauseScore = document.getElementById("pauseScore");
  const pauseSpeed = document.getElementById("pauseSpeed");
  const resumeBtn = document.getElementById("resumeBtn");
  const colorSelectScreen = document.getElementById("colorSelectScreen");
  const colorOptions = document.getElementById("colorOptions");
  const beginGameBtn = document.getElementById("beginGameBtn");
  const gameOverOverlay = document.getElementById("gameOverOverlay");
  const finalScore = document.getElementById("finalScore");
  const finalHighScore = document.getElementById("finalHighScore");
  const tryAgainBtn = document.getElementById("tryAgainBtn");

  let playerName = "Player";
  let playerColor = null;
  let playerStripeColor = "#f8fafc";

  let bgMusic = null;
  let crashSound = null;
  try {
    bgMusic = new Audio("https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3");
    crashSound = new Audio("https://actions.google.com/sounds/v1/impacts/crash.ogg");
  } catch (_) {}

  const engine = createGameEngine({
    canvas,
    ui: {
      leaderboardList,
      pauseMenu,
      pauseScore,
      pauseSpeed,
      gameOverOverlay,
      finalScore,
      finalHighScore
    },
    audio: {
      bgMusic,
      crashSound
    }
  });

  const colors = [
    { name: "Yellow", code: "#fbbf24" },
    { name: "Red", code: "#D2042D" },
    { name: "Blue", code: "#0077be" },
    { name: "Green", code: "#0B6623" },
    { name: "Pink", code: "#ec4899" },
    { name: "White", code: "#f8fafc" },
    { name: "Grey", code: "#9ca3af" },
    { name: "Black", code: "#1e293b" }
  ];

  colors.forEach((c) => {
    const div = document.createElement("div");
    div.className = "colorChoice";
    const box = document.createElement("div");
    box.className = "colorBox";
    box.style.background = c.code;
    const label = document.createElement("div");
    label.className = "colorLabel";
    label.textContent = c.name;
    div.appendChild(box);
    div.appendChild(label);
    div.onclick = () => {
      document.querySelectorAll(".colorChoice").forEach((el) => el.classList.remove("selected"));
      div.classList.add("selected");
      playerColor = c.code;
      beginGameBtn.disabled = false;
    };
    colorOptions.appendChild(div);
  });

  startGameBtn.addEventListener("click", () => {
    playerName = (playerNameInput.value || "").trim() || "Player";
    titleScreen.style.display = "none";
    colorSelectScreen.style.display = "block";
  });

  beginGameBtn.addEventListener("click", () => {
    const checkedStripe = document.querySelector('input[name="stripe"]:checked');
    playerStripeColor = checkedStripe ? checkedStripe.value : "#f8fafc";
    colorSelectScreen.style.display = "none";
    gameStage.classList.add("active");
    pauseBtn.style.display = "block";
    engine.initGame({
      name: playerName,
      color: playerColor,
      stripeColor: playerStripeColor
    });
  });

  pauseBtn.addEventListener("click", engine.togglePause);
  resumeBtn.addEventListener("click", engine.togglePause);
  tryAgainBtn.addEventListener("click", () => location.reload());

  document.addEventListener("keydown", (e) => {
    if (engine.isGameOver()) return;
    if (e.code === "Space") {
      engine.togglePause();
      e.preventDefault();
      return;
    }
    if (engine.isPaused()) return;
    if (e.key === "ArrowLeft") engine.moveLeft();
    if (e.key === "ArrowRight") engine.moveRight();
  });

  let touchStartX = 0;
  let touchEndX = 0;

  canvas.addEventListener(
    "touchstart",
    (e) => {
      touchStartX = e.touches[0].clientX;
      touchEndX = touchStartX;
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchmove",
    (e) => {
      e.preventDefault();
      touchEndX = e.touches[0].clientX;
    },
    { passive: false }
  );

  canvas.addEventListener("touchend", () => {
    if (engine.isGameOver() || engine.isPaused()) return;
    const diffX = touchEndX - touchStartX;
    if (Math.abs(diffX) > 20) {
      if (diffX < 0) engine.moveLeft();
      else if (diffX > 0) engine.moveRight();
    }
  });

  renderLeaderboard(leaderboardList);
})();
