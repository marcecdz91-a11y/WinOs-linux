// Popover de Calendario compacto Liquid Glass de WinOs-linux (Fase 2).
// Reemplaza de forma 100 % reversible la apertura gigante del dateMenu nativo de GNOME
// al hacer clic en el reloj de la barra superior, manteniendo un acceso directo a las
// notificaciones nativas cuando el usuario lo necesite.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    RoundedBlurBackdrop,
    attachGlassRim,
    buildGlassSurfaceStyle,
} from '../core/glass.js';
import {
    CALENDAR,
    DURATIONS,
    TOPBAR,
    clamp,
    fontFamilyCss,
} from '../core/tokens.js';

const MONTHS_ES = [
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

const WEEKDAYS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

function daysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
}

export class WinOsCalendarPopover {
    constructor(extension, settings, callbacks, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._callbacks = callbacks ?? {};
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._isOpen = false;
        this._signals = [];

        const now = GLib.DateTime.new_now_local();
        this._viewYear = now ? now.get_year() : new Date().getFullYear();
        this._viewMonth = now ? now.get_month() - 1 : new Date().getMonth();

        this._backdrop = null;
        this._shellContainer = null;
        this._blurBackdrop = null;
        this._panel = null;
        this._rim = null;
        this._monthLabel = null;
        this._daysContainer = null;
        this._todayBtn = null;
    }

    get isOpen() {
        return this._isOpen;
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        this._buildActors();
        this._connectShellSignals();
        this.applySettings();
        this._logDebug('Calendario compacto Liquid Glass habilitado.');
    }

