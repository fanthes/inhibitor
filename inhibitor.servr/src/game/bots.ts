import * as THREE from "three";
import type { AudioEngine } from "./audio";
import { type Collider, groundHeight, moveAndCollide, rayBox } from "./physics";
import { type Team } from "./types";
import { WEAPONS, type WeaponDef } from "./weapons";
import { type NavGraph, findPath } from "./world";

export interface TargetInfo {
  id: string;
  name: string;
  team: Team;
  x: number;
  y: number;
  z: number;
  eyeY: number;
  alive: boolean;
}

export interface BotHost {
  colliders: Collider[];
  nav: NavGraph;
  audio: AudioEngine;
  roundLive: boolean;
  difficulty: number;
  getTargets(team: Team): TargetInfo[];
  botCanSee(bot: Bot, t: TargetInfo): boolean;
  botFire(bot: Bot, dir: THREE.Vector3): void;
  spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number): void;
  spawnImpact(x: number, y: number, z: number, nx: number, ny: number, nz: number, flesh: boolean): void;
  muzzleFlash(bot: Bot, on: boolean): void;
  botReported(bot: Bot, x: number, z: number): void;
  playerAlive(): boolean;
  playerPos(): { x: number; z: number; alive: boolean };
  /** map-agnostic objective waypoints for a team (auto-derived from the nav mesh) */
  objectivePoints(team: Team): { x: number; z: number }[];
  /** let a bot lob a grenade at a position */
  botThrowGrenade(bot: Bot, x: number, z: number, kind: "he" | "flash" | "smoke"): void;
  /** difficulty driven balance multipliers (see Game) */
  readonly botAccuracyMul: number;
  readonly botReactionMul: number;
}

type BotState = "advance" | "engage" | "search" | "hold" | "dead";

/** T (attacker) objectives: push into the CT half of the big map. */

export interface Humanoid {
  group: THREE.Group;
  parts: {
    torso: THREE.Mesh;
    head: THREE.Group;
    legL: THREE.Mesh;
    legR: THREE.Mesh;
    armL: THREE.Mesh;
    armR: THREE.Mesh;
    gun: THREE.Group;
    flash: THREE.Mesh;
  };
}

/** builds the humanoid mesh used by bots AND by remote human players */
export function buildHumanoid(team: Team): Humanoid {
  const jacket = team === "t" ? 0x8b6b45 : 0x44586d;
  const vest = team === "t" ? 0x53422c : 0x2c3844;
  const helmet = team === "t" ? 0x5f4a2d : 0x30414f;
  const skin = 0xd8a878;
  const mJacket = new THREE.MeshStandardMaterial({ color: jacket, roughness: 0.9 });
  const mVest = new THREE.MeshStandardMaterial({ color: vest, roughness: 0.85 });
  const mSkin = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.8 });
  const mHelm = new THREE.MeshStandardMaterial({ color: helmet, roughness: 0.7 });
  const mGun = new THREE.MeshStandardMaterial({ color: 0x24242a, roughness: 0.5, metalness: 0.6 });

  const g = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.36), mJacket);
  torso.position.y = 1.08;
  torso.castShadow = true;
  const vestMesh = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.42, 0.42), mVest);
  vestMesh.position.y = 1.16;
  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.28, 0.28), mSkin);
  const helmetMesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.32), mHelm);
  helmetMesh.position.y = 0.13;
  head.add(skull, helmetMesh);
  head.position.y = 1.58;
  head.castShadow = true;
  const legGeo = new THREE.BoxGeometry(0.22, 0.74, 0.26);
  legGeo.translate(0, -0.37, 0);
  const pantMat = new THREE.MeshStandardMaterial({ color: team === "t" ? 0x4a3a24 : 0x2b3a4a, roughness: 0.92 });
  const legL = new THREE.Mesh(legGeo, pantMat);
  legL.position.set(-0.15, 0.74, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeo, pantMat);
  legR.position.set(0.15, 0.74, 0);
  legR.castShadow = true;
  const bootGeo = new THREE.BoxGeometry(0.24, 0.14, 0.34);
  bootGeo.translate(0, -0.66, -0.03);
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x15130f, roughness: 0.95 });
  legL.add(new THREE.Mesh(bootGeo, bootMat));
  legR.add(new THREE.Mesh(bootGeo, bootMat));
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.26, 0.36), pantMat);
  pelvis.position.y = 0.83;
  const armGeo = new THREE.BoxGeometry(0.16, 0.56, 0.18);
  armGeo.translate(0, -0.24, 0);
  const armL = new THREE.Mesh(armGeo, mJacket);
  armL.position.set(-0.38, 1.38, 0);
  const armR = new THREE.Mesh(armGeo, mJacket);
  armR.position.set(0.38, 1.38, 0);
  const gun = new THREE.Group();
  const gunBody = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 0.78), mGun);
  gunBody.position.z = -0.2;
  const gunMag = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.22, 0.14), mGun);
  gunMag.position.set(0, -0.14, -0.08);
  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(0.5, 0.5),
    new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  flash.position.set(0, 0.02, -0.62);
  flash.visible = false;
  gun.add(gunBody, gunMag, flash);
  gun.position.set(0.22, 1.28, -0.2);
  g.add(torso, vestMesh, head, legL, legR, armL, armR, gun, pelvis);
  return { group: g, parts: { torso, head, legL, legR, armL, armR, gun, flash } };
}

