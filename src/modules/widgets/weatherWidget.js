// Widget «Tiempo» Liquid Glass en Cairo (1×1, 2×1 y 2×2) + glifo de clima reutilizable
// para la barra superior, fiel a ..\WinOs\mac-dock\WeatherArt.cs y DesktopWidgetsDraw.cs.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import {ACCENTS, clamp, resolveFontFamily} from '../../core/tokens.js';
import {formatTemp, formatWind, weatherConditionEs} from '../../core/weather.js';

const SHORT_DAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function drawRoundedRect(cr, x, y, w, h, r) {
    const rad = clamp(r, 0, Math.min(w, h) * 0.5);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI * 0.5, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI * 0.5);
    cr.arc(x + rad, y + h - rad, rad, Math.PI * 0.5, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

function drawText(cr, text, px, weight, rgbaArr, x, y, w, h, align = 'left') {
    if (!text)
        return;
    const layout = PangoCairo.create_layout(cr);
    const desc = Pango.FontDescription.from_string(`${resolveFontFamily()} ${weight} ${px}px`);
    layout.set_font_description(desc);
    layout.set_ellipsize(Pango.EllipsizeMode.END);
    layout.set_width(Math.max(1, Math.round(w * Pango.SCALE)));
    layout.set_text(String(text), -1);

    const [lw, lh] = layout.get_pixel_size();
    let dx = x;
    if (align === 'center')
        dx = x + (w - lw) * 0.5;
    else if (align === 'right')
        dx = x + w - lw;
    const dy = y + (h - lh) * 0.5;

    cr.save();
    cr.setSourceRGBA(rgbaArr[0], rgbaArr[1], rgbaArr[2], rgbaArr[3]);
    cr.moveTo(dx, dy);
    PangoCairo.show_layout(cr, layout);
    cr.newPath();
    cr.restore();
}

function drawSun(cr, x, y, k, alpha) {
    cr.save();
    cr.newPath();
    cr.setSourceRGBA(1.0, 214 / 255, 10 / 255, alpha);
    cr.newSubPath();
    cr.arc(x, y, 5.0 * k, 0, Math.PI * 2);
    cr.fill();

    cr.setLineWidth(1.9 * k);
    cr.setLineCap(1);
    for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        cr.moveTo(x + ca * 7.6 * k, y + sa * 7.6 * k);
        cr.lineTo(x + ca * 10.2 * k, y + sa * 10.2 * k);
        cr.stroke();
    }
    cr.restore();
}

function drawMoon(cr, x, y, k, alpha, stars = true) {
    cr.save();
    cr.setSourceRGBA(242 / 255, 240 / 255, 230 / 255, alpha);
    cr.newSubPath();
    cr.arc(x, y, 7.8 * k, 0.25, Math.PI * 1.62);
    cr.arcNegative(x + 3.6 * k, y - 2.4 * k, 6.2 * k, Math.PI * 1.48, 0.35);
    cr.closePath();
    cr.fill();

    if (stars) {
        const star = (sx, sy, r) => {
            const q = r * 0.25;
            cr.newSubPath();
            cr.moveTo(sx, sy - r);
            cr.lineTo(sx + q, sy - q);
            cr.lineTo(sx + r, sy);
            cr.lineTo(sx + q, sy + q);
            cr.lineTo(sx, sy + r);
            cr.lineTo(sx - q, sy + q);
            cr.lineTo(sx - r, sy);
            cr.lineTo(sx - q, sy - q);
            cr.closePath();
            cr.fill();
        };
        star(x + 5.8 * k, y - 5.6 * k, 2.7 * k);
        star(x + 9.2 * k, y - 0.8 * k, 1.7 * k);
    }
    cr.restore();
}

function drawCloud(cr, x, y, k, shadeRgb, alpha) {
    cr.save();
    cr.newPath();
    cr.setSourceRGBA(shadeRgb[0] / 255, shadeRgb[1] / 255, shadeRgb[2] / 255, alpha);
    cr.newSubPath();
    cr.arc(x - 6.0 * k, y + 2.8 * k, 4.8 * k, 0, Math.PI * 2);
    cr.newSubPath();
    cr.arc(x - 0.6 * k, y - 1.4 * k, 6.2 * k, 0, Math.PI * 2);
    cr.newSubPath();
    cr.arc(x + 5.8 * k, y + 2.0 * k, 5.2 * k, 0, Math.PI * 2);
    cr.fill();
    drawRoundedRect(cr, x - 9.4 * k, y + 2.0 * k, 19.2 * k, 5.6 * k, 2.6 * k);
    cr.fill();
    cr.restore();
}

/**
 * Dibuja un ícono climático vectorial limpio en Cairo (fiel a WxArt.Icon).
 */