    _buildActors() {
        this._backdrop = new St.Widget({
            reactive: true,
            visible: false,
            style_class: 'winos-cal-backdrop',
        });
        this._signals.push({
            obj: this._backdrop,
            id: this._backdrop.connect('button-press-event', () => {
                this.close();
                return Clutter.EVENT_STOP;
            }),
        });
        Main.uiGroup.add_child(this._backdrop);
        this._backdrop.hide();

        this._shellContainer = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            visible: false,
            clip_to_allocation: false,
        });
        this._signals.push({
            obj: this._shellContainer,
            id: this._shellContainer.connect('destroy', () => {
                this._enabled = false;
                this._isOpen = false;
                this._shellContainer = null;
                this._panel = null;
                this._daysContainer = null;
            }),
        });

        this._blurBackdrop = new RoundedBlurBackdrop();
        this._shellContainer.add_child(this._blurBackdrop.actor);

        this._panel = new St.BoxLayout({
            vertical: true,
            reactive: true,
            can_focus: true,
            style_class: 'winos-cal-panel',
        });
        this._signals.push({
            obj: this._panel,
            id: this._panel.connect('key-press-event', (_actor, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._shellContainer.add_child(this._panel);

        this._rim = attachGlassRim(this._shellContainer, this._panel, {
            radius: CALENDAR.radius,
            opacity: CALENDAR.rimSoft,
            enabled: true,
        });

        this._buildHeader();
        this._buildWeekdays();
        this._buildDaysGrid();
        this._buildFooter();

        Main.uiGroup.add_child(this._shellContainer);
        this._shellContainer.hide();
    }

    _buildHeader() {
        const header = new St.BoxLayout({
            style_class: 'winos-cal-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const prevBtn = new St.Button({
            style_class: 'winos-cal-nav-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        prevBtn.set_child(new St.Icon({
            icon_name: 'go-previous-symbolic',
            icon_size: 14,
            style_class: 'winos-cal-nav-icon',
        }));
        this._signals.push({
            obj: prevBtn,
            id: prevBtn.connect('clicked', () => this._shiftMonth(-1)),
        });

        this._monthLabel = new St.Label({
            text: '',
            style_class: 'winos-cal-month-label',
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const nextBtn = new St.Button({
            style_class: 'winos-cal-nav-btn',
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        nextBtn.set_child(new St.Icon({
            icon_name: 'go-next-symbolic',
            icon_size: 14,
            style_class: 'winos-cal-nav-icon',
        }));
        this._signals.push({
            obj: nextBtn,
            id: nextBtn.connect('clicked', () => this._shiftMonth(1)),
        });

        header.add_child(prevBtn);
        header.add_child(this._monthLabel);
        header.add_child(nextBtn);
        this._panel.add_child(header);
    }

    _buildWeekdays() {
        const row = new St.BoxLayout({
            style_class: 'winos-cal-weekdays',
            x_expand: true,
        });
        for (const wd of WEEKDAYS_ES) {
            row.add_child(new St.Label({
                text: wd,
                style_class: 'winos-cal-weekday',
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
            }));
        }
        this._panel.add_child(row);
    }

    _buildDaysGrid() {
        this._daysContainer = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-cal-days',
            x_expand: true,
        });
        this._panel.add_child(this._daysContainer);
    }

    _buildFooter() {
        const footer = new St.BoxLayout({
            style_class: 'winos-cal-footer',
            x_expand: true,
        });

        this._todayBtn = new St.Button({
            label: 'Hoy',
            style_class: 'winos-cal-footer-btn',
            can_focus: false,
        });
        this._signals.push({
            obj: this._todayBtn,
            id: this._todayBtn.connect('clicked', () => this._goToToday()),
        });

        const spacer = new St.Widget({x_expand: true});

        const notifBtn = new St.Button({
            label: 'Notificaciones',
            style_class: 'winos-cal-footer-btn',
            can_focus: false,
        });
        this._signals.push({
            obj: notifBtn,
            id: notifBtn.connect('clicked', () => {
                this.close();
                this._callbacks?.openNativeNotifications?.();
            }),
        });

        footer.add_child(this._todayBtn);
        footer.add_child(spacer);
        footer.add_child(notifBtn);
        this._panel.add_child(footer);
    }

    _shiftMonth(delta) {
        this._viewMonth += delta;
        if (this._viewMonth < 0) {
            this._viewMonth = 11;
            this._viewYear -= 1;
        } else if (this._viewMonth > 11) {
            this._viewMonth = 0;
            this._viewYear += 1;
        }
        this._renderMonth();
        if (this._isOpen)
            this._layoutPanel();
    }

    _goToToday() {
        const now = GLib.DateTime.new_now_local();
        this._viewYear = now ? now.get_year() : new Date().getFullYear();
        this._viewMonth = now ? now.get_month() - 1 : new Date().getMonth();
        this._renderMonth();
        if (this._isOpen)
            this._layoutPanel();
    }

    _renderMonth() {
        if (!this._daysContainer || !this._monthLabel)
            return;

        this._daysContainer.destroy_all_children();
        this._monthLabel.text = `${MONTHS_ES[this._viewMonth]} ${this._viewYear}`;

        const now = GLib.DateTime.new_now_local();
        const todayY = now ? now.get_year() : new Date().getFullYear();
        const todayM = now ? now.get_month() - 1 : new Date().getMonth();
        const todayD = now ? now.get_day_of_month() : new Date().getDate();

        const isCurrentMonth = this._viewYear === todayY && this._viewMonth === todayM;
        if (this._todayBtn) {
            if (isCurrentMonth)
                this._todayBtn.remove_style_class_name('winos-cal-footer-accent');
            else
                this._todayBtn.add_style_class_name('winos-cal-footer-accent');
        }

        // Lunes = 0 ... Domingo = 6
        const firstDayJs = new Date(this._viewYear, this._viewMonth, 1).getDay();
        const startOffset = (firstDayJs + 6) % 7;
        const totalDays = daysInMonth(this._viewYear, this._viewMonth);

        const prevYear = this._viewMonth === 0 ? this._viewYear - 1 : this._viewYear;
        const prevMonth = this._viewMonth === 0 ? 11 : this._viewMonth - 1;
        const prevDays = daysInMonth(prevYear, prevMonth);

        const totalCells = startOffset + totalDays <= 35 ? 35 : 42;
        let row = null;

        for (let i = 0; i < totalCells; i++) {
            if (i % 7 === 0) {
                row = new St.BoxLayout({
                    style_class: 'winos-cal-week-row',
                    x_expand: true,
                });
                this._daysContainer.add_child(row);
            }

            let dayNum;
            let inMonth = true;
            if (i < startOffset) {
                dayNum = prevDays - startOffset + i + 1;
                inMonth = false;
            } else if (i >= startOffset + totalDays) {
                dayNum = i - (startOffset + totalDays) + 1;
                inMonth = false;
            } else {
                dayNum = i - startOffset + 1;
            }

            const isToday = inMonth && isCurrentMonth && dayNum === todayD;

            const cell = new St.Bin({
                style_class: isToday
                    ? 'winos-cal-day winos-cal-day-today'
                    : (inMonth ? 'winos-cal-day' : 'winos-cal-day winos-cal-day-other'),
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            cell.set_child(new St.Label({
                text: `${dayNum}`,
                style_class: isToday ? 'winos-cal-day-label-today' : 'winos-cal-day-label',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            row.add_child(cell);
        }
    }

    _connectShellSignals() {
        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('showing', () => this.close()),
        });
        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => {
                if (this._isOpen)
                    this._layoutPanel();
            }),
        });
    }

    applySettings() {
        if (!this._enabled || !this._settings)
            return;

        if (!this._settings.get_boolean('compact-calendar-enabled')) {
            this.close();
            return;
        }

        const styleMode = this._settings.get_string('glass-style-mode') || 'clear';
        const opacityPct = this._settings.get_int('glass-opacity');
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurStrength = this._settings.get_int('glass-blur-strength');
        const rimEnabled = this._settings.get_boolean('glass-rim-enabled');

        const blurActive = this._blurBackdrop
            ? this._blurBackdrop.configure({
                enabled: liveBlurWanted,
                blurRadius: blurStrength,
                brightness: styleMode === 'default' ? 0.94 : 1.0,
                cornerRadius: CALENDAR.radius,
            })
            : false;

        const css = buildGlassSurfaceStyle({
            variant: 'calendar',
            styleMode,
            opacityPct,
            radius: CALENDAR.radius,
            liveBlurActive: blurActive,
            rimEnabled,
        });
        this._panel?.set_style(`${css} ${fontFamilyCss()}`);
        this._rim?.configure({
            radius: CALENDAR.radius,
            opacity: CALENDAR.rimSoft,
            enabled: rimEnabled,
        });

        if (this._isOpen)
            this._layoutPanel();
    }

    _layoutPanel() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._panel || !this._shellContainer)
            return;

        const topbarEnabled = this._settings?.get_boolean('topbar-enabled') ?? true;
        const topbarH = topbarEnabled
            ? clamp(this._settings.get_int('topbar-height'), TOPBAR.minHeight, TOPBAR.maxHeight)
            : TOPBAR.baseHeight;

        const panelW = Math.min(CALENDAR.width, monitor.width - 20);
        const [, natH] = this._panel.get_preferred_height(panelW);
        const panelH = Math.max(220, Math.round(natH));

        // Pegado debajo del reloj de la barra WinOs (o bajo dateMenu nativo si está visible).
        let x = monitor.x + monitor.width - panelW - CALENDAR.marginRight;
        const customAnchor = this._callbacks?.getClockAnchorRect?.();
        if (customAnchor && customAnchor.width > 0) {
            const idealX = Math.round(customAnchor.x + customAnchor.width * 0.5 - panelW * 0.5);
            x = clamp(
                idealX,
                monitor.x + 10,
                monitor.x + monitor.width - panelW - CALENDAR.marginRight
            );
        } else {
            const dateMenu = Main.panel.statusArea?.dateMenu;
            if (dateMenu && dateMenu.visible && (dateMenu.container?.visible ?? true)) {
                try {
                    const [dx] = dateMenu.get_transformed_position();
                    const dw = dateMenu.width;
                    if (dw > 0) {
                        const idealX = Math.round(dx + dw * 0.5 - panelW * 0.5);
                        x = clamp(
                            idealX,
                            monitor.x + 10,
                            monitor.x + monitor.width - panelW - CALENDAR.marginRight
                        );
                    }
                } catch (_e) {
                    // Mantener anclaje derecho por defecto.
                }
            }
        }
        const y = monitor.y + topbarH + CALENDAR.marginTop;

        this._backdrop.set_position(monitor.x, monitor.y);
        this._backdrop.set_size(monitor.width, monitor.height);

        this._panel.set_size(panelW, panelH);
        this._shellContainer.set_position(x, y);
        this._shellContainer.set_size(panelW, panelH);
        this._blurBackdrop?.syncBounds(0, 0, panelW, panelH, x, y, CALENDAR.radius);
        this._rim?.queue_repaint();
    }

    toggle() {
        if (!this._enabled || !this._settings?.get_boolean('compact-calendar-enabled'))
            return;
        if (this._isOpen)
            this.close();
        else
            this.open();
    }

    open() {
        if (!this._enabled || !this._settings?.get_boolean('compact-calendar-enabled') || Main.overview.visible)
            return;

        this._callbacks.closeControlCenter?.();
        this._callbacks.closeIsland?.();

        this._goToToday();
        this.applySettings();
        this._layoutPanel();

        Main.uiGroup.set_child_above_sibling(this._backdrop, null);
        this._backdrop.show();
        Main.uiGroup.set_child_above_sibling(this._shellContainer, this._backdrop);

        const reduceMotion = this._settings.get_boolean('reduce-motion');
        this._shellContainer.remove_all_transitions();
        this._shellContainer.set_pivot_point(0.9, 0.0);
        if (reduceMotion) {
            this._shellContainer.opacity = 255;
            this._shellContainer.set_scale(1.0, 1.0);
            this._shellContainer.show();
        } else {
            this._shellContainer.opacity = 0;
            this._shellContainer.set_scale(DURATIONS.popFrom, DURATIONS.popFrom);
            this._shellContainer.show();
            this._shellContainer.ease({
                opacity: 255,
                scale_x: 1.0,
                scale_y: 1.0,
                duration: DURATIONS.popOpenMs,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        }

        this._isOpen = true;
        this._panel?.grab_key_focus();
    }

    close() {
        if (!this._isOpen)
            return;
        this._isOpen = false;
        this._backdrop?.hide();
        if (!this._shellContainer)
            return;
        this._shellContainer.remove_all_transitions();
        this._shellContainer.hide();
        this._shellContainer.opacity = 255;
        this._shellContainer.set_scale(1.0, 1.0);
    }

    destroy() {
        this._enabled = false;
        this.close();

        for (const {obj, id} of this._signals) {
            if (obj && id) {
                try {
                    obj.disconnect(id);
                } catch (_e) {
                    // Ignorar.
                }
            }
        }
        this._signals = [];

        if (this._blurBackdrop) {
            this._blurBackdrop.destroy();
            this._blurBackdrop = null;
        }

        if (this._shellContainer) {
            if (this._shellContainer.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._shellContainer);
            this._shellContainer.destroy();
            this._shellContainer = null;
        }

        if (this._backdrop) {
            if (this._backdrop.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }

        this._rim = null;
        this._panel = null;
        this._monthLabel = null;
        this._daysContainer = null;
        this._todayBtn = null;
        this._callbacks = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
