/**
 * Placeable products drawn in code, for pieces a shop has not photographed yet.
 * A shop's own cut-out PNG always replaces these.
 */
import type { Shape } from "./types.ts";

function shade(hex: string, f: number): string {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** A canvas with the shape drawn to fill it, transparent around it. */
export function drawShape(shape: Shape, color: string, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(8, Math.round(w));
  c.height = Math.max(8, Math.round(h));
  const g = c.getContext("2d");
  if (!g) return c;
  if (shape.startsWith("rim")) drawRim(g, shape, color, c.width, c.height);
  else if (shape === "sofa" || shape === "armchair") drawSofa(g, color, c.width, c.height, shape === "armchair");
  else if (shape === "table") drawTable(g, color, c.width, c.height);
  else if (shape === "curtain") drawCurtain(g, color, c.width, c.height);
  else {
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

function drawRim(g: CanvasRenderingContext2D, shape: Shape, color: string, w: number, h: number) {
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) / 2;
  g.save();
  g.translate(cx, cy);
  g.scale(w / Math.min(w, h), h / Math.min(w, h));
  // Tyre wall, so the rim sits in rubber.
  g.fillStyle = "#151515";
  g.beginPath();
  g.arc(0, 0, R, 0, Math.PI * 2);
  g.fill();
  const rim = R * 0.8;
  const metal = g.createRadialGradient(-rim * 0.3, -rim * 0.35, rim * 0.1, 0, 0, rim);
  metal.addColorStop(0, shade(color, 1.35));
  metal.addColorStop(0.55, color);
  metal.addColorStop(1, shade(color, 0.55));
  // Barrel / lip.
  g.fillStyle = metal;
  g.beginPath();
  g.arc(0, 0, rim, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#0b0b0c";
  g.beginPath();
  g.arc(0, 0, rim * 0.9, 0, Math.PI * 2);
  g.fill();
  // Brake disc behind the spokes.
  g.fillStyle = "#4a4b4e";
  g.beginPath();
  g.arc(0, 0, rim * 0.62, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = metal;
  g.strokeStyle = shade(color, 0.5);
  g.lineWidth = Math.max(1, rim * 0.015);
  const spokes = shape === "rim-5" ? 5 : shape === "rim-split" ? 6 : shape === "rim-multi" ? 10 : 0;
  if (shape === "rim-mesh") {
    g.save();
    g.beginPath();
    g.arc(0, 0, rim * 0.88, 0, Math.PI * 2);
    g.clip();
    g.strokeStyle = metal;
    g.lineWidth = rim * 0.05;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      g.beginPath();
      g.moveTo(Math.cos(a) * rim * 0.2, Math.sin(a) * rim * 0.2);
      g.quadraticCurveTo(Math.cos(a + 0.5) * rim * 0.6, Math.sin(a + 0.5) * rim * 0.6, Math.cos(a + 0.9) * rim, Math.sin(a + 0.9) * rim);
      g.stroke();
      g.beginPath();
      g.moveTo(Math.cos(a) * rim * 0.2, Math.sin(a) * rim * 0.2);
      g.quadraticCurveTo(Math.cos(a - 0.5) * rim * 0.6, Math.sin(a - 0.5) * rim * 0.6, Math.cos(a - 0.9) * rim, Math.sin(a - 0.9) * rim);
      g.stroke();
    }
    g.restore();
  } else {
    const spokeW = shape === "rim-multi" ? 0.07 : shape === "rim-split" ? 0.05 : 0.16;
    for (let i = 0; i < spokes; i++) {
      const base = (i / spokes) * Math.PI * 2 - Math.PI / 2;
      const angles = shape === "rim-split" ? [base - 0.09, base + 0.09] : [base];
      for (const a of angles) {
        g.save();
        g.rotate(a);
        g.beginPath();
        g.moveTo(rim * 0.2, -rim * spokeW * 0.7);
        g.lineTo(rim * 0.9, -rim * spokeW);
        g.lineTo(rim * 0.9, rim * spokeW);
        g.lineTo(rim * 0.2, rim * spokeW * 0.7);
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
      }
    }
  }
  // Hub and nuts.
  g.fillStyle = metal;
  g.beginPath();
  g.arc(0, 0, rim * 0.22, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = shade(color, 0.4);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    g.beginPath();
    g.arc(Math.cos(a) * rim * 0.13, Math.sin(a) * rim * 0.13, rim * 0.025, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function drawSofa(g: CanvasRenderingContext2D, color: string, w: number, h: number, single: boolean) {
  const r = Math.min(w, h) * 0.08;
  const arm = w * (single ? 0.17 : 0.1);
  const legH = h * 0.08;
  // Shadow on the floor.
  g.fillStyle = "rgba(0,0,0,0.25)";
  g.beginPath();
  g.ellipse(w / 2, h - legH * 0.3, w * 0.48, legH * 0.6, 0, 0, Math.PI * 2);
  g.fill();
  // Legs.
  g.fillStyle = "#2b2119";
  g.fillRect(arm * 0.4, h - legH, w * 0.03, legH);
  g.fillRect(w - arm * 0.4 - w * 0.03, h - legH, w * 0.03, legH);
  // Back.
  const back = g.createLinearGradient(0, 0, 0, h * 0.6);
  back.addColorStop(0, shade(color, 1.12));
  back.addColorStop(1, shade(color, 0.82));
  g.fillStyle = back;
  roundRect(g, arm * 0.6, 0, w - arm * 1.2, h * 0.6, r);
  g.fill();
  // Seat cushions.
  const seats = single ? 1 : 3;
  const seatW = (w - arm * 2) / seats;
  for (let i = 0; i < seats; i++) {
    const grad = g.createLinearGradient(0, h * 0.5, 0, h - legH);
    grad.addColorStop(0, shade(color, 1.05));
    grad.addColorStop(1, shade(color, 0.7));
    g.fillStyle = grad;
    roundRect(g, arm + i * seatW + 2, h * 0.5, seatW - 4, h * 0.42 - legH, r * 0.7);
    g.fill();
    // Back cushion.
    g.fillStyle = shade(color, 0.95 + (i % 2) * 0.03);
    roundRect(g, arm + i * seatW + 4, h * 0.1, seatW - 8, h * 0.42, r);
    g.fill();
  }
  // Arms.
  for (const x of [0, w - arm]) {
    const grad = g.createLinearGradient(x, 0, x + arm, 0);
    grad.addColorStop(0, shade(color, x ? 0.75 : 1.05));
    grad.addColorStop(1, shade(color, x ? 1.0 : 0.8));
    g.fillStyle = grad;
    roundRect(g, x, h * 0.32, arm, h * 0.6 - legH * 0.5, r);
    g.fill();
  }
}

function drawTable(g: CanvasRenderingContext2D, color: string, w: number, h: number) {
  const top = h * 0.16;
  g.fillStyle = "rgba(0,0,0,0.22)";
  g.beginPath();
  g.ellipse(w / 2, h - 2, w * 0.46, h * 0.05, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = shade(color, 0.7);
  const leg = w * 0.045;
  for (const x of [w * 0.06, w - w * 0.06 - leg]) g.fillRect(x, top, leg, h - top);
  const grad = g.createLinearGradient(0, 0, 0, top);
  grad.addColorStop(0, shade(color, 1.15));
  grad.addColorStop(1, shade(color, 0.85));
  g.fillStyle = grad;
  roundRect(g, 0, 0, w, top, top * 0.3);
  g.fill();
}

function drawCurtain(g: CanvasRenderingContext2D, color: string, w: number, h: number) {
  g.fillStyle = "#3b3b3b";
  g.fillRect(0, 0, w, Math.max(3, h * 0.015));
  const folds = Math.max(6, Math.round(w / 18));
  const fw = w / folds;
  for (let i = 0; i < folds; i++) {
    const grad = g.createLinearGradient(i * fw, 0, (i + 1) * fw, 0);
    grad.addColorStop(0, shade(color, 0.72));
    grad.addColorStop(0.45, shade(color, 1.12));
    grad.addColorStop(1, shade(color, 0.78));
    g.fillStyle = grad;
    g.fillRect(i * fw, h * 0.015, fw + 1, h);
  }
  const fall = g.createLinearGradient(0, 0, 0, h);
  fall.addColorStop(0, "rgba(0,0,0,0.12)");
  fall.addColorStop(0.3, "rgba(0,0,0,0)");
  fall.addColorStop(1, "rgba(0,0,0,0.18)");
  g.fillStyle = fall;
  g.fillRect(0, 0, w, h);
}
