/** Sample photos drawn in code, so the studio can be tried without a camera. */

export function sampleRoom(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 960;
  c.height = 720;
  const g = c.getContext("2d");
  if (!g) return c;
  const wall = g.createLinearGradient(0, 0, 960, 0);
  wall.addColorStop(0, "#efe6d6");
  wall.addColorStop(1, "#b9ad98");
  g.fillStyle = wall;
  g.fillRect(0, 0, 960, 520);
  // Window with light.
  g.fillStyle = "#2b2b2b";
  g.fillRect(560, 90, 260, 250);
  const sky = g.createLinearGradient(0, 100, 0, 330);
  sky.addColorStop(0, "#9ec4e6");
  sky.addColorStop(1, "#d8e8f3");
  g.fillStyle = sky;
  g.fillRect(572, 102, 236, 226);
  g.fillStyle = "#2b2b2b";
  g.fillRect(688, 102, 4, 226);
  // Skirting and floor boards.
  g.fillStyle = "#f4efe6";
  g.fillRect(0, 505, 960, 15);
  const floor = g.createLinearGradient(0, 520, 0, 720);
  floor.addColorStop(0, "#8a6440");
  floor.addColorStop(1, "#5d4129");
  g.fillStyle = floor;
  g.fillRect(0, 520, 960, 200);
  for (let x = 0; x < 960; x += 80) {
    g.fillStyle = "rgba(0,0,0,0.12)";
    g.fillRect(x, 520, 2, 200);
  }
  // Door, 80 cm wide: a handy known length for measuring.
  g.fillStyle = "#f6f2ea";
  g.fillRect(30, 140, 110, 365);
  g.fillStyle = "#c9b99a";
  g.fillRect(122, 330, 10, 6);
  // An old grey couch.
  g.fillStyle = "#7d7a72";
  g.fillRect(140, 330, 320, 100);
  g.fillStyle = "#6d6a63";
  g.fillRect(120, 400, 360, 140);
  g.fillStyle = "#5f5c56";
  g.fillRect(140, 430, 100, 70);
  g.fillRect(255, 430, 100, 70);
  g.fillRect(370, 430, 90, 70);
  return c;
}

export function sampleCar(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 960;
  c.height = 600;
  const g = c.getContext("2d");
  if (!g) return c;
  const sky = g.createLinearGradient(0, 0, 0, 430);
  sky.addColorStop(0, "#c3cfd9");
  sky.addColorStop(1, "#e2e7ea");
  g.fillStyle = sky;
  g.fillRect(0, 0, 960, 600);
  g.fillStyle = "#77736b";
  g.fillRect(0, 430, 960, 170);
  g.fillStyle = "rgba(0,0,0,0.35)";
  g.beginPath();
  g.ellipse(495, 470, 380, 22, 0, 0, Math.PI * 2);
  g.fill();
  const body = g.createLinearGradient(0, 220, 0, 430);
  body.addColorStop(0, "#3e6db0");
  body.addColorStop(0.35, "#9fc0ef");
  body.addColorStop(0.5, "#2d5596");
  body.addColorStop(1, "#1d3a6c");
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(120, 400);
  g.lineTo(150, 300);
  g.lineTo(300, 290);
  g.lineTo(380, 220);
  g.lineTo(620, 220);
  g.lineTo(720, 290);
  g.lineTo(850, 310);
  g.lineTo(870, 400);
  g.closePath();
  g.fill();
  g.fillStyle = "#1d2530";
  g.beginPath();
  g.moveTo(400, 232);
  g.lineTo(600, 232);
  g.lineTo(680, 288);
  g.lineTo(330, 288);
  g.closePath();
  g.fill();
  g.fillStyle = "#f0f0e6";
  g.fillRect(840, 325, 22, 14);
  for (const x of [260, 730]) {
    g.fillStyle = "#121212";
    g.beginPath();
    g.arc(x, 410, 70, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#9a9a9a";
    g.beginPath();
    g.arc(x, 410, 42, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}
