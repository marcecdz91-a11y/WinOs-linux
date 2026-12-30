// Menú emergente Liquid Glass con submenús horizontales en cascada (fiel a MenuPopup de TopBar.cs).
// Sin halo negro externo, con RoundedBlurBackdrop recortado por SDF GLSL y GlassRimOverlay suave,
// cierre por clic fuera o Escape, y volteo automático en los bordes del monitor.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    RoundedBlurBackdrop,
    attachGlassRim,
    buildGlassSurfaceStyle,
} from './glass.js';
import {MENU, clamp, fontFamilyCss} from './tokens.js';

const MENU_RADIUS = 12;

export class WinOsCascadeMenu {
    constructor(settings, onClosed) {
        this._settings = settings;
        this._onClosed = onClosed ?? (() => {});
        this._isOpen = false;
        this._levels = [];
        this._backdrop = null;
        this._backdropPressId = 0;
    }

    get isOpen() {
        return this._isOpen;
    }

    /**
     * Abre un menú raíz en (screenX, screenY) con una lista de entradas:
     *   { separator: true }
     *   { header: 'Texto' }
     *   { label, shortcut?, checked?, disabled?, keepOpen?, submenu?: () => [...], action?: () => void }
     */
    open(entries, screenX, screenY) {
        this.close();
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !Array.isArray(entries) || entries.length === 0)
            return;

        this._backdrop = new St.Widget({
            reactive: true,
            style_class: 'winos-cascade-backdrop',
        });
        this._backdrop.set_position(monitor.x, monitor.y);
        this._backdrop.set_size(monitor.width, monitor.height);
        this._backdropPressId = this._backdrop.connect('button-press-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });
        Main.uiGroup.add_child(this._backdrop);
        Main.uiGroup.set_child_above_sibling(this._backdrop, null);

        this._isOpen = true;
        const rootLevel = this._spawnLevel(0, entries, screenX, screenY, null);
        if (rootLevel?.panel)
            rootLevel.panel.grab_key_focus();
    }

