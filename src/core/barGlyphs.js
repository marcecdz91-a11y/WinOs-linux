// Glifos vectoriales en Cairo para la barra superior WinOs-linux, fieles a TopBar.cs
// y las capturas de referencia (centro-de-control.png / isla-dinamica.png).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {ACCENTS, clamp} from './tokens.js';

function drawRoundedRect(cr, x, y, w, h, r) {
    const rad = clamp(r, 0, Math.min(w, h) * 0.5);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI * 0.5, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI * 0.5);
    cr.arc(x + rad, y + h - rad, rad, Math.PI * 0.5, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

/**
 * Logo WinOs de 4 cuadros (DrawWindowsLogo de TopBar.cs).
 */
export const WinOsLogoGlyph = GObject.registerClass(
class WinOsLogoGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 14,
            height: 14,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const s = Math.min(w, h);
            const gap = 1.8;
            const pane = (s - gap) * 0.5;
            const ox = (w - s) * 0.5;
            const oy = (h - s) * 0.5;

            cr.setSourceRGBA(1, 1, 1, 0.94);
            for (let r = 0; r < 2; r++) {
                for (let c = 0; c < 2; c++) {
                    drawRoundedRect(
                        cr,
                        ox + c * (pane + gap),
                        oy + r * (pane + gap),
                        pane,
                        pane,
                        1.1
                    );
                    cr.fill();
                }
            }
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Cápsula de batería estilo WinOs/macOS (verde brillante con rayo al cargar).
 */
export const BatteryBarGlyph = GObject.registerClass(
class BatteryBarGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 25,
            height: 13,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._percent = 100;
        this._charging = false;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    setState(percent, charging) {
        const pct = clamp(Math.round(percent), 0, 100);
        if (pct === this._percent && Boolean(charging) === this._charging)
            return;
        this._percent = pct;
        this._charging = Boolean(charging);
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const bodyW = w - 3.5;
            const bodyH = h - 2.0;
            const bx = 0.8;
            const by = 1.0;

            // Contorno exterior redondeado
            drawRoundedRect(cr, bx, by, bodyW, bodyH, 3.0);
            cr.setLineWidth(1.2);
            cr.setSourceRGBA(1, 1, 1, this._charging ? 0.85 : 0.72);
            cr.stroke();

            // Terminal positivo derecho
            cr.setSourceRGBA(1, 1, 1, 0.72);
            drawRoundedRect(cr, bx + bodyW + 0.9, h * 0.5 - 2.0, 1.8, 4.0, 0.8);
            cr.fill();

            // Relleno interior según carga y estado
            const innerPad = 2.0;
            const maxFillW = Math.max(2, bodyW - innerPad * 2);
            const fillW = Math.max(2, maxFillW * (this._percent / 100));
            let rgb = [245, 248, 255];
            if (this._charging)
                rgb = ACCENTS.green.rgb;
            else if (this._percent <= 15)
                rgb = ACCENTS.red.rgb;
            else if (this._percent <= 25)
                rgb = ACCENTS.orange.rgb;

            drawRoundedRect(cr, bx + innerPad, by + innerPad, fillW, bodyH - innerPad * 2, 1.4);
            cr.setSourceRGBA(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 0.96);
            cr.fill();

            // Rayo blanco nítido centrado si está cargando
            if (this._charging) {
                const cx = bx + bodyW * 0.5;
                const cy = h * 0.5;
                cr.moveTo(cx + 1.1, cy - 3.6);
                cr.lineTo(cx - 2.2, cy + 0.4);
                cr.lineTo(cx + 0.2, cy + 0.4);
                cr.lineTo(cx - 1.1, cy + 3.6);
                cr.lineTo(cx + 2.2, cy - 0.4);
                cr.lineTo(cx - 0.2, cy - 0.4);
                cr.closePath();
                cr.setSourceRGBA(1, 1, 1, 0.98);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Icono de pulso de Monitor de actividad (centro-de-control.png).
 */
export const ActivityPulseGlyph = GObject.registerClass(
class ActivityPulseGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 16,
            height: 14,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const mid = h * 0.54;
            cr.setLineWidth(1.45);
            cr.setLineCap(1);
            cr.setLineJoin(1);
            cr.setSourceRGBA(1, 1, 1, 0.92);

            cr.moveTo(1.0, mid);
            cr.lineTo(w * 0.28, mid);
            cr.lineTo(w * 0.40, h * 0.18);
            cr.lineTo(w * 0.55, h * 0.86);
            cr.lineTo(w * 0.68, mid);
            cr.lineTo(w - 1.0, mid);
            cr.stroke();
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Icono velocímetro de PC Manager / Rendimiento (centro-de-control.png).
 */
export const SpeedometerGlyph = GObject.registerClass(
class SpeedometerGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 15,
            height: 15,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const cx = w * 0.5;
            const cy = h * 0.54;
            const r = Math.min(w, h) * 0.42;

            cr.setLineWidth(1.35);
            cr.setLineCap(1);
            cr.setSourceRGBA(1, 1, 1, 0.90);
            cr.arc(cx, cy, r, Math.PI * 0.78, Math.PI * 2.22);
            cr.stroke();

            // Aguja apuntando arriba-derecha
            cr.moveTo(cx, cy);
            cr.lineTo(cx + r * 0.62, cy - r * 0.50);
            cr.stroke();

            cr.arc(cx, cy, 1.5, 0, Math.PI * 2);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Lupa minimalista de búsqueda (DrawMagnifier de TopBar.cs).
 */
export const MagnifierGlyph = GObject.registerClass(
class MagnifierGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 14,
            height: 14,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            cr.setLineWidth(1.5);
            cr.setLineCap(1);
            cr.setSourceRGBA(1, 1, 1, 0.92);
            cr.arc(5.6, 5.6, 4.2, 0, Math.PI * 2);
            cr.stroke();
            cr.moveTo(8.8, 8.8);
            cr.lineTo(12.6, 12.6);
            cr.stroke();
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Icono de dos interruptores del Centro de Control (DrawControlCenter de TopBar.cs).
 */
export const ControlCenterGlyph = GObject.registerClass(
class ControlCenterGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 16,
            height: 15,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const sx = w / 16;
            const sy = h / 15;
            cr.scale(sx, sy);

            const drawToggle = (y, knobRight) => {
                const x = 1.2;
                const tw = 13.6;
                const th = 5.4;
                const r = th * 0.5;
                drawRoundedRect(cr, x, y, tw, th, r);
                cr.setLineWidth(1.25);
                cr.setSourceRGBA(1, 1, 1, 0.90);
                cr.stroke();

                const kx = knobRight ? x + tw - r : x + r;
                cr.arc(kx, y + r, 1.85, 0, Math.PI * 2);
                cr.setSourceRGBA(1, 1, 1, 0.96);
                cr.fill();
            };

            drawToggle(1.6, true);
            drawToggle(8.0, false);
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Campana de notificaciones (DrawBell de TopBar.cs).
 */
export const BellGlyph = GObject.registerClass(
class BellGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 15,
            height: 15,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            cr.setSourceRGBA(1, 1, 1, 0.92);
            cr.newSubPath();
            cr.arc(7.5, 5.4, 4.1, Math.PI, Math.PI * 2);
            cr.lineTo(12.2, 10.6);
            cr.lineTo(13.2, 11.4);
            cr.lineTo(1.8, 11.4);
            cr.lineTo(2.8, 10.6);
            cr.closePath();
            cr.fill();

            cr.arc(7.5, 12.6, 1.6, 0, Math.PI);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});

/**
 * Avatar circular de usuario con iniciales sobre degradado azul WinOs
 * (usado cuando la cuenta no tiene archivo de foto ~/.face / AccountsService).
 */
export const UserAvatarGlyph = GObject.registerClass(
class UserAvatarGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 19,
            height: 19,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._initials = this._computeInitials();
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    _computeInitials() {
        const raw = (GLib.get_real_name() || GLib.get_user_name() || 'U').trim();
        const clean = raw === 'Unknown' ? (GLib.get_user_name() || 'U') : raw;
        const parts = clean.split(/\s+/).filter(Boolean);
        if (parts.length >= 2)
            return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
        return clean.slice(0, 2).toUpperCase();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            const cx = w * 0.5;
            const cy = h * 0.5;
            const r = Math.min(w, h) * 0.5 - 0.6;

            cr.arc(cx, cy, r, 0, Math.PI * 2);
            cr.setSourceRGBA(10 / 255, 132 / 255, 255 / 255, 0.90);
            cr.fill();

            cr.setSourceRGBA(1, 1, 1, 0.96);
            cr.selectFontFace('Sans', 0, 1);
            cr.setFontSize(8.2);
            const ext = cr.textExtents(this._initials);
            cr.moveTo(cx - ext.width * 0.5 - ext.x_bearing, cy - ext.height * 0.5 - ext.y_bearing);
            cr.showText(this._initials);

            cr.newPath();
            cr.arc(cx, cy, r, 0, Math.PI * 2);
            cr.setLineWidth(1.0);
            cr.setSourceRGBA(1, 1, 1, 0.34);
            cr.stroke();
        } finally {
            cr.$dispose();
        }
    }

    destroy() {
        if (this._repaintId) {
            this.disconnect(this._repaintId);
            this._repaintId = 0;
        }
        super.destroy();
    }
});
