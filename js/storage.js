(() => {
  const STORAGE_KEY = "leaderboard";
  const MAX_LEADERBOARD_ENTRIES = 5;

  let memoryLeaderboard = [];

  function getLeaderboard() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        memoryLeaderboard = parsed;
        return parsed;
      }
    } catch (_) {}
    return memoryLeaderboard;
  }

  function saveLeaderboard(lb) {
    memoryLeaderboard = lb;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lb));
    } catch (_) {}
  }

  function updateLeaderboard(name, scoreVal) {
    let lb = [...getLeaderboard()];
    lb.push({ name, score: scoreVal });
    lb.sort((a, b) => b.score - a.score);
    lb = lb.slice(0, MAX_LEADERBOARD_ENTRIES);
    saveLeaderboard(lb);
    return lb;
  }

  function removeLeaderboardEntry(index) {
    if (!confirm("Remove this record?")) {
      return false;
    }
    const lb = [...getLeaderboard()];
    lb.splice(index, 1);
    saveLeaderboard(lb);
    return true;
  }

  function renderLeaderboard(leaderboardList) {
    if (!leaderboardList) return;
    leaderboardList.innerHTML = "";
    const lb = getLeaderboard();
    lb.forEach((entry, i) => {
      const li = document.createElement("li");
      li.textContent = `${i + 1}. ${entry.name} - ${entry.score}`;
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "❌";
      delBtn.className = "deleteBtn";
      delBtn.onclick = () => {
        if (removeLeaderboardEntry(i)) {
          renderLeaderboard(leaderboardList);
        }
      };
      li.appendChild(delBtn);
      leaderboardList.appendChild(li);
    });
  }

  window.AvoidTraffic = window.AvoidTraffic || {};
  window.AvoidTraffic.storage = {
    getLeaderboard,
    saveLeaderboard,
    updateLeaderboard,
    removeLeaderboardEntry,
    renderLeaderboard
  };
})();
