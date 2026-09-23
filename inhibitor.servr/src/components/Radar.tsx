import { useEffect, useRef } from "react";
import type { RadarRect } from "../game/engine";
import type { HudSnapshot } from "../game/types";

interface Props {
  rects: RadarRect[];
  hud: HudSnapshot | null;
  playerX: number;
  playerZ: number;
  yaw: number;
}

const SIZE = 200;
const CX = SIZE / 2;
const CY = SIZE / 2;
const RADIUS = SIZE / 2 - 8;
/** world metres -> radar pixels (the map is 192x192 m, so ~100 m is visible around you) */
const SCALE = 0.95;

/** CS-style rotating radar: the player always faces up. */
export default function Radar({ rects, hud, playerX, playerZ, yaw }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bg = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const c = document.createElement("canvas");
    c.width = SIZE;
    c.height = SIZE;
    const g = c.getContext("2d")!;
    g.translate(CX, CY);
    g.scale(SCALE, SCALE);
    for (const r of rects) {
      if (r.h > 4) g.fillStyle = "rgba(150,162,178,0.5)";
      else g.fillStyle = "rgba(190,150,90,0.45)";
      g.fillRect(r.x1, r.z1, r.x2 - r.x1, r.z2 - r.z1);
    }
    bg.current = c;
  }, [rects]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d")!;
    ctx.clearRect(0, 0, SIZE, SIZE);

    ctx.save();
    ctx.beginPath();
    ctx.arc(CX, CY, RADIUS, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "rgba(6,10,14,0.75)";
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.translate(CX, CY);
    ctx.rotate(yaw);
    ctx.translate(-playerX, -playerZ);
    ctx.scale(SCALE, SCALE);
    if (bg.current) ctx.drawImage(bg.current, -CX / SCALE, -CY / SCALE, SIZE / SCALE, SIZE / SCALE);
    ctx.restore();

    // entities
    ctx.save();
    ctx.beginPath();
    ctx.arc(CX, CY, RADIUS, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(CX, CY);
    ctx.rotate(yaw);
    if (hud) {
      // the enemy team depends on the side the player picked (was hardcoded to
      // "ct", which made CT bots permanently visible while playing as T)
      const myTeam = hud.playerTeam;
      for (const b of hud.bots) {
        if (!b.alive) continue;
        const rx = (b.x - playerX) * SCALE;
        const rz = (b.z - playerZ) * SCALE;
        if (Math.hypot(rx, rz) > RADIUS - 4) continue;
        const isEnemy = b.team !== myTeam;
        if (isEnemy && !b.spotted) continue;
        const isFriendlyT = b.team === "t";
        ctx.beginPath();
        ctx.arc(rx, rz, isEnemy ? 3.4 : 2.8, 0, Math.PI * 2);
        ctx.fillStyle = isEnemy ? "#ff4a4a" : isFriendlyT ? "#ffb347" : "#5ec8ff";
        ctx.fill();
        if (isEnemy) {
          ctx.strokeStyle = "rgba(255,74,74,0.35)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(rx, rz, 6.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    ctx.restore();

    // player arrow in the centre
    ctx.save();
    ctx.translate(CX, CY);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();

    // frame
    ctx.strokeStyle = "rgba(240,165,44,0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(CX, CY, RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(CX, CY, RADIUS * 0.55, 0, Math.PI * 2);
    ctx.stroke();
  }, [hud, playerX, playerZ, yaw]);

  return (
    <canvas ref={ref} width={SIZE} height={SIZE} className="rounded-full" style={{ width: SIZE, height: SIZE }} />
  );
}
