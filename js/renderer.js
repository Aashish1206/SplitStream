(() => {
  function drawPlayerCar(ctx, x, y, w, h, color, stripeColor) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.fillStyle = "#0a0a0a";
    const fTyreW = w * 0.15;
    const fTyreH = h * 0.18;
    const rTyreW = w * 0.20;
    const rTyreH = h * 0.22;
    const protr = 3;
    ctx.fillRect(x - protr + 2, y + h * 0.12, fTyreW, fTyreH);
    ctx.fillRect(x + w - fTyreW + protr - 2, y + h * 0.12, fTyreW, fTyreH);
    ctx.fillRect(x - protr, y + h * 0.68, rTyreW, rTyreH);
    ctx.fillRect(x + w - rTyreW + protr, y + h * 0.68, rTyreW, rTyreH);
    ctx.shadowBlur = 0;

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.05, y + h * 0.08);
    ctx.quadraticCurveTo(x + w * 0.5, y - h * 0.02, x + w * 0.95, y + h * 0.08);
    ctx.lineTo(x + w, y + h * 0.4);
    ctx.lineTo(x + w * 0.95, y + h * 0.92);
    ctx.lineTo(x + w * 0.85, y + h);
    ctx.lineTo(x + w * 0.15, y + h);
    ctx.lineTo(x + w * 0.05, y + h * 0.92);
    ctx.lineTo(x, y + h * 0.4);
    ctx.closePath();
    ctx.fill();

    if (stripeColor) {
      ctx.fillStyle = stripeColor;
      ctx.fillRect(x + w * 0.35, y + h * 0.02, w * 0.06, h * 0.38);
      ctx.fillRect(x + w * 0.59, y + h * 0.02, w * 0.06, h * 0.38);
      ctx.fillRect(x + w * 0.35, y + h * 0.82, w * 0.06, h * 0.1);
      ctx.fillRect(x + w * 0.59, y + h * 0.82, w * 0.06, h * 0.1);
    }

    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.moveTo(x, y + h * 0.4);
    ctx.lineTo(x + w * 0.1, y + h * 0.5);
    ctx.lineTo(x + w * 0.1, y + h * 0.7);
    ctx.lineTo(x + w * 0.03, y + h * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + w, y + h * 0.4);
    ctx.lineTo(x + w * 0.9, y + h * 0.5);
    ctx.lineTo(x + w * 0.9, y + h * 0.7);
    ctx.lineTo(x + w * 0.97, y + h * 0.6);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(x + w * 0.15, y + h * 0.25);
    ctx.lineTo(x + w * 0.85, y + h * 0.25);
    ctx.lineTo(x + w * 0.75, y + h * 0.48);
    ctx.lineTo(x + w * 0.25, y + h * 0.48);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.2)";
    ctx.beginPath();
    ctx.moveTo(x + w * 0.2, y + h * 0.28);
    ctx.lineTo(x + w * 0.8, y + h * 0.28);
    ctx.lineTo(x + w * 0.7, y + h * 0.45);
    ctx.lineTo(x + w * 0.3, y + h * 0.45);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.moveTo(x + w * 0.25, y + h * 0.60);
    ctx.lineTo(x + w * 0.75, y + h * 0.60);
    ctx.lineTo(x + w * 0.65, y + h * 0.82);
    ctx.lineTo(x + w * 0.35, y + h * 0.82);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#0f172a";
    for (let i = 0; i < 4; i++) {
      const offsetY = y + h * 0.63 + i * h * 0.04;
      const shrink = i * 2.5;
      ctx.fillRect(x + w * 0.3 + shrink, offsetY, w * 0.4 - shrink * 2, h * 0.02);
    }

    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(x + w * 0.3, y + h * 0.82, w * 0.05, h * 0.1);
    ctx.fillRect(x + w * 0.65, y + h * 0.82, w * 0.05, h * 0.1);
    ctx.beginPath();
    ctx.moveTo(x - w * 0.05, y + h * 0.88);
    ctx.lineTo(x + w * 1.05, y + h * 0.88);
    ctx.lineTo(x + w * 0.95, y + h * 0.93);
    ctx.lineTo(x + w * 0.05, y + h * 0.93);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#e0f2fe";
    ctx.shadowColor = "#38bdf8";
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.1, y + h * 0.1);
    ctx.lineTo(x + w * 0.35, y + h * 0.05);
    ctx.lineTo(x + w * 0.25, y + h * 0.15);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + w * 0.9, y + h * 0.1);
    ctx.lineTo(x + w * 0.65, y + h * 0.05);
    ctx.lineTo(x + w * 0.75, y + h * 0.15);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = "#ef4444";
    ctx.fillRect(x + w * 0.15, y + h * 0.96, w * 0.25, h * 0.02);
    ctx.fillRect(x + w * 0.6, y + h * 0.96, w * 0.25, h * 0.02);
    ctx.restore();
  }

  function drawCar(ctx, x, y, w, h, color) {
    ctx.save();
    ctx.fillStyle = "#111827";
    const tyreW = w * 0.17;
    const tyreH = h * 0.23;
    const protr = 2.5;
    ctx.fillRect(x - protr, y + h * 0.1, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + protr, y + h * 0.1, tyreW, tyreH);
    ctx.fillRect(x - protr, y + h * 0.65, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + protr, y + h * 0.65, tyreW, tyreH);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(x - 2, y + h * 0.28, 2, 6);
    ctx.fillRect(x + w, y + h * 0.28, 2, 6);
    ctx.beginPath();
    ctx.roundRect(x + 5, y + h * 0.22, w - 10, h * 0.22, [4, 4, 1, 1]);
    ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.roundRect(x + 5, y + h * 0.68, w - 10, h * 0.15, [1, 1, 3, 3]);
    ctx.fill();
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(x + 4, y + 2, 5, 3);
    ctx.fillRect(x + w - 9, y + 2, 5, 3);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(x + 4, y + h - 4, 6, 3);
    ctx.fillRect(x + w - 10, y + h - 4, 6, 3);
    ctx.restore();
  }

  function drawBus(ctx, x, y, w, h, color, windowsCount = 4, radius = 7) {
    ctx.save();
    ctx.fillStyle = "#0f172a";
    const tyreW = w * 0.16;
    const tyreH = Math.max(12, h * 0.12);
    const protr = 2.5;
    ctx.fillRect(x - protr, y + 16, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + protr, y + 16, tyreW, tyreH);
    ctx.fillRect(x - protr, y + h - tyreH - 14, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + protr, y + h - tyreH - 14, tyreW, tyreH);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.roundRect(x + 4, y + 5, w - 8, h * 0.14, [4, 4, 1, 1]);
    ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(x + 6, y + h - 10, w - 12, 5);
    const winCount = parseInt(windowsCount, 10);
    const winTop = y + h * 0.23;
    const winSpan = h * 0.6;
    const winHeight = winSpan / winCount - 4;
    for (let i = 0; i < winCount; i++) {
      const curY = winTop + i * (winHeight + 4);
      ctx.fillRect(x + 2, curY, 4, winHeight);
      ctx.fillRect(x + w - 6, curY, 4, winHeight);
    }
    ctx.fillStyle = "#fffbeb";
    ctx.fillRect(x + 3, y + 2, 6, 2.5);
    ctx.fillRect(x + w - 9, y + 2, 6, 2.5);
    ctx.fillStyle = "#dc2626";
    ctx.fillRect(x + 3, y + h - 3, 5, 2.5);
    ctx.fillRect(x + w - 8, y + h - 3, 5, 2.5);
    ctx.restore();
  }

  function drawTruck(ctx, x, y, w, h, cabColor, trailerColor = "#d1d5db", cabRatio = 0.28, hitchGap = 4) {
    ctx.save();
    const cabHeight = Math.floor(h * cabRatio);
    const trailerY = y + cabHeight + hitchGap;
    const trailerHeight = h - cabHeight - hitchGap;
    ctx.fillStyle = "#090d16";
    const tyreW = w * 0.16;
    const tyreH = 14;
    ctx.fillRect(x - 3, y + 8, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + 3, y + 8, tyreW, tyreH);
    const rearY1 = y + h - tyreH * 2 - 8;
    const rearY2 = y + h - tyreH - 4;
    ctx.fillRect(x - 2, rearY1, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + 2, rearY1, tyreW, tyreH);
    ctx.fillRect(x - 2, rearY2, tyreW, tyreH);
    ctx.fillRect(x + w - tyreW + 2, rearY2, tyreW, tyreH);
    ctx.fillStyle = cabColor;
    ctx.beginPath();
    ctx.roundRect(x + 2, y, w - 4, cabHeight, 4);
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.roundRect(x + 6, y + 3, w - 12, cabHeight * 0.44, 2);
    ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(x + w * 0.36, y + cabHeight - 1, w * 0.28, hitchGap + 2);
    ctx.fillStyle = trailerColor;
    ctx.beginPath();
    ctx.roundRect(x, trailerY, w, trailerHeight, 3);
    ctx.fill();
    ctx.fillStyle = "#b91c1c";
    ctx.fillRect(x + 2, y + h - 3, 6, 2.5);
    ctx.fillRect(x + w - 8, y + h - 3, 6, 2.5);
    ctx.restore();
  }

  function drawRoad(ctx, canvasWidth, canvasHeight, roadWidth, laneCount, laneWidth, roadOffset) {
    ctx.fillStyle = "#555";
    ctx.fillRect((canvasWidth - roadWidth) / 2, 0, roadWidth, canvasHeight);
    ctx.strokeStyle = "white";
    ctx.lineWidth = 4;
    ctx.setLineDash([30, 30]);
    for (let i = 1; i < laneCount; i++) {
      const x = (canvasWidth - roadWidth) / 2 + i * laneWidth;
      ctx.beginPath();
      ctx.moveTo(x, -canvasHeight + (roadOffset % 60));
      ctx.lineTo(x, canvasHeight + (roadOffset % 60));
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function drawHud(ctx, score, speedKmh) {
    ctx.fillStyle = "white";
    ctx.font = "20px Arial";
    ctx.fillText("Score: " + score, 10, 30);
    ctx.fillText("Speed: " + speedKmh + " km/h", 10, 60);
  }

  window.AvoidTraffic = window.AvoidTraffic || {};
  window.AvoidTraffic.renderer = {
    drawPlayerCar,
    drawCar,
    drawBus,
    drawTruck,
    drawRoad,
    drawHud
  };
})();