export function drawWeatherIcon(cr, code, isDay, cx, cy, scale = 1.0, alpha = 0.96) {
    const c = Number(code) || 0;
    cr.save();
    cr.newPath();
    cr.translate(cx, cy);
    cr.scale(scale, scale);

    const white = [252, 253, 255];
    const shade = [216, 224, 236];
    const dark = [170, 182, 198];

    if (c === 0) {
        if (isDay)
            drawSun(cr, 0, 0, 1.0, alpha);
        else
            drawMoon(cr, -1.0, 0, 1.0, alpha, true);
    } else if (c <= 2) {
        if (isDay)
            drawSun(cr, -3.5, -3.8, 0.76, alpha);
        else
            drawMoon(cr, -3.5, -3.8, 0.74, alpha, false);
        drawCloud(cr, 2.0, 2.2, 0.86, white, alpha);
    } else if (c === 3) {
        drawCloud(cr, 3.8, -3.0, 0.68, dark, alpha * 0.9);
        drawCloud(cr, -1.2, 1.4, 0.96, white, alpha);
    } else if (c <= 48) {
        drawCloud(cr, 0, -3.6, 0.88, shade, alpha);
        cr.setLineWidth(1.8);
        cr.setLineCap(1);
        cr.setSourceRGBA(220 / 255, 228 / 255, 240 / 255, alpha * 0.88);
        cr.moveTo(-8.5, 6.2);
        cr.lineTo(7.0, 6.2);
        cr.stroke();
        cr.moveTo(-6.0, 9.8);
        cr.lineTo(8.5, 9.8);
        cr.stroke();
    } else {
        const isSnow = (c >= 71 && c <= 77) || c === 85 || c === 86;
        const isThunder = c >= 95;
        const isDrizzle = c <= 57;

        drawCloud(cr, 0, -3.8, 0.88, isThunder ? shade : white, alpha);

        if (isThunder) {
            cr.setSourceRGBA(1.0, 214 / 255, 10 / 255, alpha);
            cr.moveTo(0.4, 0.5);
            cr.lineTo(-3.8, 6.8);
            cr.lineTo(-0.4, 6.8);
            cr.lineTo(-2.2, 12.6);
            cr.lineTo(4.6, 4.4);
            cr.lineTo(1.2, 4.4);
            cr.lineTo(3.2, 0.5);
            cr.closePath();
            cr.fill();

            cr.setLineWidth(1.6);
            cr.setLineCap(1);
            cr.setSourceRGBA(100 / 255, 210 / 255, 1.0, alpha);
            cr.moveTo(-6.0, 6.2);
            cr.lineTo(-7.6, 10.0);
            cr.stroke();
            cr.moveTo(7.4, 6.2);
            cr.lineTo(5.8, 10.0);
            cr.stroke();
        } else if (isSnow) {
            cr.setLineWidth(1.25);
            cr.setLineCap(1);
            cr.setSourceRGBA(1, 1, 1, alpha);
            for (let i = -1; i <= 1; i++) {
                const sx = i * 6.2;
                const sy = i === 0 ? 9.6 : 7.4;
                for (let s = 0; s < 3; s++) {
                    const a = (s * Math.PI) / 3 + Math.PI * 0.5;
                    const dx = Math.cos(a) * 2.2;
                    const dy = Math.sin(a) * 2.2;
                    cr.moveTo(sx - dx, sy - dy);
                    cr.lineTo(sx + dx, sy + dy);
                    cr.stroke();
                }
            }
        } else {
            cr.setLineWidth(isDrizzle ? 1.5 : 1.9);
            cr.setLineCap(1);
            cr.setSourceRGBA(100 / 255, 210 / 255, 1.0, alpha);
            for (let i = -1; i <= 1; i++) {
                const rx = i * 5.8 + 0.8;
                cr.moveTo(rx, 6.0);
                cr.lineTo(rx - 1.6, isDrizzle ? 8.6 : 10.8);
                cr.stroke();
            }
        }
    }
    cr.restore();
}

function parseHourLabel(isoStr, isFirst) {
    if (isFirst)
        return 'Ahora';
    if (typeof isoStr !== 'string')
        return '--';
    const m = isoStr.match(/T(\d{2}):/);
    return m ? `${m[1]}h` : '--';
}

function parseDayShort(isoDate, idx) {
    if (idx === 0)
        return 'Hoy';
    if (typeof isoDate !== 'string')
        return '--';
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n)))
        return '--';
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return SHORT_DAYS_ES[d.getDay()] ?? '--';
}