/** floating name tag drawn on a canvas sprite */
export function buildNameTag(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(6,10,14,0.72)";
  ctx.fillRect(0, 12, 256, 40);
  ctx.font = "bold 26px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text.slice(0, 14), 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(1.6, 0.4, 1);
  sprite.position.y = 2.05;
  return sprite;
}

export class Bot {
  id: number;
  name: string;
  team: Team;
  skill: number;
  x: number;
  y = 0;
  z: number;
  yaw: number;
  pitch = 0;
  hp = 100;
  armor = 0;
  alive = true;
  def: WeaponDef;
  mag: number;
  reserve: number;
  reloading = 0;
  fireTimer = 0;
  deployTimer = 0.6;
  state: BotState = "advance";
  targetId: string | null = null;
  targetVisible = false;
  reaction = 0;
  lastSeen = new THREE.Vector2();
  alertTimer = 0;
  blindTimer = 0;
  /** while > 0 the bot refuses to look away from the shooter */
  faceTimer = 0;
  /** bots run their own economy so their loadout scales with their results */
  money = 800;
  nades: { he: number; flash: number; smoke: number } = { he: 0, flash: 0, smoke: 0 };
  nadeCooldown = 0;
  burstLeft = 0;
  burstPause = 0;
  strafe = 0;
  strafeTimer = 0;
  aimError = new THREE.Vector2();
  reAimTimer = 0;
  path: { x: number; z: number }[] = [];
  pathIndex = 0;
  repathTimer = 0;
  holdTimer = 0;
  contactX = 0;
  contactZ = 0;
  walkPhase = 0;
  speed = 0;
  vy = 0;
  onGround = true;
  deathTimer = 0;
  /** simple ragdoll: velocity + spin while the corpse slides along the floor */
  ragdollVel = new THREE.Vector3();
  ragdollSpin = new THREE.Vector3();
  ragdollPitch = 0;
  ragdollRoll = 0;
  private ragdollAirborne = false;
  private ragdollThudded = false;
  group: THREE.Group;
  parts: {
    torso: THREE.Mesh;
    head: THREE.Group;
    legL: THREE.Mesh;
    legR: THREE.Mesh;
    armL: THREE.Mesh;
    armR: THREE.Mesh;
    gun: THREE.Group;
    flash: THREE.Mesh;
  };

  constructor(id: number, name: string, team: Team, spawn: { x: number; z: number; yaw: number }, weaponId: string) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.x = spawn.x;
    this.z = spawn.z;
    this.yaw = spawn.yaw;
    // deterministic roster rating: same bot always plays at the same level
    this.skill = 0.55;
    this.def = WEAPONS[weaponId];
    this.mag = this.def.mag;
    this.reserve = this.def.reserve;

