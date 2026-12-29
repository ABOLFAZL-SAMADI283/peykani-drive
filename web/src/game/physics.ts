/**
 * Arcade-realistic driving model expressed in road coordinates:
 * s = distance along the road, d = offset to the right, psi = heading relative to road.
 */
import type { Controls } from './input';
import { clamp, damp, smooth } from './math';
import { lateralLimit, type Pose, type Profile } from './track';

const WHEELBASE = 2.49;
const GEARS = [0, 10, 19, 29, 58]; // m/s upper bound of each gear

export class CarPhysics {
  s = 30;
  d = 2.5;
  psi = 0;
  v = 0;
  gear = 1; // -1 = reverse
  rpm = 850;
  nitro = 1;
  nitroAmt = 0;
  private nitroLock = false;
  steer = 0; // smoothed input
  wheelAngle = 0;
  pitch = 0;
  roll = 0;
  private pitchV = 0;
  private rollV = 0;
  skid = 0;
  accel = 0;
  impact = 0;
  scrape = 0;
  braking = false;
  shifted = false;
  private holdBrake = 0;

  step(dt: number, c: Controls, pose: Pose, prof: Profile, sensitivity: number) {
    const v0 = this.v;
    const speed = Math.abs(this.v);
    this.impact = 0;
    this.scrape = Math.max(0, this.scrape - dt * 4);
    this.shifted = false;

    // ---- steering ----
    const rate = Math.abs(c.steer) > Math.abs(this.steer) ? 4.5 * sensitivity : 9;
    this.steer = damp(this.steer, c.steer, rate, dt);
    const maxAngle = (0.5 - 0.425 * Math.pow(smooth(0, 42, speed), 0.55)) * (0.65 + sensitivity * 0.35);
    this.wheelAngle = -this.steer * maxAngle;
    let yaw = (this.v * Math.tan(this.wheelAngle)) / WHEELBASE;
    const maxYaw = 9.5 / Math.max(speed, 4); // tyre grip limit
    yaw = clamp(yaw, -maxYaw, maxYaw);

    // ---- pedals & automatic gearbox ----
    let a = 0;
    let throttle = c.throttle;
    this.braking = false;
    if (this.gear === -1) {
      if (c.brake) {
        a = this.v > -7 ? -3.2 : 0;
      } else if (throttle) {
        if (this.v < -0.3) {
          a = 9;
          this.braking = true;
          throttle = false;
        } else {
          this.gear = 1;
          this.shifted = true;
        }
      }
    }
    if (this.gear > 0) {
      if (c.brake) {
        if (this.v > 0.35) {
          a = -10;
          this.braking = true;
          this.holdBrake = 0;
        } else {
          // stop first, keep holding to select reverse
          this.v = 0;
          this.holdBrake += dt;
          this.braking = true;
          if (this.holdBrake > 0.45) {
            this.gear = -1;
            this.holdBrake = 0;
            this.shifted = true;
          }
        }
      } else this.holdBrake = 0;
    }

    // ---- nitro ----
    if (this.nitro <= 0.01) this.nitroLock = true;
    if (this.nitro > 0.18) this.nitroLock = false;
    const boosting = c.nitro && !this.nitroLock && this.gear > 0 && !c.brake;
    this.nitroAmt = damp(this.nitroAmt, boosting ? 1 : 0, boosting ? 9 : 5, dt);
    if (boosting) this.nitro = Math.max(0, this.nitro - dt / 4.5);
    else this.nitro = Math.min(1, this.nitro + dt / (c.nitro ? 30 : 13));

    const vmax = boosting ? 55.6 : 43;
    if (this.gear > 0 && (throttle || boosting) && !c.brake) {
      a = 6.1 * Math.max(0, 1 - Math.pow(Math.max(0, this.v) / vmax, 2.1));
      if (boosting) a += 6.5 * Math.max(0, 1 - this.v / 56);
    }
    // drag, rolling resistance, engine braking
    const drag = 0.00045 * this.v * this.v + (throttle || boosting ? 0.05 : 0.55);
    if (speed > 0.05) a -= Math.sign(this.v) * drag;
    else if (!throttle && !boosting && !(this.gear < 0 && c.brake)) this.v = 0;
    a -= pose.grade * 4.5 * Math.cos(this.psi) * (speed > 0.5 || throttle ? 1 : 0);
    if (Math.abs(this.d) > 5.2) a -= Math.sign(this.v) * Math.min(1, speed / 8) * (speed > 16 ? 2.4 : 0.6);

    const before = this.v;
    this.v += a * dt;
    if (this.braking && before > 0 && this.v < 0) this.v = 0;
    if (this.braking && before < 0 && this.v > 0) this.v = 0;
    this.v = clamp(this.v, -7.5, 56);

    // ---- kinematics ----
    const dsdt = (this.v * Math.cos(this.psi)) / Math.max(0.5, 1 + this.d * pose.k);
    this.s += dsdt * dt;
    this.d += -this.v * Math.sin(this.psi) * dt;
    this.psi += (yaw - pose.k * dsdt) * dt;
    // gentle lane-keeping assist when the wheel is released
    const free = 1 - Math.min(1, Math.abs(c.steer) * 2);
    if (speed > 1) this.psi = damp(this.psi, 0, free * 1.5 * Math.min(1, speed / 12), dt);
    this.psi = clamp(this.psi, -1.2, 1.2);

    if (this.s < 8) {
      this.s = 8;
      if (this.v < 0) this.v = 0;
    }

    // ---- collisions with rock walls / guard rails ----
    const side = this.d >= 0 ? 1 : -1;
    const limit = lateralLimit(prof, side);
    if (Math.abs(this.d) > limit) {
      this.d = side * limit;
      const into = Math.abs(this.v * Math.sin(this.psi));
      this.impact = into;
      this.scrape = Math.abs(this.v) > 4 ? 1 : 0;
      this.psi *= into > 3 ? -0.3 : 0.4;
      this.v *= 1 - clamp(into * 0.028, 0, 0.4) - 0.35 * dt;
    }

    // ---- gears & rpm ----
    const fv = Math.abs(this.v);
    if (this.gear > 0) {
      if (this.gear < 4 && this.v > GEARS[this.gear] + 0.4) {
        this.gear++;
        this.shifted = true;
      } else if (this.gear > 1 && this.v < GEARS[this.gear - 1] - 1.5) this.gear--;
    }
    const lo = this.gear > 1 ? GEARS[this.gear - 1] : 0;
    const hi = this.gear > 0 ? GEARS[this.gear] : 9;
    let target = this.gear > 1 ? 2400 + ((fv - lo) / (hi - lo)) * 3000 : 850 + (fv / hi) * 4600;
    if (throttle && fv < 2) target = Math.max(target, 2400);
    this.rpm = damp(this.rpm, clamp(target, 850, 6200), 10, dt);

    // ---- suspension ----
    this.accel = dt > 0 ? (this.v - v0) / dt : 0;
    const lat = this.v * yaw;
    const spring = (x: number, vx: number, target: number): [number, number] => {
      vx += ((target - x) * 90 - vx * 11) * dt;
      return [x + vx * dt, vx];
    };
    [this.pitch, this.pitchV] = spring(this.pitch, this.pitchV, clamp(-this.accel * 0.0048, -0.045, 0.055));
    [this.roll, this.rollV] = spring(this.roll, this.rollV, clamp(lat * 0.0065, -0.06, 0.06));

    const slide = smooth(7.2, 9.4, Math.abs(lat)) + (this.braking && this.v > 14 ? 0.7 : 0);
    this.skid = damp(this.skid, clamp(slide, 0, 1), 12, dt);
  }
}