function findCurrentHourIndex(hourlyTime) {
    if (!Array.isArray(hourlyTime) || hourlyTime.length === 0)
        return 0;
    const now = GLib.DateTime.new_now_local();
    if (!now)
        return 0;
    const nowKey = now.format('%Y-%m-%dT%H') ?? '';
    for (let i = 0; i < hourlyTime.length; i++) {
        if (typeof hourlyTime[i] === 'string' && hourlyTime[i].slice(0, 13) >= nowKey)
            return i;
    }
    return 0;
}

/**
 * Widget compacto «Tiempo» (1×1, 2×1 y 2×2) en Cairo.
 */
export const WeatherWidgetCanvas = GObject.registerClass(
class WeatherWidgetCanvas extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
            x_expand: true,
            y_expand: true,
        });
        this._sizeCode = options.sizeCode ?? 1;
        this._snapshot = options.snapshot ?? null;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    configure({sizeCode, snapshot}) {
        if (typeof sizeCode === 'number')
            this._sizeCode = sizeCode;
        if (snapshot !== undefined)
            this._snapshot = snapshot;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            if (w < 40 || h < 40)
                return;

            const snap = this._snapshot;
            const d = snap?.data ?? null;
            const unit = snap?.unit ?? 'c';
            const status = snap?.status ?? 'loading';
            const placeName = d?.place || snap?.place?.city || 'Tiempo';

            const ink = [1, 1, 1, 0.98];
            const dim = [1, 1, 1, 0.74];
            const rainBlue = [143 / 255, 224 / 255, 1.0, 0.96];

            if (!d || !Array.isArray(d.dailyMax) || d.dailyMax.length === 0) {
                drawWeatherIcon(cr, 2, true, w * 0.5, h * 0.36, this._sizeCode === 0 ? 1.35 : 1.65, 0.92);
                drawText(cr, placeName, this._sizeCode === 0 ? 12.5 : 14, 'Bold', ink, 10, h * 0.54, w - 20, 18, 'center');
                const msg = status === 'offline'
                    ? 'Sin conexión'
                    : (status === 'error' ? 'Sin datos de Open-Meteo' : 'Cargando tiempo…');
                drawText(cr, msg, 10.5, 'Normal', dim, 10, h * 0.69, w - 20, 16, 'center');
                return;
            }

            const cond = weatherConditionEs(d.code);
            const tempStr = formatTemp(d.temp, unit);
            const maxStr = formatTemp(d.dailyMax[0], unit);
            const minStr = formatTemp(d.dailyMin[0], unit);
            const rainToday = Array.isArray(d.dailyRain) && d.dailyRain.length > 0 ? Number(d.dailyRain[0]) || 0 : 0;

            // ---------- 1×1 (136×136) ----------
            if (this._sizeCode === 0) {
                drawText(cr, placeName, 12, 'Bold', ink, 12, 10, w - 42, 17, 'left');
                drawWeatherIcon(cr, d.code, d.isDay, w - 23, 24, 0.85, 0.98);
                drawText(cr, tempStr, 34, 'Normal', ink, 11, 28, w - 22, 42, 'left');
                drawText(cr, cond, cond.length > 15 ? 10 : 11, 'Bold', ink, 12, 86, w - 24, 16, 'left');
                const subLine = rainToday >= 20
                    ? `Lluvia ${rainToday}% · ${maxStr}/${minStr}`
                    : `Máx:${maxStr} Mín:${minStr}`;
                drawText(cr, subLine, 10, 'Normal', rainToday >= 20 ? rainBlue : dim, 12, 105, w - 24, 16, 'left');
                return;
            }

            // ---------- Bloque superior común para 2×1 y 2×2 ----------
            drawText(cr, placeName, 13, 'Bold', ink, 14, 10, 148, 18, 'left');
            drawText(cr, tempStr, 32, 'Normal', ink, 12, 26, 108, 38, 'left');
            drawWeatherIcon(cr, d.code, d.isDay, w - 26, 22, 0.90, 0.98);
            drawText(cr, cond, 11, 'Bold', ink, 112, 34, w - 126, 16, 'right');
            const rangeText = rainToday >= 20
                ? `Lluvia ${rainToday}% · ${maxStr}/${minStr}`
                : `Máx:${maxStr}  Mín:${minStr}`;
            drawText(cr, rangeText, 10.5, 'Normal', rainToday >= 20 ? rainBlue : dim, 108, 50, w - 122, 16, 'right');

            // Franja horaria (6 columnas)
            const firstH = findCurrentHourIndex(d.hourlyTime);
            const hourCount = Math.min(6, Math.max(0, (d.hourlyTime?.length ?? 0) - firstH));
            const stripY = this._sizeCode === 2 ? 96 : 72;
            const colW = (w - 20) / 6.0;

            if (this._sizeCode === 2) {
                // Banda compacta de métricas actuales en 2×2 (Lluvia · Humedad · Viento)
                const metrics = `Lluvia ${rainToday}%   ·   Humedad ${Math.round(d.humidity || 0)}%   ·   Viento ${formatWind(d.wind, unit)}`;
                cr.save();
                drawRoundedRect(cr, 14, 68, w - 28, 22, 8);
                cr.setSourceRGBA(1, 1, 1, 0.08);
                cr.fill();
                cr.restore();
                drawText(cr, metrics, 10, 'Bold', dim, 18, 69, w - 36, 20, 'center');
            }

            for (let i = 0; i < hourCount; i++) {
                const k = firstH + i;
                const cx = 10 + i * colW;
                const hLbl = parseHourLabel(d.hourlyTime[k], i === 0);
                const hCode = i === 0 ? d.code : (d.hourlyCode?.[k] ?? d.code);
                const hDay = i === 0 ? d.isDay : ((d.hourlyDay?.[k] ?? 1) > 0);
                const hTemp = i === 0 ? d.temp : (d.hourlyTemp?.[k] ?? d.temp);
                drawText(cr, hLbl, 9.8, 'Bold', dim, cx, stripY, colW, 14, 'center');
                drawWeatherIcon(cr, hCode, hDay, cx + colW * 0.5, stripY + 25, 0.68, 0.96);
                drawText(cr, formatTemp(hTemp, unit), 11, 'Bold', ink, cx, stripY + 39, colW, 16, 'center');
            }

            if (this._sizeCode !== 2)
                return;

            // ---------- Pronóstico de 5 días en 2×2 ----------
            const divY = 156;
            cr.save();
            cr.setLineWidth(1.0);
            cr.setSourceRGBA(1, 1, 1, 0.16);
            cr.moveTo(14, divY);
            cr.lineTo(w - 14, divY);
            cr.stroke();
            cr.restore();

            const days = Math.min(5, d.dailyTime?.length ?? 0, d.dailyMax?.length ?? 0);
            let weekLo = Infinity;
            let weekHi = -Infinity;
            for (let i = 0; i < days; i++) {
                weekLo = Math.min(weekLo, Number(d.dailyMin[i]));
                weekHi = Math.max(weekHi, Number(d.dailyMax[i]));
            }
            const span = Math.max(1, weekHi - weekLo);

            for (let i = 0; i < days; i++) {
                const ry = divY + 6 + i * 24;
                const dRain = Number(d.dailyRain?.[i]) || 0;
                drawText(cr, parseDayShort(d.dailyTime[i], i), 11, 'Bold', ink, 14, ry, 44, 22, 'left');
                drawWeatherIcon(cr, d.dailyCode?.[i] ?? 0, true, 72, ry + 11, 0.64, 0.96);
                if (dRain >= 20)
                    drawText(cr, `${dRain}%`, 9, 'Bold', rainBlue, 85, ry, 28, 22, 'left');
                drawText(cr, formatTemp(d.dailyMin[i], unit), 11, 'Normal', dim, 114, ry, 34, 22, 'right');

                const barX = 156;
                const barW = 72;
                const barY = ry + 9;
                const barH = 4;
                cr.save();
                drawRoundedRect(cr, barX, barY, barW, barH, 2);
                cr.setSourceRGBA(1, 1, 1, 0.18);
                cr.fill();

                const fromX = barX + ((Number(d.dailyMin[i]) - weekLo) / span) * barW;
                const segW = Math.max(6, ((Number(d.dailyMax[i]) - Number(d.dailyMin[i])) / span) * barW);
                drawRoundedRect(cr, fromX, barY, Math.min(barW - (fromX - barX), segW), barH, 2);
                cr.setSourceRGBA(ACCENTS.orange.rgb[0] / 255, ACCENTS.orange.rgb[1] / 255, ACCENTS.orange.rgb[2] / 255, 0.95);
                cr.fill();
                cr.restore();

                drawText(cr, formatTemp(d.dailyMax[i], unit), 11, 'Bold', ink, 232, ry, 40, 22, 'right');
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
 * Mini ícono vectorial de clima para la barra superior (18×18 px).
 */
export const WeatherBarGlyph = GObject.registerClass(
class WeatherBarGlyph extends St.DrawingArea {
    _init() {
        super._init({
            reactive: false,
            width: 18,
            height: 18,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._code = 2;
        this._isDay = true;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    setWeather(code, isDay) {
        const c = Number(code) || 0;
        const d = Boolean(isDay);
        if (c === this._code && d === this._isDay)
            return;
        this._code = c;
        this._isDay = d;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            drawWeatherIcon(cr, this._code, this._isDay, w * 0.5, h * 0.5, 0.66, 0.95);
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
