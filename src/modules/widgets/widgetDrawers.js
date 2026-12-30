// Dibujadores Cairo de widgets compactos de escritorio: Calendario (1×1 / 2×1 / 2×2)
// y Monitor de sistema / Batería (anillos reales de CPU, RAM y batería), fieles a
// ..\WinOs\mac-dock\DesktopWidgetsDraw.cs y docs/design-reference.md.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import St from 'gi://St';

import {ACCENTS, clamp, resolveFontFamily} from '../../core/tokens.js';

const MONTHS_UPPER_ES = [
    'ENERO',
    'FEBRERO',
    'MARZO',
    'ABRIL',
    'MAYO',
    'JUNIO',
    'JULIO',
    'AGOSTO',
    'SEPTIEMBRE',
    'OCTUBRE',
    'NOVIEMBRE',
    'DICIEMBRE',
];

const MONTHS_TITLE_ES = [
    'Enero',
    'Febrero',
    'Marzo',
    'Abril',
    'Mayo',
    'Junio',
    'Julio',
    'Agosto',
    'Septiembre',
    'Octubre',
    'Noviembre',
    'Diciembre',
];

const DAYS_UPPER_ES = [
    'DOMINGO',
    'LUNES',
    'MARTES',
    'MIÉRCOLES',
    'JUEVES',
    'VIERNES',
    'SÁBADO',
];

const DAY_INITIALS_MON = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

function daysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
}

function drawTextBox(cr, text, px, weight, rgbaArr, x, y, w, h, align = 'left') {
    if (!text)
        return;
    const layout = PangoCairo.create_layout(cr);
    const desc = Pango.FontDescription.from_string(`${resolveFontFamily()} ${weight} ${px}px`);
    layout.set_font_description(desc);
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
    cr.restore();
}

