// Integrador de resortes amortiguados y bucle de animación alineado al reloj de cuadros.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import {clamp} from './tokens.js';

export class Spring {
    constructor(initialValue = 0) {
        this.value = initialValue;
        this.velocity = 0;
    }

    /**
     * Avanza un paso del oscilador armónico amortiguado hacia target.
     * Subdivide automáticamente pasos largos (>8 ms) para mantener estabilidad
     * incluso en entornos sin aceleración 3D o con carga alta de CPU.
     */
    step(target, omega, zeta, dt) {
        const clampedDt = clamp(dt, 0.001, 0.05);
        const subSteps = clampedDt > 0.008 ? Math.ceil(clampedDt / 0.008) : 1;
        const h = clampedDt / subSteps;
        const omegaSq = omega * omega;
        const twoZetaOmega = 2 * zeta * omega;

        for (let i = 0; i < subSteps; i++) {
            const disp = this.value - target;
            const accel = -omegaSq * disp - twoZetaOmega * this.velocity;
            this.velocity += accel * h;
            this.value += this.velocity * h;
        }
        return this.value;
    }

    isSettled(target, epsilon = 0.002) {
        return Math.abs(this.value - target) <= epsilon &&
            Math.abs(this.velocity) <= epsilon * 5;
    }

    snap(target) {
        this.value = target;
        this.velocity = 0;
    }
}

export function easeOutCubic(t) {
    const k = 1 - clamp(t, 0, 1);
    return 1 - k * k * k;
}

/**
 * Curva de magnificación de MacDock.cs: 1 + (maxScale - 1) * cos²(t * pi / 2)
 * para distancias dentro de influenceFactor * baseSize (2.2 * BaseSize).
 */
export function cosineMagnifyScale(distance, baseSize, maxScale, influenceFactor = 2.2) {
    if (maxScale <= 1.001 || baseSize <= 0)
        return 1.0;

    const radius = baseSize * influenceFactor;
    const t = Math.abs(distance) / radius;
    if (t >= 1.0)
        return 1.0;

    const c = Math.cos(t * Math.PI * 0.5);
    return 1.0 + (maxScale - 1.0) * c * c;
}

/**
 * Bucle de animación sincronizado con Clutter.Timeline (vsync del compositor),
 * con respaldo automático en GLib.timeout_add y limpieza garantizada en destroy().
 */
export class FrameLoop {
    constructor(onFrame, actor = null) {
        this._onFrame = onFrame;
        this._actor = actor;
        this._running = false;
        this._lastUs = 0;
        this._timeline = null;
        this._timelineSignalId = 0;
        this._actorDestroyId = 0;
        this._timeoutId = 0;

        if (this._actor && typeof this._actor.connect === 'function') {
            this._actorDestroyId = this._actor.connect('destroy', () => {
                this._actorDestroyId = 0;
                this._actor = null;
                this.stop();
            });
        }
    }

    get active() {
        return this._running;
    }

    start() {
        if (this._running || !this._onFrame)
            return;

        this._running = true;
        this._lastUs = GLib.get_monotonic_time();

        try {
            const params = {
                duration: 1000,
                repeat_count: -1,
            };
            if (this._actor)
                params.actor = this._actor;

            this._timeline = new Clutter.Timeline(params);
            this._timelineSignalId = this._timeline.connect('new-frame', () => {
                this._tick();
            });
            this._timeline.start();
        } catch (_e) {
            this._cleanupTimeline();
            this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
                if (!this._running) {
                    this._timeoutId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._tick();
                return this._running ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
            });
        }
    }

    stop() {
        this._running = false;
        this._cleanupTimeline();
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    destroy() {
        this.stop();
        if (this._actor && this._actorDestroyId) {
            try {
                this._actor.disconnect(this._actorDestroyId);
            } catch (_e) {
                // El actor ya fue destruido.
            }
            this._actorDestroyId = 0;
        }
        this._onFrame = null;
        this._actor = null;
    }

    _cleanupTimeline() {
        if (this._timeline) {
            if (this._timelineSignalId) {
                this._timeline.disconnect(this._timelineSignalId);
                this._timelineSignalId = 0;
            }
            this._timeline.stop();
            this._timeline = null;
        }
    }

    _tick() {
        if (!this._running || !this._onFrame)
            return;

        const nowUs = GLib.get_monotonic_time();
        const rawDt = this._lastUs > 0 ? (nowUs - this._lastUs) / 1000000.0 : (1 / 60);
        this._lastUs = nowUs;
        const dt = clamp(rawDt, 0.001, 0.05);

        const keepRunning = this._onFrame(dt);
        if (keepRunning === false)
            this.stop();
    }
}
