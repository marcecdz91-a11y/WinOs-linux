// Reloj estilo Apple de 60 marcas perimetrales para WinOs-linux (Fase 3).
// Implementación fiel a PerimeterPoint, DrawClockTicks, DrawTallTime y Digital
// de ..\WinOs\mac-dock\DesktopWidgetsDraw.cs y docs/design-reference.md:
//   - 60 marcas distribuidas por longitud de arco exacta sobre el perímetro redondeado
//     empezando en las 12 en punto y proyectadas hacia el interior con normal entrante.
//   - Medidas exactas 1×1 (136×136), 2×1 (286×136) y 2×2 (286×286).
//   - Hora digital condensada (scaleX = 0.80–0.82) con ajuste óptico de ':' (-0.055 × px)
//     y soporte 12 h / 24 h.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import {clamp, resolveFontFamily} from '../../core/tokens.js';

const DAYS_LONG_ES = [
    'domingo',
    'lunes',
    'martes',
    'miércoles',
    'jueves',
    'viernes',
    'sábado',
];

const MONTHS_LONG_ES = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
];

function capitalizeEs(str) {
    if (!str || str.length === 0)
        return '';
    return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatLongDateEs(dt) {
    const dow = DAYS_LONG_ES[dt.get_day_of_week() % 7] ?? '';
    const day = dt.get_day_of_month();
    const mon = MONTHS_LONG_ES[dt.get_month() - 1] ?? '';
    return capitalizeEs(`${dow}, ${day} de ${mon}`);
}

/**
 * Recorre el rectángulo redondeado en sentido horario por longitud de arco exacta
 * comenzando en las 12 en punto (tx + tw/2, ty).
 * Retorna el punto exterior (px, py) y la normal unitaria entrante (nx, ny).
 */
export function perimeterPoint(tx, ty, tw, th, rc, dist) {
    const lh = Math.max(0.0, tw - 2.0 * rc);
    const lv = Math.max(0.0, th - 2.0 * rc);
    const la = Math.PI * 0.5 * rc;
    const halfTop = lh * 0.5;
    const cx = tx + tw * 0.5;

    let d = dist;
    if (d < halfTop)
        return {px: cx + d, py: ty, nx: 0, ny: 1};
    d -= halfTop;

    if (d < la) {
        const a = -Math.PI * 0.5 + d / rc;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        return {px: tx + tw - rc + rc * ca, py: ty + rc + rc * sa, nx: -ca, ny: -sa};
    }
    d -= la;

    if (d < lv)
        return {px: tx + tw, py: ty + rc + d, nx: -1, ny: 0};
    d -= lv;

    if (d < la) {
        const a = d / rc;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        return {px: tx + tw - rc + rc * ca, py: ty + th - rc + rc * sa, nx: -ca, ny: -sa};
    }
    d -= la;

    if (d < lh)
        return {px: tx + tw - rc - d, py: ty + th, nx: 0, ny: -1};
    d -= lh;

    if (d < la) {
        const a = Math.PI * 0.5 + d / rc;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        return {px: tx + rc + rc * ca, py: ty + th - rc + rc * sa, nx: -ca, ny: -sa};
    }
    d -= la;

    if (d < lv)
        return {px: tx, py: ty + th - rc - d, nx: 1, ny: 0};
    d -= lv;

    if (d < la) {
        const a = Math.PI + d / rc;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        return {px: tx + rc + rc * ca, py: ty + rc + rc * sa, nx: -ca, ny: -sa};
    }
    d -= la;

    return {px: tx + rc + d, py: ty, nx: 0, ny: 1};
}

function drawClockTicks(cr, w, h, sizeCode, second, activeRgba, inactiveRgba) {
    const isLarge = sizeCode === 2;
    const inset = isLarge ? 13.0 : 8.5;
    const rcBase = isLarge ? 22.0 : 14.5;
    const tickLen = isLarge ? 11.0 : 6.8;
    const stroke = isLarge ? 2.35 : 1.72;

    const tx = inset;
    const ty = inset;
    const tw = w - inset * 2.0;
    const th = h - inset * 2.0;
    const rc = clamp(rcBase, 4.0, Math.min(tw, th) * 0.45);
    const lh = Math.max(0.0, tw - 2.0 * rc);
    const lv = Math.max(0.0, th - 2.0 * rc);
    const perimeter = 2.0 * lh + 2.0 * lv + 2.0 * Math.PI * rc;

    cr.save();
    cr.setLineCap(1); // CAIRO_LINE_CAP_ROUND
    cr.setLineWidth(stroke);

    for (let i = 0; i < 60; i++) {
        const pt = perimeterPoint(tx, ty, tw, th, rc, (i * perimeter) / 60.0);
        const isActive = i <= second;
        const isCurrent = i === second;
        const c = isActive ? activeRgba : inactiveRgba;
        cr.setSourceRGBA(c[0], c[1], c[2], isCurrent ? 1.0 : c[3]);
        cr.moveTo(pt.px, pt.py);
        cr.lineTo(pt.px + pt.nx * tickLen, pt.py + pt.ny * tickLen);
        cr.stroke();
    }
    cr.restore();
}

function makeLayout(cr, text, px, weight = 'Bold') {
    const layout = PangoCairo.create_layout(cr);
    const family = resolveFontFamily();
    const desc = Pango.FontDescription.from_string(`${family} ${weight} ${px}px`);
    layout.set_font_description(desc);
    layout.set_text(text, -1);
    return layout;
}

function drawCenteredText(cr, text, px, weight, rgbaArr, x, y, w, h) {
    if (!text)
        return;
    const layout = makeLayout(cr, text, px, weight);
    const [lw, lh] = layout.get_pixel_size();
    const dx = x + (w - lw) * 0.5;
    const dy = y + (h - lh) * 0.5;

    cr.save();
    cr.setSourceRGBA(rgbaArr[0], rgbaArr[1], rgbaArr[2], rgbaArr[3]);
    cr.moveTo(dx, dy);
    PangoCairo.show_layout(cr, layout);
    cr.restore();
}

/**
 * Hora condensada estilo Apple (DrawTallTime) con ajuste óptico del separador ':'
 * elevado -0.055 × px respecto a los dígitos.
 */
function drawTallTime(cr, text, px, scaleX, rgbaArr, boxX, boxY, boxW, boxH) {
    if (!text)
        return;

    const colonIdx = text.indexOf(':');
    const hasColon = colonIdx > 0 && colonIdx < text.length - 1;

    let leftLayout = null;
    let colonLayout = null;
    let rightLayout = null;
    let fullLayout = null;

    let wLeft = 0;
    let wColon = 0;
    let wRight = 0;
    let totalW = 0;
    let lineH = px;

    if (hasColon) {
        leftLayout = makeLayout(cr, text.slice(0, colonIdx), px, 'Bold');
        colonLayout = makeLayout(cr, ':', px, 'Bold');
        rightLayout = makeLayout(cr, text.slice(colonIdx + 1), px, 'Bold');
        const [lw, lh] = leftLayout.get_pixel_size();
        const [cw] = colonLayout.get_pixel_size();
        const [rw] = rightLayout.get_pixel_size();
        wLeft = lw;
        wColon = cw;
        wRight = rw;
        totalW = wLeft + wColon + wRight;
        lineH = lh;
    } else {
        fullLayout = makeLayout(cr, text, px, 'Bold');
        const [fw, fh] = fullLayout.get_pixel_size();
        totalW = fw;
        lineH = fh;
    }

    let sx = scaleX;
    if (totalW > 0 && totalW * sx > boxW)
        sx = Math.max(0.64, boxW / totalW);

    const cx = boxX + boxW * 0.5;
    const cy = boxY + boxH * 0.5;
    const startX = cx - totalW * 0.5;
    const baseY = cy - lineH * 0.5 + px * 0.03;

    cr.save();
    cr.translate(cx, cy);
    cr.scale(sx, 1.0);
    cr.translate(-cx, -cy);
    cr.setSourceRGBA(rgbaArr[0], rgbaArr[1], rgbaArr[2], rgbaArr[3]);

    if (hasColon) {
        cr.moveTo(startX, baseY);
        PangoCairo.show_layout(cr, leftLayout);

        // Ajuste óptico exacto del separador ':' (-0.055 × px)
        cr.moveTo(startX + wLeft, baseY - px * 0.055);
        PangoCairo.show_layout(cr, colonLayout);

        cr.moveTo(startX + wLeft + wColon, baseY);
        PangoCairo.show_layout(cr, rightLayout);
    } else {
        cr.moveTo(startX, baseY);
        PangoCairo.show_layout(cr, fullLayout);
    }

    cr.restore();
}

export const AppleClockCanvas = GObject.registerClass(
class AppleClockCanvas extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
            x_expand: true,
            y_expand: true,
        });
        this._sizeCode = options.sizeCode ?? 0;
        this._use24h = options.use24h ?? true;
        this._clearMode = options.clearMode ?? true;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    configure({sizeCode, use24h, clearMode}) {
        if (typeof sizeCode === 'number')
            this._sizeCode = sizeCode;
        if (typeof use24h === 'boolean')
            this._use24h = use24h;
        if (typeof clearMode === 'boolean')
            this._clearMode = clearMode;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            if (w < 40 || h < 40)
                return;

            const now = GLib.DateTime.new_now_local();
            if (!now)
                return;

            const hour24 = now.get_hour();
            const minute = now.get_minute();
            const second = now.get_second();
            const minStr = minute < 10 ? `0${minute}` : `${minute}`;

            let timeText;
            let ampm = '';
            if (this._use24h) {
                const hrStr = hour24 < 10 ? `0${hour24}` : `${hour24}`;
                timeText = `${hrStr}:${minStr}`;
            } else {
                const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
                timeText = `${h12}:${minStr}`;
                ampm = hour24 < 12 ? 'AM' : 'PM';
            }

            const activeTick = this._clearMode ? [1, 1, 1, 0.97] : [1, 1, 1, 0.95];
            const inactiveTick = this._clearMode ? [1, 1, 1, 0.29] : [1, 1, 1, 0.27];
            const timeInk = [1, 1, 1, 0.99];
            const subInk = this._clearMode ? [1, 1, 1, 0.80] : [1, 1, 1, 0.62];

            drawClockTicks(cr, w, h, this._sizeCode, second, activeTick, inactiveTick);

            if (this._sizeCode === 0) {
                const pad = 20;
                const innerW = w - pad * 2;
                if (this._use24h) {
                    drawTallTime(cr, timeText, 44, 0.80, timeInk, pad, 22, innerW, h - 44);
                } else {
                    drawTallTime(cr, timeText, 39, 0.80, timeInk, pad, 24, innerW, 56);
                    drawCenteredText(cr, ampm, 11.5, 'Bold', subInk, pad, 82, innerW, 18);
                }
                return;
            }

            if (this._sizeCode === 1) {
                const pad = 24;
                const innerW = w - pad * 2;
                const longDate = formatLongDateEs(now);
                drawTallTime(cr, timeText, 56, 0.82, timeInk, pad, 20, innerW, 62);
                const sub = this._use24h ? longDate : `${ampm}  ·  ${longDate}`;
                drawCenteredText(cr, sub, 12, 'Bold', subInk, pad, 86, innerW, 20);
                return;
            }

            // 2×2 (286×286)
            const bigPad = 30;
            const bigW = w - bigPad * 2;
            const longDate = formatLongDateEs(now);
            drawTallTime(cr, timeText, 88, 0.80, timeInk, bigPad, 62, bigW, 102);
            if (!this._use24h)
                drawCenteredText(cr, ampm, 16, 'Bold', subInk, bigPad, 168, bigW, 22);
            drawCenteredText(cr, longDate, 14.5, 'Bold', subInk, bigPad, this._use24h ? 182 : 198, bigW, 24);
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
