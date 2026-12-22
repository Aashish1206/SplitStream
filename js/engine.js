(() => {
  const { renderer, storage } = window.AvoidTraffic;

  const ROAD_WIDTH = 200;
  const LANE_COUNT = 3;
  const LANE_WIDTH = ROAD_WIDTH / LANE_COUNT;
  const BASE_SPEED = 4;
  const MAX_SPEED = 14;
  const METERS_PER_PIXEL = 7 / ROAD_WIDTH;
  const PLAYER_WIDTH = 40;
  const PLAYER_HEIGHT = 96;
  const SPAWN_INTERVAL_MS = 1300;

  function getTrafficScrollSpeeds(roadSpeed) {
    const carScroll = Math.min(roadSpeed - 0.5, Math.max(1.2, roadSpeed * 0.58));
    const heavyScroll = Math.min(roadSpeed - 0.2, Math.max(carScroll + 1.2, roadSpeed * 0.82));
    return { carScroll, heavyScroll };
  }

  function createGameEngine({ canvas, ui, audio }) {
    const ctx = canvas.getContext("2d");
    const {
      leaderboardList,
      pauseMenu,
      pauseScore,
      pauseSpeed,
      gameOverOverlay,
      finalScore,
      finalHighScore
    } = ui;
    const { bgMusic, crashSound } = audio;

    let player = null;
    let traffic = [];
    let score = 0;
    let roadOffset = 0;
    let currentSpeed = BASE_SPEED;
    let gameOver = false;
    let paused = false;
    let playerName = "Player";
    let spawnIntervalId = null;
    let rafId = null;

    function formatSpeedKmh(speed) {
      const metersPerSecond = speed * 60 * METERS_PER_PIXEL;
      return (metersPerSecond * 3.6).toFixed(1);
    }

    function spawnTraffic() {
      if (paused || gameOver) return;
      const lane = Math.floor(Math.random() * LANE_COUNT);
      const colors = ["red", "yellow", "lime", "blue", "orange", "purple"];
      let color = colors[Math.floor(Math.random() * colors.length)];
      const vehicleTypes = ["car", "car", "car", "car", "bus", "truck"];
      const type = vehicleTypes[Math.floor(Math.random() * vehicleTypes.length)];
      let w;
      let h;
      if (type === "car") {
        w = 40;
        h = 76;
      } else if (type === "bus") {
        w = 48;
        h = 128;
        const busColors = ["yellow", "white"];
        color = busColors[Math.floor(Math.random() * busColors.length)];
      } else {
        w = 46;
        h = 145;
      }
      for (const v of traffic) {
        if (v.lane === lane && v.y < h + 40) return;
      }
      const roadSpeed = currentSpeed + 1;
      const { carScroll, heavyScroll } = getTrafficScrollSpeeds(roadSpeed);
      traffic.push({
        lane,
        y: -h - 20,
        w,
        h,
        speed: type === "car" ? carScroll : heavyScroll,
        color,
        type
      });
    }

    function update() {
      if (gameOver || paused) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      currentSpeed = Math.min(BASE_SPEED + score * 0.008, MAX_SPEED);
      const roadSpeed = currentSpeed + 1;
      roadOffset += roadSpeed;
      renderer.drawRoad(ctx, canvas.width, canvas.height, ROAD_WIDTH, LANE_COUNT, LANE_WIDTH, roadOffset);

      player.y = canvas.height - player.h - 24;
      player.targetX = (canvas.width - ROAD_WIDTH) / 2 + player.lane * LANE_WIDTH + (LANE_WIDTH - player.w) / 2;
      player.x += (player.targetX - player.x) * 0.2;
      renderer.drawPlayerCar(ctx, player.x, player.y, player.w, player.h, player.color, player.stripe);

      const { carScroll, heavyScroll } = getTrafficScrollSpeeds(roadSpeed);
      for (const car of traffic) {
        car.speed = car.type === "car" ? carScroll : heavyScroll;
        car.y += car.speed;
        car.x = (canvas.width - ROAD_WIDTH) / 2 + car.lane * LANE_WIDTH + (LANE_WIDTH - car.w) / 2;
        if (car.type === "car") renderer.drawCar(ctx, car.x, car.y, car.w, car.h, car.color);
        else if (car.type === "bus") renderer.drawBus(ctx, car.x, car.y, car.w, car.h, car.color);
        else renderer.drawTruck(ctx, car.x, car.y, car.w, car.h, car.color);

        if (
          car.x < player.x + player.w &&
          car.x + car.w > player.x &&
          car.y < player.y + player.h &&
          car.y + car.h > player.y
        ) {
          gameOver = true;
          clearInterval(spawnIntervalId);
          cancelAnimationFrame(rafId);
          if (crashSound) crashSound.play().catch(() => {});
          storage.updateLeaderboard(playerName, score);
          storage.renderLeaderboard(leaderboardList);
          if (bgMusic) bgMusic.pause();
          const lb = storage.getLeaderboard();
          const topScore = lb.length > 0 ? lb[0].score : score;
          finalScore.textContent = score;
          finalHighScore.textContent = Math.max(score, topScore);
          gameOverOverlay.classList.add("active");
          return;
        }
      }

      traffic = traffic.filter((car) => car.y < canvas.height);
      score++;
      renderer.drawHud(ctx, score, formatSpeedKmh(currentSpeed));
      rafId = requestAnimationFrame(update);
    }

    function togglePause() {
      if (gameOver) return;
      paused = !paused;
      if (paused) {
        cancelAnimationFrame(rafId);
        pauseMenu.style.display = "block";
        pauseScore.textContent = "Score: " + score;
        pauseSpeed.textContent = "Speed: " + formatSpeedKmh(currentSpeed) + " km/h";
        if (bgMusic) bgMusic.pause();
      } else {
        pauseMenu.style.display = "none";
        if (bgMusic) bgMusic.play().catch(() => {});
        rafId = requestAnimationFrame(update);
      }
    }

    function initGame({ name, color, stripeColor }) {
      clearInterval(spawnIntervalId);
      cancelAnimationFrame(rafId);
      playerName = name;
      const startY = canvas.height - 120;
      const initialX = (canvas.width - ROAD_WIDTH) / 2 + LANE_WIDTH + (LANE_WIDTH - PLAYER_WIDTH) / 2;
      player = {
        lane: 1,
        y: startY,
        w: PLAYER_WIDTH,
        h: PLAYER_HEIGHT,
        color: color || "#fbbf24",
        stripe: stripeColor || "#f8fafc",
        x: initialX,
        targetX: initialX
      };
      traffic = [];
      score = 0;
      roadOffset = 0;
      currentSpeed = BASE_SPEED;
      gameOver = false;
      paused = false;
      gameOverOverlay.classList.remove("active");
      pauseMenu.style.display = "none";
      rafId = requestAnimationFrame(update);
      spawnIntervalId = setInterval(spawnTraffic, SPAWN_INTERVAL_MS);
      if (bgMusic) {
        bgMusic.loop = true;
        bgMusic.play().catch(() => {});
      }
    }

    function moveLeft() {
      if (gameOver || paused || !player) return;
      if (player.lane > 0) player.lane--;
    }

    function moveRight() {
      if (gameOver || paused || !player) return;
      if (player.lane < LANE_COUNT - 1) player.lane++;
    }

    return {
      initGame,
      togglePause,
      moveLeft,
      moveRight,
      isGameOver: () => gameOver,
      isPaused: () => paused
    };
  }

  window.AvoidTraffic = window.AvoidTraffic || {};
  window.AvoidTraffic.engine = {
    ROAD_WIDTH,
    LANE_COUNT,
    LANE_WIDTH,
    BASE_SPEED,
    MAX_SPEED,
    METERS_PER_PIXEL,
    PLAYER_WIDTH,
    PLAYER_HEIGHT,
    SPAWN_INTERVAL_MS,
    getTrafficScrollSpeeds,
    createGameEngine
  };
})();