    _spawnLevel(depth, entries, anchorX, anchorY, parentRect) {
        this._closeFromDepth(depth);
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return null;

        const container = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true,
            clip_to_allocation: false,
        });
        const level = {depth, container, panel: null, blurBackdrop: null, rim: null, signals: [], activeSubEntry: null};
        container.connect('destroy', () => {
            level.container = null;
            level.panel = null;
        });

        const blurBackdrop = new RoundedBlurBackdrop();
        container.add_child(blurBackdrop.actor);

        const panel = new St.BoxLayout({
            vertical: true,
            reactive: true,
            can_focus: true,
            style_class: 'winos-cascade-panel',
        });
        container.add_child(panel);

        const styleMode = this._settings?.get_string('glass-style-mode') || 'clear';
        const opacityPct = this._settings?.get_int('glass-opacity') ?? 65;
        const liveBlurWanted = this._settings?.get_boolean('glass-live-blur') ?? true;
        const blurStrength = this._settings?.get_int('glass-blur-strength') ?? 18;
        const rimEnabled = this._settings?.get_boolean('glass-rim-enabled') ?? true;

        const blurActive = blurBackdrop.configure({
            enabled: liveBlurWanted,
            blurRadius: Math.min(blurStrength, 20),
            brightness: styleMode === 'default' ? 0.94 : 0.98,
            cornerRadius: MENU_RADIUS,
        });

        const glassCss = buildGlassSurfaceStyle({
            variant: 'menu',
            styleMode,
            opacityPct,
            radius: MENU_RADIUS,
            liveBlurActive: blurActive,
            rimEnabled,
        });
        panel.set_style(`${glassCss} ${fontFamilyCss()}`);

        const rim = attachGlassRim(container, panel, {
            radius: MENU_RADIUS,
            opacity: MENU.rimSoft,
            enabled: rimEnabled,
        });

        const scrollView = new St.ScrollView({
            style_class: 'winos-cascade-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });
        const listBox = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-cascade-list',
            x_expand: true,
        });
        scrollView.set_child(listBox);
        panel.add_child(scrollView);

        const signals = level.signals;
        signals.push({
            obj: panel,
            id: panel.connect('key-press-event', (_actor, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });

        const hasCheckCol = entries.some(e => typeof e.checked === 'boolean');

        for (const entry of entries) {
            if (entry.separator) {
                listBox.add_child(new St.Widget({
                    style_class: 'winos-cascade-sep',
                    x_expand: true,
                    height: 1,
                }));
                continue;
            }

            if (entry.header) {
                const hdr = new St.Label({
                    text: entry.header,
                    style_class: 'winos-cascade-header',
                });
                hdr.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                listBox.add_child(hdr);
                continue;
            }

            const btn = new St.Button({
                style_class: entry.disabled ? 'winos-cascade-item winos-cascade-item-disabled' : 'winos-cascade-item',
                reactive: !entry.disabled,
                can_focus: false,
                x_expand: true,
            });

            const row = new St.BoxLayout({
                style_class: 'winos-cascade-item-row',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });

            let checkLabel = null;
            if (hasCheckCol) {
                checkLabel = new St.Label({
                    text: entry.checked ? '✓' : '',
                    style_class: 'winos-cascade-check',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                row.add_child(checkLabel);
            }

            const textLabel = new St.Label({
                text: entry.label ?? '',
                style_class: 'winos-cascade-label',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            textLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.add_child(textLabel);

            if (entry.shortcut) {
                row.add_child(new St.Label({
                    text: entry.shortcut,
                    style_class: 'winos-cascade-shortcut',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }

            if (entry.submenu) {
                row.add_child(new St.Icon({
                    icon_name: 'pan-end-symbolic',
                    icon_size: 12,
                    style_class: 'winos-cascade-chevron',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }

            btn.set_child(row);

            if (!entry.disabled) {
                if (entry.submenu) {
                    const openSub = () => {
                        if (level.activeSubEntry === entry && this._levels.length > depth + 1)
                            return;
                        const subEntries = typeof entry.submenu === 'function' ? entry.submenu() : entry.submenu;
                        if (!Array.isArray(subEntries) || subEntries.length === 0)
                            return;
                        level.activeSubEntry = entry;
                        const [, by] = btn.get_transformed_position();
                        const levelRect = {
                            x: container.x,
                            y: by - 4,
                            width: container.width,
                            height: btn.height,
                        };
                        this._spawnLevel(depth + 1, subEntries, container.x + container.width + 4, by - 4, levelRect);
                    };
                    signals.push({
                        obj: btn,
                        id: btn.connect('enter-event', () => {
                            openSub();
                            return Clutter.EVENT_PROPAGATE;
                        }),
                    });
                    signals.push({
                        obj: btn,
                        id: btn.connect('clicked', () => openSub()),
                    });
                } else {
                    signals.push({
                        obj: btn,
                        id: btn.connect('enter-event', () => {
                            level.activeSubEntry = null;
                            this._closeFromDepth(depth + 1);
                            return Clutter.EVENT_PROPAGATE;
                        }),
                    });
                    signals.push({
                        obj: btn,
                        id: btn.connect('clicked', () => {
                            if (entry.keepOpen) {
                                const nextState = entry.action?.();
                                if (checkLabel && typeof nextState === 'boolean')
                                    checkLabel.text = nextState ? '✓' : '';
                            } else {
                                const fn = entry.action;
                                this.close();
                                fn?.();
                            }
                        }),
                    });
                }
            }

            listBox.add_child(btn);
        }

        Main.uiGroup.add_child(container);
        const topSibling = this._levels.length > 0
            ? this._levels[this._levels.length - 1].container
            : this._backdrop;
        Main.uiGroup.set_child_above_sibling(container, topSibling);

        // Medir ancho y alto naturales, limitando al monitor y volteando si toca el borde derecho.
        const [, natW] = listBox.get_preferred_width(-1);
        const panelW = clamp(Math.ceil(natW + 18), 216, Math.min(310, monitor.width - 20));
        const [, natH] = listBox.get_preferred_height(panelW - 12);
        const maxH = Math.max(160, monitor.height - 96);
        const panelH = clamp(Math.ceil(natH + 14), 40, maxH);

        let x = Math.round(anchorX);
        if (parentRect && x + panelW > monitor.x + monitor.width - 8)
            x = Math.round(parentRect.x - panelW - 4);
        x = clamp(x, monitor.x + 6, monitor.x + monitor.width - panelW - 6);

        const y = clamp(Math.round(anchorY), monitor.y + 34, monitor.y + monitor.height - panelH - 12);

        panel.set_size(panelW, panelH);
        container.set_position(x, y);
        container.set_size(panelW, panelH);
        blurBackdrop.syncBounds(0, 0, panelW, panelH, x, y, MENU_RADIUS);
        rim.queue_repaint();

        level.panel = panel;
        level.blurBackdrop = blurBackdrop;
        level.rim = rim;
        this._levels.push(level);
        return level;
    }

    _closeFromDepth(minDepth) {
        while (this._levels.length > minDepth) {
            const level = this._levels.pop();
            for (const {obj, id} of level.signals) {
                if (obj && id) {
                    try {
                        obj.disconnect(id);
                    } catch (_e) {
                        // Ignorar.
                    }
                }
            }
            level.blurBackdrop?.destroy();
            if (level.container) {
                if (level.container.get_parent() === Main.uiGroup)
                    Main.uiGroup.remove_child(level.container);
                level.container.destroy();
            }
        }
    }

    close() {
        const wasOpen = this._isOpen;
        this._isOpen = false;
        this._closeFromDepth(0);

        if (this._backdrop) {
            if (this._backdropPressId) {
                try {
                    this._backdrop.disconnect(this._backdropPressId);
                } catch (_e) {
                    // Ignorar.
                }
                this._backdropPressId = 0;
            }
            if (this._backdrop.get_parent() === Main.uiGroup)
                Main.uiGroup.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
        }

        if (wasOpen)
            this._onClosed?.();
    }

    destroy() {
        this.close();
        this._settings = null;
        this._onClosed = null;
    }
}