function drawRoundedRect(cr, x, y, w, h, r) {
    const rad = clamp(r, 0, Math.min(w, h) * 0.5);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI * 0.5, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI * 0.5);
    cr.arc(x + rad, y + h - rad, rad, Math.PI * 0.5, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

function drawMonthGrid(cr, x, y, w, h, year, monthIndex, todayDay) {
    const firstJs = new Date(year, monthIndex, 1).getDay();
    const lead = (firstJs + 6) % 7; // Lunes = 0
    const days = daysInMonth(year, monthIndex);
    const rows = Math.ceil((lead + days) / 7);
    const cw = w / 7.0;
    const rh = h / (rows + 1);
    const px = Math.min(13.5, Math.min(rh * 0.64, cw * 0.56));

    const ink = [1, 1, 1, 0.96];
    const dim = [1, 1, 1, 0.55];
    const red = [ACCENTS.red.rgb[0] / 255, ACCENTS.red.rgb[1] / 255, ACCENTS.red.rgb[2] / 255, 0.98];

    for (let i = 0; i < 7; i++) {
        drawTextBox(
            cr,
            DAY_INITIALS_MON[i],
            Math.max(7.5, px * 0.88),
            'Bold',
            dim,
            x + i * cw - 2,
            y,
            cw + 4,
            rh,
            'center'
        );
    }

    for (let d = 1; d <= days; d++) {
        const k = lead + d - 1;
        const col = k % 7;
        const row = Math.floor(k / 7) + 1;
        const cx = x + col * cw;
        const cy = y + row * rh;
        const isToday = d === todayDay;
        const isWeekend = col === 5 || col === 6;

        if (isToday) {
            const rad = Math.min(cw, rh) * 0.46;
            cr.save();
            cr.setSourceRGBA(red[0], red[1], red[2], red[3]);
            cr.arc(cx + cw * 0.5, cy + rh * 0.5, rad, 0, Math.PI * 2);
            cr.fill();
            cr.restore();
        }

        drawTextBox(
            cr,
            `${d}`,
            px,
            isToday ? 'Bold' : 'Normal',
            isToday ? [1, 1, 1, 1] : (isWeekend ? dim : ink),
            cx - 3,
            cy,
            cw + 6,
            rh,
            'center'
        );
    }
}

/**
 * Widget Calendario compacto (1×1, 2×1 y 2×2) fiel a Month/Grid de DesktopWidgetsDraw.cs.
 */
export const CalendarWidgetCanvas = GObject.registerClass(
class CalendarWidgetCanvas extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
            x_expand: true,
            y_expand: true,
        });
        this._sizeCode = options.sizeCode ?? 0;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    configure({sizeCode}) {
        if (typeof sizeCode === 'number')
            this._sizeCode = sizeCode;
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

            const year = now.get_year();
            const monthIdx = now.get_month() - 1;
            const day = now.get_day_of_month();
            const dow = now.get_day_of_week() % 7;

            const red = [ACCENTS.red.rgb[0] / 255, ACCENTS.red.rgb[1] / 255, ACCENTS.red.rgb[2] / 255, 0.98];
            const ink = [1, 1, 1, 0.97];
            const dim = [1, 1, 1, 0.72];

            if (this._sizeCode === 0) {
                drawTextBox(cr, MONTHS_UPPER_ES[monthIdx], 10.5, 'Bold', red, 12, 9, w - 24, 15, 'left');
                drawMonthGrid(cr, 9, 26, w - 18, h - 34, year, monthIdx, day);
                return;
            }

            if (this._sizeCode === 1) {
                drawTextBox(cr, DAYS_UPPER_ES[dow], 11, 'Bold', red, 14, 16, 108, 16, 'left');
                drawTextBox(cr, `${day}`, 46, 'Normal', ink, 12, 34, 108, 56, 'left');
                drawTextBox(cr, `${MONTHS_TITLE_ES[monthIdx]} ${year}`, 11.5, 'Normal', dim, 14, 98, 108, 18, 'left');
                drawMonthGrid(cr, 126, 12, w - 138, h - 22, year, monthIdx, day);
                return;
            }

            // 2×2
            const pad = 16;
            drawTextBox(cr, `${MONTHS_UPPER_ES[monthIdx]} ${year}`, 15.5, 'Bold', red, pad + 2, pad - 2, w - pad * 2, 24, 'left');
            const top = pad + 28;
            drawMonthGrid(cr, pad, top, w - pad * 2, h - top - pad, year, monthIdx, day);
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

function drawProgressRing(cr, cx, cy, rad, percent, rgb, centerText, showBolt = false) {
    const lineW = Math.max(3.6, rad * 0.21);
    const r = rad - lineW * 0.5;
    const pct = clamp(Math.round(percent), 0, 100);

    cr.save();
    cr.setLineWidth(lineW);
    cr.setSourceRGBA(1, 1, 1, 0.16);
    cr.arc(cx, cy, r, 0, Math.PI * 2);
    cr.stroke();

    const frac = clamp(pct / 100.0, 0.03, 1.0);
    const start = -Math.PI * 0.5;
    const end = start + Math.PI * 2 * frac;
    cr.setLineCap(1);
    cr.setSourceRGBA(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 0.96);
    cr.arc(cx, cy, r, start, end);
    cr.stroke();

    if (showBolt) {
        // Pequeño rayo verde en la parte inferior del anillo cuando está cargando
        const bx = cx;
        const by = cy + rad * 0.44;
        cr.setSourceRGBA(ACCENTS.green.rgb[0] / 255, ACCENTS.green.rgb[1] / 255, ACCENTS.green.rgb[2] / 255, 0.98);
        cr.moveTo(bx + 1.0, by - 4.0);
        cr.lineTo(bx - 2.4, by + 0.4);
        cr.lineTo(bx, by + 0.4);
        cr.lineTo(bx - 1.0, by + 4.0);
        cr.lineTo(bx + 2.4, by - 0.4);
        cr.lineTo(bx, by - 0.4);
        cr.closePath();
        cr.fill();
    }
    cr.restore();

    drawTextBox(
        cr,
        centerText,
        Math.max(9.5, rad * 0.45),
        'Bold',
        [1, 1, 1, 0.97],
        cx - rad,
        cy - rad * 0.45 - (showBolt ? 3 : 0),
        rad * 2,
        rad * 0.85,
        'center'
    );
}

/**
 * Widget Monitor de sistema y Batería (1×1, 2×1 y 2×2) con anillos Cairo de CPU, RAM y Batería.
 */
export const SystemWidgetCanvas = GObject.registerClass(
class SystemWidgetCanvas extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
            x_expand: true,
            y_expand: true,
        });
        this._sizeCode = options.sizeCode ?? 1;
        this._stats = {
            cpuPct: 0,
            ramPct: 0,
            ramDetail: '',
            uptimeLabel: '',
            batPresent: false,
            batPct: 100,
            batCharging: false,
        };
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    configure({sizeCode, stats}) {
        if (typeof sizeCode === 'number')
            this._sizeCode = sizeCode;
        if (stats)
            this._stats = stats;
        this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            const [w, h] = this.get_surface_size();
            if (w < 40 || h < 40)
                return;

            const s = this._stats;
            const ink = [1, 1, 1, 0.96];
            const dim = [1, 1, 1, 0.72];
            const greenInk = [ACCENTS.green.rgb[0] / 255, ACCENTS.green.rgb[1] / 255, ACCENTS.green.rgb[2] / 255, 0.98];

            const batColor = s.batCharging
                ? ACCENTS.green.rgb
                : (s.batPct <= 15 ? ACCENTS.red.rgb : (s.batPct <= 25 ? ACCENTS.orange.rgb : ACCENTS.green.rgb));

            if (this._sizeCode === 0) {
                drawProgressRing(cr, 38, 44, 23, s.cpuPct, ACCENTS.blue.rgb, `${s.cpuPct}%`);
                drawProgressRing(cr, 98, 44, 23, s.ramPct, ACCENTS.purple.rgb, `${s.ramPct}%`);
                drawTextBox(cr, 'CPU', 10, 'Bold', dim, 10, 72, 56, 15, 'center');
                drawTextBox(cr, 'RAM', 10, 'Bold', dim, 70, 72, 56, 15, 'center');

                if (s.batPresent) {
                    const batText = s.batCharging ? `⚡ Batería ${s.batPct}%` : `Batería ${s.batPct}%`;
                    drawTextBox(cr, batText, 10.5, 'Bold', s.batCharging ? greenInk : ink, 10, 96, w - 20, 18, 'center');
                } else {
                    drawTextBox(cr, s.ramDetail || 'Sistema local', 10, 'Normal', dim, 10, 96, w - 20, 18, 'center');
                }
                return;
            }

            // 2×1 y 2×2: tres anillos (CPU, Memoria, Batería)
            drawProgressRing(cr, 53, 52, 31, s.cpuPct, ACCENTS.blue.rgb, `${s.cpuPct}%`);
            drawProgressRing(cr, 143, 52, 31, s.ramPct, ACCENTS.purple.rgb, `${s.ramPct}%`);
            if (s.batPresent) {
                drawProgressRing(cr, 233, 52, 31, s.batPct, batColor, `${s.batPct}%`, s.batCharging);
            } else {
                drawProgressRing(cr, 233, 52, 31, 100, ACCENTS.green.rgb, 'CA', false);
            }

            const labels = ['CPU', 'Memoria', s.batPresent ? 'Batería' : 'Energía'];
            for (let i = 0; i < 3; i++)
                drawTextBox(cr, labels[i], 11, 'Bold', dim, 15 + i * 90, 88, 76, 16, 'center');

            if (this._sizeCode === 1) {
                const status = s.batPresent
                    ? `${s.ramDetail || 'RAM local'}  ·  ${s.batCharging ? 'Cargando' : 'En batería'}`
                    : (s.ramDetail || 'Métricas locales del sistema');
                drawTextBox(cr, status, 10.5, 'Normal', s.batCharging ? greenInk : ink, 12, 110, w - 24, 16, 'center');
                return;
            }

            // 2×2: filas de detalle limpias
            const rows = [
                ['Memoria RAM', s.ramDetail || `${s.ramPct} %`],
                ['Batería', s.batPresent ? `${s.batPct} % · ${s.batCharging ? 'Cargando' : 'Descargando'}` : 'Corriente alterna'],
                ['Tiempo activo', s.uptimeLabel || '—'],
            ];
            for (let i = 0; i < rows.length; i++) {
                const ry = 134 + i * 46;
                cr.save();
                drawRoundedRect(cr, 14, ry, w - 28, 36, 11);
                cr.setSourceRGBA(1, 1, 1, 0.08);
                cr.fill();
                cr.restore();

                drawTextBox(cr, rows[i][0], 12, 'Normal', dim, 26, ry, 116, 36, 'left');
                drawTextBox(cr, rows[i][1], 12.5, 'Bold', ink, 132, ry, w - 158, 36, 'right');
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