    const humanoid = buildHumanoid(team);
    const g = humanoid.group;
    const { torso: _t, head: _h, legL: _l, legR: _r, armL: _al, armR: _ar, gun: _g, flash: _f } = humanoid.parts;
    void _t; void _h; void _l; void _r; void _al; void _ar; void _g; void _f;
    g.position.set(this.x, this.y, this.z);
    g.rotation.y = this.yaw;
    this.group = g;
    this.parts = humanoid.parts;
  }

  get eyeY() {
    return this.y + 1.58;
  }

  /** launch the corpse: impulse from the shot direction plus a little spin */
  private startRagdoll(impulse?: THREE.Vector3, headshot = false) {
    this.ragdollAirborne = true;
    this.ragdollThudded = false;
    const dir = impulse ? impulse.clone() : new THREE.Vector3(0, 0.2, 0);
    dir.y = Math.max(dir.y, -0.1);
    const power = headshot ? 5.4 : 3.8;
    this.ragdollVel.set(dir.x * power, 1.6 + (headshot ? 0.9 : 0), dir.z * power);
    const spinMag = headshot ? 7 : 4.5;
    this.ragdollSpin.set(
      (Math.random() - 0.5) * spinMag,
      (Math.random() - 0.5) * spinMag,
      (Math.random() - 0.5) * spinMag,
    );
    this.ragdollPitch = 0;
    this.ragdollRoll = 0;
  }

  reset(spawn: { x: number; z: number; yaw: number }, weaponId: string, armored: boolean) {
    this.x = spawn.x;
    this.z = spawn.z;
    this.yaw = spawn.yaw;
    this.y = 0;
    this.pitch = 0;
    this.vy = 0;
    this.onGround = true;
    this.stuckTime = 0;
    this.nadeCooldown = 2 + Math.random() * 4;
    this.hp = 100;
    this.armor = armored ? 100 : 0;
    this.alive = true;
    this.def = WEAPONS[weaponId];
    this.mag = this.def.mag;
    this.reserve = this.def.reserve;
    this.state = "advance";
    this.targetId = null;
    this.path = [];
    this.pathIndex = 0;
    this.alertTimer = 0;
    this.deathTimer = 0;
    this.reloadTimerReset();
    this.group.rotation.set(0, this.yaw, 0);
    this.group.position.set(this.x, this.y, this.z);
    this.group.visible = true;
    this.parts.flash.visible = false;
  }

  private reloadTimerReset() {
    this.reloading = 0;
    this.fireTimer = 0.6;
    this.deployTimer = 0.5;
  }

  receiveContact(x: number, z: number, aggressive: boolean) {
    if (!this.alive) return;
    this.lastSeen.set(x, z);
    this.alertTimer = Math.max(this.alertTimer, aggressive ? 6 : 4);
    if (this.state === "advance" || this.state === "hold") {
      // some bots ignore the contact call and keep pushing a flanking route
      if (Math.random() < 0.35) {
        this.path = [];
        this.holdTimer = 0;
        return;
      }
      this.state = "search";
      this.path = [];
    }
  }

  private pickObjective(host: BotHost) {
    // objectives are derived from the nav mesh by the game, so every map works
    const pts = host.objectivePoints(this.team);
    const p = pts.length
      ? pts[Math.floor(Math.random() * pts.length)]
      : host.nav.nodes.length
        ? host.nav.nodes[Math.floor(Math.random() * host.nav.nodes.length)]
        : { x: this.x, z: this.z };
    this.path = findPath(host.nav, this.x, this.z, p.x, p.z);
    this.pathIndex = 0;
    this.holdTimer = 0.8 + Math.random() * 1.8;
  }

  private setPathTo(host: BotHost, x: number, z: number) {
    this.path = findPath(host.nav, this.x, this.z, x, z);
    this.pathIndex = 0;
  }

  update(dt: number, host: BotHost) {
    if (!this.alive) {
      this.deathTimer += dt;
      // ---------- ragdoll: ballistic tumble -> ground contact -> slide -> settle ----------
      const body = { x: this.x, z: this.z, y: this.y, radius: 0.42, height: 0.7, feetY: this.y };
      if (this.deathTimer < 8) {
        if (this.ragdollAirborne) {
          this.ragdollVel.y -= 20 * dt;
          moveAndCollide(body, this.ragdollVel.x * dt, this.ragdollVel.z * dt, host.colliders);
          this.x = body.x;
          this.z = body.z;
          this.y += this.ragdollVel.y * dt;
          this.ragdollPitch += this.ragdollSpin.x * dt;
          this.ragdollRoll += this.ragdollSpin.z * dt;
          const gh = groundHeight(this.x, this.z, 0.42, host.colliders, Math.max(0, this.y - 0.1));
          if (this.y <= gh) {
            this.y = gh;
            if (!this.ragdollThudded) {
              host.audio.ragdoll(); // body hitting the floor
              this.ragdollThudded = true;
            }
            if (this.ragdollVel.y < -3.2) {
              this.ragdollVel.y = Math.abs(this.ragdollVel.y) * 0.22; // bounce
              this.ragdollVel.x *= 0.55;
              this.ragdollVel.z *= 0.55;
              this.ragdollSpin.multiplyScalar(0.4);
            } else {
              this.ragdollVel.y = 0;
              this.ragdollAirborne = false;
            }
          }
        } else {
          const damp = Math.exp(-4.5 * dt);
          moveAndCollide(body, this.ragdollVel.x * dt, this.ragdollVel.z * dt, host.colliders);
          this.x = body.x;
          this.z = body.z;
          this.ragdollVel.x *= damp;
          this.ragdollVel.z *= damp;
          this.ragdollPitch += this.ragdollSpin.x * dt;
          this.ragdollRoll += this.ragdollSpin.z * dt;
          this.ragdollSpin.multiplyScalar(Math.exp(-3.5 * dt));
          const gh = groundHeight(this.x, this.z, 0.42, host.colliders, Math.max(0, this.y - 0.1));
          this.y += (gh - this.y) * Math.min(1, dt * 6);
          if (Math.hypot(this.ragdollVel.x, this.ragdollVel.z) < 0.5) {
            // settle: roll onto its back
            this.ragdollPitch += (-Math.PI / 2 - this.ragdollPitch) * Math.min(1, dt * 3.5);
            this.ragdollRoll += (0 - this.ragdollRoll) * Math.min(1, dt * 3.5);
          }
        }
      }
      this.group.position.set(this.x, this.y, this.z);
      this.group.rotation.set(this.ragdollPitch, this.yaw, this.ragdollRoll);
      return;
    }

    this.reloading = Math.max(0, this.reloading - dt);
    this.fireTimer = Math.max(0, this.fireTimer - dt);
    this.deployTimer = Math.max(0, this.deployTimer - dt);
    this.alertTimer = Math.max(0, this.alertTimer - dt);
    this.blindTimer = Math.max(0, this.blindTimer - dt);
    this.faceTimer = Math.max(0, this.faceTimer - dt);

    // multiplayer client: the host drives this bot, only animate cosmetics
    if (this.netDriven) {
      this.reloading = 0;
      this.parts.flash.visible = false;
      return;
    }

    // freeze time / intermission: everybody holds position
    if (!host.roundLive) {
      this.speed = 0;
      this.fireTimer = Math.max(this.fireTimer, 0.2);
      this.reloading = Math.max(this.reloading, 0);
      this.group.position.set(this.x, this.y, this.z);
      this.group.rotation.set(0, this.yaw, 0);
      this.parts.legL.rotation.x *= 0.9;
      this.parts.legR.rotation.x *= 0.9;
      this.parts.flash.visible = false;
      return;
    }

    // ---------------- senses: line-of-sight is map wide (no artificial cap) ----------------
    let best: TargetInfo | null = null;
    let bestD = Infinity;
    let bestScore = Infinity;
    const sightRange = 140 + this.skill * 70; // 140 - 210 m: effectively the whole map
    const targets = host.getTargets(this.team);
    for (const t of targets) {
      if (!t.alive) continue;
      const d = Math.hypot(t.x - this.x, t.z - this.z);
      if (d > sightRange) continue;
      // threats are prioritised: the human player is always the juiciest target
      const score = d * (t.id === "player" ? 0.8 : 1.05);
      if (score < bestScore && host.botCanSee(this, t)) {
        best = t;
        bestD = d;
        bestScore = score;
      }
    }

    if (best) {
      if (this.targetId !== best.id) {
        this.targetId = best.id;
        this.reaction = Math.max(
          0.1,
          (0.55 - this.skill * 0.28) * (0.7 + Math.random() * 0.6) * host.botReactionMul,
        );
        this.aimError.set((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.06);
      }
      this.targetVisible = true;
      this.lastSeen.set(best.x, best.z);
      this.state = "engage";
      this.alertTimer = 5;
      host.botReported(this, best.x, best.z);
    } else {
      this.targetVisible = false;
      if (this.state === "engage") {
        this.state = this.alertTimer > 0 ? "search" : "advance";
        this.setPathTo(host, this.lastSeen.x, this.lastSeen.y);
      }
    }

    // ---------------- decide movement ----------------
    let moveX = 0;
    let moveZ = 0;
    let wantSpeed = 0;
    const engageDist = this.state === "engage" && this.targetVisible ? bestD : Infinity;

    if (this.state === "engage" && best) {
      // aim at target
      const dx = best.x - this.x;
      const dz = best.z - this.z;
      const targetYaw = Math.atan2(-dx, -dz);
      const dy = best.y + 1.15 - this.eyeY;
      const targetPitch = Math.atan2(dy, Math.hypot(dx, dz));
      const distMul = 1 + Math.min(1, bestD / 45);
      const accurate = 0.55 + this.skill * 0.45;
      this.reAimTimer -= dt;
      if (this.reAimTimer <= 0) {
        const wob = (1 - accurate) * 0.1 * distMul * (0.5 + this.skill) * host.botAccuracyMul * 0.85;
        this.aimError.set((Math.random() - 0.5) * wob, (Math.random() - 0.5) * wob * 0.6);
        this.reAimTimer = 0.35 + Math.random() * 0.5;
      }
      const aimLerp = 1 - Math.exp(-(2.6 + this.skill * 4.4) / Math.max(0.7, host.botReactionMul) * dt);
      this.yaw = lerpAngle(this.yaw, targetYaw + this.aimError.x, aimLerp);
      this.pitch += (targetPitch + this.aimError.y - this.pitch) * aimLerp;

      // strafe / keep distance
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        // stand still for mid-range duels (much better accuracy), strafe up close
        const hold = engageDist > 12 && engageDist < 45 && Math.random() < 0.55;
        this.strafe = hold ? 0 : Math.random() < 0.5 ? 0 : Math.random() < 0.5 ? 1 : -1;
        this.strafeTimer = 0.6 + Math.random() * 1.3;
      }
      // long range: hold the angle and duel; mid: close the gap; close: back off
      const forward = engageDist > 60 ? 0 : engageDist > 22 ? 1 : engageDist < 7 ? -1 : 0;
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);
      moveX = fx * forward * 0.95 + rx * this.strafe;
      moveZ = fz * forward * 0.95 + rz * this.strafe;
      wantSpeed = 3.1;
    } else if (this.state === "search") {
      const tx = this.lastSeen.x;
      const tz = this.lastSeen.y;
      const d = Math.hypot(tx - this.x, tz - this.z);
      if (d < 2.2) {
        if (this.alertTimer <= 0) {
          this.state = "advance";
          this.path = [];
          this.holdTimer = 0;
        }
        wantSpeed = 0;
      } else {
        if (this.path.length === 0 || this.repathTimer <= 0) {
          this.setPathTo(host, tx, tz);
          this.repathTimer = 1.2;
        }
        wantSpeed = 5.2;
      }
    } else {
      // advance / hold
      if (this.path.length === 0 || this.pathIndex >= this.path.length) {
        if (this.holdTimer > 0) {
          this.holdTimer -= dt;
          wantSpeed = 0;
          const scan = Math.sin(performance.now() * 0.0006 + this.id) * 0.7;
          this.yaw = lerpAngle(this.yaw, this.yaw + scan * dt, 0.4);
        } else {
          this.pickObjective(host);
          wantSpeed = 5.1;
        }
      } else {
        wantSpeed = 5.1;
      }
    }

    if (this.path.length && this.state !== "engage") {
      const node = this.path[this.pathIndex];
      if (node) {
        const dx = node.x - this.x;
        const dz = node.z - this.z;
        const d = Math.hypot(dx, dz);
        if (d < 1.6) {
          this.pathIndex++;
        } else {
          moveX = dx / d;
          moveZ = dz / d;
          const targetYaw = Math.atan2(-dx, -dz);
          this.yaw = lerpAngle(this.yaw, targetYaw, 1 - Math.exp(-8 * dt));
          this.pitch += (0 - this.pitch) * (1 - Math.exp(-3 * dt));
        }
      }
    }
    this.repathTimer -= dt;

    // ---------------- move ----------------
    if (wantSpeed > 0) {
      const len = Math.hypot(moveX, moveZ) || 1;
      const dx = (moveX / len) * wantSpeed * dt;
      const dz = (moveZ / len) * wantSpeed * dt;
      const body = { x: this.x, z: this.z, y: this.y, radius: 0.42, height: 1.7, feetY: this.y };
      moveAndCollide(body, dx, dz, host.colliders);
      const moved = Math.hypot(body.x - this.x, body.z - this.z);
      this.x = body.x;
      this.z = body.z;
      this.speed = moved / dt;
      if (moved < wantSpeed * dt * 0.35) {
        this.stuckTime = (this.stuckTime ?? 0) + dt;
        // hop over low cover, then give up on this path if still blocked
        if (this.stuckTime > 0.22 && this.onGround) {
          this.vy = 7.1;
          this.onGround = false;
        }
        if (this.stuckTime > 1.1) {
          this.path = [];
          this.pathIndex = 0;
          this.stuckTime = 0;
          if (this.state === "advance" || this.state === "search") this.state = "advance";
          this.strafe = Math.random() < 0.5 ? 1 : -1;
          this.strafeTimer = 0.5;
          moveAndCollide(body, this.strafe * 0.5, 0, host.colliders);
          this.x = body.x;
          this.z = body.z;
        }
      } else {
        this.stuckTime = 0;
      }
      this.walkPhase += dt * this.speed * 2.4;
    } else {
      this.speed = 0;
      // relax leg animation
      this.parts.legL.rotation.x *= 0.9;
      this.parts.legR.rotation.x *= 0.9;
    }

    // don't stand inside the human player
    const pp = host.playerPos();
    if (pp.alive) {
      const ddx = this.x - pp.x;
      const ddz = this.z - pp.z;
      const dd = Math.hypot(ddx, ddz);
      if (dd < 0.9) {
        if (dd < 0.001) {
          this.x += 0.9;
        } else {
          this.x = pp.x + (ddx / dd) * 0.9;
          this.z = pp.z + (ddz / dd) * 0.9;
        }
      }
    }

    // simple gravity + ground snapping (lets bots jump onto low cover)
    this.vy -= 22 * dt;
    this.y += this.vy * dt;
    const gh = groundHeight(this.x, this.z, 0.42, host.colliders, Math.max(this.y, 0));
    if (this.y <= gh) {
      this.y = gh;
      this.vy = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.y = this.yaw;
    this.group.rotation.x = Math.sin(this.walkPhase * 2) * 0.01;
    const swing = Math.sin(this.walkPhase) * Math.min(1, this.speed / 4) * 0.65;
    this.parts.legL.rotation.x = swing;
    this.parts.legR.rotation.x = -swing;
    this.parts.armL.rotation.x = 0.9 - swing * 0.3;
    this.parts.armR.rotation.x = 0.9 + swing * 0.3;
    this.parts.head.rotation.x = clamp(this.pitch, -0.6, 0.6);
    this.parts.gun.rotation.x = clamp(this.pitch, -0.6, 0.6);

    // ---------------- grenades: bots lob HE / flash at range ----------------
    this.nadeCooldown = Math.max(0, this.nadeCooldown - dt);
    if (this.targetVisible && best && this.nadeCooldown <= 0) {
      const far = engageDist > 14 && engageDist < 42;
      if (far && this.nades.he > 0) {
        this.nades.he--;
        this.nadeCooldown = 10 + Math.random() * 8;
        host.botThrowGrenade(this, best.x, best.z, "he");
      } else if (engageDist > 30 && this.nades.flash > 0 && Math.random() < 0.4) {
        this.nades.flash--;
        this.nadeCooldown = 14 + Math.random() * 8;
        host.botThrowGrenade(this, best.x, best.z, "flash");
      } else if (this.nades.smoke > 0 && !this.targetVisible && Math.random() < 0.15) {
        this.nades.smoke--;
        this.nadeCooldown = 20 + Math.random() * 10;
        host.botThrowGrenade(this, best.x, best.z, "smoke");
      }
    }

    // ---------------- combat ----------------
    if (this.state === "engage" && this.targetVisible && best) {
      if (this.reaction > 0) this.reaction -= dt;
      if (this.reloading > 0) {
        // back away from the angle while cycling the bolt / mag
        const back = -1;
        const fx2 = -Math.sin(this.yaw);
        const fz2 = -Math.cos(this.yaw);
        this.x += fx2 * back * 2.6 * dt;
        this.z += fz2 * back * 2.6 * dt;
      } else if (this.mag <= 0) {
        this.startReload();
      } else if (this.reaction <= 0 && this.deployTimer <= 0) {
        if (this.burstPause > 0) {
          this.burstPause -= dt;
        } else {
          if (this.burstLeft <= 0) {
            this.burstLeft = this.def.auto ? 3 + Math.floor(Math.random() * 5) : 1 + Math.floor(Math.random() * 2);
          }
          if (this.fireTimer <= 0) {
            this.fireShot(host, best);
            this.burstLeft--;
            this.fireTimer = 60 / this.def.rpm;
            this.mag--;
            if (this.mag < 0) this.mag = 0;
            if (this.burstLeft <= 0) {
              this.burstPause = (0.38 + Math.random() * 0.5) * (1.45 - 0.45 * host.difficulty);
            }
          }
        }
      }
    } else if (this.mag < this.def.mag && this.reloading <= 0 && this.reserve > 0 && this.state !== "hold") {
      this.startReload();
    }
  }

  stuckTime = 0;

  private startReload() {
    if (this.reloading > 0 || this.reserve <= 0 || this.def.mag <= 0) return;
    this.reloading = this.def.reload;
    this.burstLeft = 0;
    this.burstPause = 0;
    const need = this.def.mag - this.mag;
    const take = Math.min(need, this.reserve);
    this.reserve -= take;
    this.mag += take;
  }

  private fireShot(host: BotHost, target: TargetInfo) {
    host.audio.shoot(this.def.sound, Math.hypot(target.x - this.x, target.z - this.z) * 0.4);
    const dir = new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    ).normalize();
    host.botFire(this, dir);
    host.muzzleFlash(this, true);
    window.setTimeout(() => host.muzzleFlash(this, false), 45);
  }

  takeDamage(amount: number, headshot: boolean, fromX: number, fromZ: number, impulse?: THREE.Vector3): boolean {
    if (!this.alive) return false;
    let dmg = amount;
    if (this.armor > 0 && !headshot) {
      const absorbed = dmg * 0.5;
      this.armor = Math.max(0, this.armor - absorbed * 1.4);
      dmg -= absorbed;
    }
    this.hp -= dmg;
    // being shot always snaps the bot toward the shooter and makes it fight back
    this.lastSeen.set(fromX, fromZ);
    this.alertTimer = Math.max(this.alertTimer, 6);
    const snap = Math.atan2(-(fromX - this.x), -(fromZ - this.z));
    this.yaw = angleLerp(this.yaw, snap, 0.55);
    this.faceTimer = 0.7;
    if (this.state !== "engage") {
      this.state = "search";
      this.path = [];
      this.repathTimer = 0;
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.state = "dead";
      this.deathTimer = 0;
      this.skipAnimFrame = true;
      this.startRagdoll(impulse, headshot);
      return true;
    }
    return false;
  }

  skipAnimFrame = false;

  /** true when a multiplayer host drives this bot instead of the local AI */
  netDriven = false;

  /** authoritative state coming from the host (multiplayer clients) */
  applyNetState(x: number, z: number, y: number, yaw: number, hp: number, alive: boolean) {
    this.netDriven = true;
    this.x = x;
    this.z = z;
    this.y = y;
    this.yaw = yaw;
    this.hp = hp;
    if ( alive !== this.alive) this.alive = alive;
    if (!alive) {
      this.deathTimer = Math.max(this.deathTimer, 0.01);
    }
    this.group.visible = alive;
    if (alive) this.group.rotation.set(0, yaw, 0);
    this.group.position.set(x, y, z);
  }

  /** eye position used for line-of-sight checks (normalised ray => t is in metres) */
  rayFromEye(host: BotHost, tx: number, ty: number, tz: number): boolean {
    const dx = tx - this.x;
    const dy = ty - this.eyeY;
    const dz = tz - this.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.001) return true;
    const nx = dx / len;
    const ny = dy / len;
    const nz = dz / len;
    for (const b of host.colliders) {
      const t = rayBox(this.x, this.eyeY, this.z, nx, ny, nz, b);
      if (t !== null && t > 0.4 && t < len - 0.4) return false;
    }
    return true;
  }
}

const angleLerp = (a: number, b: number, t: number) => lerpAngle(a, b, t);

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}
