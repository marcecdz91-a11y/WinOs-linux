// Dock flotante Liquid Glass de WinOs-linux (Fase 1).
// Medidas y física fieles a docs/design-reference.md:
//   BaseSize = 48 px, MaxScale = 1.75 (cos² en radio 2.2 * BaseSize),
//   PadX = 12 px, PadY = 8 px, Gap = 8 px, GroupGap = 14 px, BottomMargin = 8 px,
//   PillHeight = 64 px, PillRadius = 16 px, separador 1 px con inset 14 px,
//   punto de app activa 4×4 px a 6 px del borde inferior.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    RoundedBlurBackdrop,
    attachGlassRim,
    buildGlassSurfaceStyle,
    clearLiveBlur,
    stylePopupMenu,
} from '../core/glass.js';
import {FrameLoop, Spring, cosineMagnifyScale} from '../core/springs.js';
import {
    DOCK,
    RADII,
    SPRINGS,
    clamp,
    computeDockPillHeight,
    computeDockPillRadius,
    fontFamilyCss,
    rgba,
} from '../core/tokens.js';

const START_CATEGORIES = [
    {id: 'all', label: 'Todas las apps'},
    {id: 'network', label: 'Internet', match: ['Network', 'WebBrowser', 'Email', 'InstantMessaging']},
    {id: 'office', label: 'Oficina', match: ['Office', 'TextEditor', 'Calendar']},
    {id: 'dev', label: 'Desarrollo', match: ['Development', 'IDE']},
    {id: 'utility', label: 'Utilidades', match: ['Utility', 'Accessories', 'Graphics', 'AudioVideo']},
    {id: 'system', label: 'Sistema', match: ['System', 'Settings']},
];

/**
 * Panel emergente Liquid Glass del botón Inicio (alineado visualmente con inicio.png):
 * búsqueda en vivo, pestañas por categoría, cuadrícula de aplicaciones y accesos rápidos.
 */
class WinOsStartLauncher {
    constructor(extension, settings, onClosed) {
        this._extension = extension;
        this._settings = settings;
        this._onClosed = onClosed ?? (() => {});

        this._isOpen = false;
        this._category = 'all';
        this._query = '';
        this._signals = [];
        this._catButtons = [];

        this._backdrop = new St.Widget({
            reactive: true,
            visible: false,
            style_class: 'winos-launcher-backdrop',
        });
        this._signals.push({
            obj: this._backdrop,
            id: this._backdrop.connect('button-press-event', () => {
                this.close();
                return Clutter.EVENT_STOP;
            }),
        });

        this._shellContainer = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            visible: false,
            reactive: true,
        });

        this._panel = new St.BoxLayout({
            vertical: true,
            reactive: true,
            can_focus: true,
            style_class: 'winos-launcher-panel',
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

        this._panelBlur = new RoundedBlurBackdrop();
        this._shellContainer.add_child(this._panelBlur.actor);
        this._shellContainer.add_child(this._panel);
        this._rim = attachGlassRim(this._shellContainer, this._panel, {
            radius: RADII.launcher,
            opacity: 0.80,
            enabled: true,
        });

        this._buildHeader();
        this._buildCategories();
        this._buildGrid();
        this._buildFooter();

        Main.uiGroup.add_child(this._backdrop);
        Main.uiGroup.add_child(this._shellContainer);
        this._backdrop.hide();
        this._shellContainer.hide();
    }

    get isOpen() {
        return this._isOpen;
    }

    _buildHeader() {
        const header = new St.BoxLayout({
            style_class: 'winos-launcher-header',
            x_expand: true,
        });

        const title = new St.Label({
            text: 'Aplicaciones',
            style_class: 'winos-launcher-title',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._searchEntry = new St.Entry({
            hint_text: 'Buscar aplicaciones…',
            style_class: 'winos-launcher-search',
            primary_icon: new St.Icon({
                icon_name: 'edit-find-symbolic',
                icon_size: 14,
                style_class: 'winos-launcher-search-icon',
            }),
            can_focus: true,
            x_expand: true,
        });
        if (this._searchEntry.hint_actor)
            this._searchEntry.hint_actor.set_style('color: rgba(226, 236, 250, 0.68);');
        this._signals.push({
            obj: this._searchEntry.clutter_text,
            id: this._searchEntry.clutter_text.connect('text-changed', () => {
                this._query = this._searchEntry.get_text().trim().toLowerCase();
                this._populateApps();
            }),
        });
        this._signals.push({
            obj: this._searchEntry.clutter_text,
            id: this._searchEntry.clutter_text.connect('key-press-event', (_actor, event) => {
                if (event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            }),
        });

        header.add_child(title);
        header.add_child(this._searchEntry);
        this._panel.add_child(header);
    }

    _buildCategories() {
        const catRow = new St.BoxLayout({
            style_class: 'winos-launcher-categories',
            x_expand: true,
        });

        for (const cat of START_CATEGORIES) {
            const btn = new St.Button({
                label: cat.label,
                style_class: 'winos-launcher-cat-pill',
                can_focus: true,
            });
            this._signals.push({
                obj: btn,
                id: btn.connect('clicked', () => {
                    this._category = cat.id;
                    this._syncCategoryStyles();
                    this._populateApps();
                }),
            });
            this._catButtons.push({id: cat.id, button: btn});
            catRow.add_child(btn);
        }

        this._panel.add_child(catRow);
        this._syncCategoryStyles();
    }

    _syncCategoryStyles() {
        for (const entry of this._catButtons) {
            if (entry.id === this._category)
                entry.button.add_style_class_name('winos-launcher-cat-active');
            else
                entry.button.remove_style_class_name('winos-launcher-cat-active');
        }
    }

    _buildGrid() {
        this._scrollView = new St.ScrollView({
            style_class: 'winos-launcher-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });

        this._gridContainer = new St.BoxLayout({
            vertical: true,
            style_class: 'winos-launcher-grid',
            x_expand: true,
        });

        this._scrollView.set_child(this._gridContainer);
        this._panel.add_child(this._scrollView);
    }

    _buildFooter() {
        const footer = new St.BoxLayout({
            style_class: 'winos-launcher-footer',
            x_expand: true,
        });

        const overviewBtn = new St.Button({
            label: 'Vista completa GNOME',
            style_class: 'winos-launcher-footer-btn',
            can_focus: true,
        });
        this._signals.push({
            obj: overviewBtn,
            id: overviewBtn.connect('clicked', () => {
                this.close();
                Main.overview.showApps();
            }),
        });

        const spacer = new St.Widget({x_expand: true});

        const prefsBtn = new St.Button({
            label: 'Preferencias de WinOs',
            style_class: 'winos-launcher-footer-btn',
            can_focus: true,
        });
        this._signals.push({
            obj: prefsBtn,
            id: prefsBtn.connect('clicked', () => {
                this.close();
                if (this._extension)
                    this._extension.openPreferences();
            }),
        });

        footer.add_child(overviewBtn);
        footer.add_child(spacer);
        footer.add_child(prefsBtn);
        this._panel.add_child(footer);
    }

    _matchesCategory(appInfo) {
        if (this._category === 'all')
            return true;
        const cat = START_CATEGORIES.find(c => c.id === this._category);
        if (!cat || !cat.match)
            return true;
        const raw = appInfo.get_categories?.() ?? '';
        return cat.match.some(token => raw.includes(token));
    }

    _populateApps() {
        this._gridContainer.destroy_all_children();

        const appSystem = Shell.AppSystem.get_default();
        const allInfos = Gio.AppInfo.get_all().filter(info => info.should_show());
        const filtered = [];

        for (const info of allInfos) {
            const id = info.get_id();
            if (!id)
                continue;
            const app = appSystem.lookup_app(id);
            if (!app)
                continue;

            const name = app.get_name() ?? '';
            const desc = app.get_description() ?? '';
            if (this._query.length > 0) {
                const hay = `${name} ${desc} ${id}`.toLowerCase();
                if (!hay.includes(this._query))
                    continue;
            } else if (!this._matchesCategory(info)) {
                continue;
            }
            filtered.push(app);
        }

        filtered.sort((a, b) => (a.get_name() ?? '').localeCompare(b.get_name() ?? '', 'es'));

        const monitor = Main.layoutManager.primaryMonitor;
        const cols = monitor && monitor.width < 920 ? 5 : 6;

        if (filtered.length === 0) {
            const empty = new St.Label({
                text: 'No se encontraron aplicaciones.',
                style_class: 'winos-launcher-empty',
                x_align: Clutter.ActorAlign.CENTER,
            });
            this._gridContainer.add_child(empty);
            return;
        }

        let row = null;
        for (let i = 0; i < filtered.length; i++) {
            if (i % cols === 0) {
                row = new St.BoxLayout({
                    style_class: 'winos-launcher-row',
                    x_expand: true,
                });
                this._gridContainer.add_child(row);
            }

            const app = filtered[i];
            const tile = new St.Button({
                style_class: 'winos-launcher-tile',
                can_focus: true,
                x_expand: true,
            });
            const tileBox = new St.BoxLayout({
                vertical: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const icon = app.create_icon_texture(40);
            const label = new St.Label({
                text: app.get_name() ?? '',
                style_class: 'winos-launcher-tile-label',
                x_align: Clutter.ActorAlign.CENTER,
            });
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            tileBox.add_child(icon);
            tileBox.add_child(label);
            tile.set_child(tileBox);

            tile.connect('clicked', () => {
                this.close();
                app.activate();
            });

            row.add_child(tile);
        }
    }

    applyStyle() {
        if (!this._settings || !this._panel)
            return;

        const styleMode = this._settings.get_string('glass-style-mode');
        const opacityPct = this._settings.get_int('glass-opacity');
        const liveBlurWanted = this._settings.get_boolean('glass-live-blur');
        const blurRadius = this._settings.get_int('glass-blur-strength');
        const rimEnabled = this._settings.get_boolean('glass-rim-enabled');

        const blurActive = this._panelBlur
            ? this._panelBlur.configure({
                enabled: liveBlurWanted,
                blurRadius,
                brightness: styleMode === 'default' ? 0.92 : 1.0,
                cornerRadius: RADII.launcher,
            })
            : false;
        const css = buildGlassSurfaceStyle({
            variant: 'launcher',
            styleMode,
            opacityPct,
            radius: RADII.launcher,
            liveBlurActive: blurActive,
            rimEnabled,
        });

        this._panel.set_style(`${css} ${fontFamilyCss()}`);
        this._rim.configure({
            radius: RADII.launcher,
            opacity: 0.78,
            enabled: rimEnabled,
        });
    }

    toggle(dockTopY) {
        if (this._isOpen)
            this.close();
        else
            this.open(dockTopY);
    }

    open(dockTopY) {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        this._query = '';
        this._searchEntry.set_text('');
        this.applyStyle();
        this._populateApps();

        const panelW = clamp(Math.round(monitor.width * 0.76), 480, 680);
        const maxH = Math.max(240, dockTopY - monitor.y - 44);
        const panelH = clamp(Math.round(monitor.height * 0.70), 240, Math.min(460, maxH));

        const x = monitor.x + Math.round((monitor.width - panelW) * 0.5);
        const y = Math.max(monitor.y + 36, dockTopY - panelH - 12);

        this._backdrop.set_position(monitor.x, monitor.y);
        this._backdrop.set_size(monitor.width, monitor.height);
        Main.uiGroup.set_child_above_sibling(this._backdrop, null);
        this._backdrop.show();

        this._panel.set_size(panelW, panelH);
        this._shellContainer.set_position(x, y);
        this._shellContainer.set_size(panelW, panelH);
        this._panelBlur?.syncBounds(0, 0, panelW, panelH, x, y, RADII.launcher);
        Main.uiGroup.set_child_above_sibling(this._shellContainer, this._backdrop);
        this._shellContainer.show();
        this._rim.queue_repaint();

        this._isOpen = true;
        this._searchEntry.grab_key_focus();
    }

    close() {
        if (!this._isOpen)
            return;
        this._isOpen = false;
        this._shellContainer.hide();
        this._backdrop.hide();
        this._onClosed();
    }

    destroy() {
        this.close();
        for (const {obj, id} of this._signals) {
            if (obj && id)
                obj.disconnect(id);
        }
        this._signals = [];
        this._catButtons = [];

        if (this._panelBlur) {
            this._panelBlur.destroy();
            this._panelBlur = null;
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
        this._searchEntry = null;
        this._scrollView = null;
        this._gridContainer = null;
        this._settings = null;
        this._extension = null;
        this._onClosed = null;
    }
}

export class WinOsDock {
    constructor(extension, settings, logDebug) {
        this._extension = extension;
        this._settings = settings;
        this._logDebug = logDebug ?? (() => {});

        this._enabled = false;
        this._items = [];
        this._separator = null;
        this._hoveredItem = null;
        this._pointerInside = false;
        this._smoothX = Number.NaN;

        this._hideSpring = new Spring(0);
        this._edgeRevealed = false;
        this._edgeTimeoutId = 0;
        this._leaveTimeoutId = 0;
        this._rebuildIdleId = 0;
        this._menuCloseIdleId = 0;
        this._lastPillWidth = 0;

        this._trashFull = false;
        this._trashFile = null;
        this._trashMonitor = null;
        this._trashMonitorId = 0;
        this._trashCancellable = null;

        this._signals = [];
        this._windowSignals = new Map();
        this._contextMenu = null;
        this._menuManager = null;
        this._launcher = null;
        this._frameLoop = null;
        this._keybindingAdded = false;

        this._strutBox = null;
        this._strutAdded = false;
        this._edgeTrigger = null;
        this._dockStage = null;
        this._pillBlur = null;
        this._pill = null;
        this._pillRim = null;
        this._itemsLayer = null;
        this._tooltip = null;
        this._tooltipLabel = null;

        this._pillRect = {x: 0, y: 0, width: 100, height: 64};
    }

    enable() {
        if (this._enabled)
            return;
        this._enabled = true;

        this._strutBox = new St.Widget({
            reactive: false,
            can_focus: false,
            visible: true,
        });

        this._edgeTrigger = new St.Widget({
            reactive: true,
            can_focus: false,
            visible: false,
        });
        this._signals.push({
            obj: this._edgeTrigger,
            id: this._edgeTrigger.connect('enter-event', () => {
                this._onEdgeEnter();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: this._edgeTrigger,
            id: this._edgeTrigger.connect('leave-event', () => {
                this._cancelEdgeRevealTimer();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        Main.layoutManager.addChrome(this._edgeTrigger, {
            affectsStruts: false,
            trackFullscreen: true,
        });

        // El escenario completo no es reactivo para no interceptar clics fuera de la cápsula del Dock.
        this._dockStage = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            clip_to_allocation: false,
            style_class: 'winos-dock-stage',
        });
        this._signals.push({
            obj: this._dockStage,
            id: this._dockStage.connect('destroy', () => {
                this._enabled = false;
                this._frameLoop?.stop();
                this._dockStage = null;
                this._pill = null;
                this._itemsLayer = null;
                this._items = [];
            }),
        });

        this._pillBlur = new RoundedBlurBackdrop();
        this._dockStage.add_child(this._pillBlur.actor);

        this._pill = new St.Widget({
            reactive: true,
            style_class: 'winos-dock-pill',
        });
        this._signals.push({
            obj: this._pill,
            id: this._pill.connect('enter-event', () => {
                this._onDockPointerEnter();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: this._pill,
            id: this._pill.connect('motion-event', () => {
                this._onDockPointerEnter();
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._signals.push({
            obj: this._pill,
            id: this._pill.connect('leave-event', (_actor, event) => {
                this._onDockPointerLeave(event);
                return Clutter.EVENT_PROPAGATE;
            }),
        });
        this._dockStage.add_child(this._pill);

        this._pillRim = attachGlassRim(this._dockStage, this._pill, {
            radius: RADII.dockPill,
            opacity: 1.0,
            enabled: true,
        });

        this._itemsLayer = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: false,
            clip_to_allocation: false,
        });
        this._dockStage.add_child(this._itemsLayer);

        this._tooltip = new St.Bin({
            reactive: false,
            visible: false,
            style_class: 'winos-dock-tooltip',
        });
        this._tooltipLabel = new St.Label({
            style_class: 'winos-dock-tooltip-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._tooltip.set_child(this._tooltipLabel);
        this._dockStage.add_child(this._tooltip);

        Main.layoutManager.addChrome(this._dockStage, {
            affectsStruts: false,
            trackFullscreen: true,
        });

        this._menuManager = new PopupMenu.PopupMenuManager(this._dockStage);
        this._launcher = new WinOsStartLauncher(this._extension, this._settings, () => {
            this._scheduleHideGrace();
            this._wakeLoop();
        });

        this._frameLoop = new FrameLoop(dt => this._stepFrame(dt), this._dockStage);

        this._connectShellSignals();
        this._initTrashMonitor();

        try {
            Main.wm.addKeybinding(
                'toggle-start-launcher',
                this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL,
                () => this.toggleStartLauncher()
            );
            this._keybindingAdded = true;
        } catch (e) {
            this._logDebug(`No se pudo registrar el atajo del menú Inicio: ${e.message}`);
        }

        this.applySettings();
        this._rebuildItems();
        this._logDebug('Dock flotante WinOs habilitado.');
    }

    _connectShellSignals() {
        const favs = AppFavorites.getAppFavorites();
        this._signals.push({
            obj: favs,
            id: favs.connect('changed', () => this._scheduleRebuild()),
        });

        const appSystem = Shell.AppSystem.get_default();
        this._signals.push({
            obj: appSystem,
            id: appSystem.connect('app-state-changed', () => this._scheduleRebuild()),
        });
        this._signals.push({
            obj: appSystem,
            id: appSystem.connect('installed-changed', () => this._scheduleRebuild()),
        });

        const tracker = Shell.WindowTracker.get_default();
        this._signals.push({
            obj: tracker,
            id: tracker.connect('tracked-windows-changed', () => {
                this._scheduleRebuild();
                this._wakeLoop();
            }),
        });

        this._signals.push({
            obj: global.display,
            id: global.display.connect('notify::focus-window', () => {
                this._trackWorkspaceWindows();
                this._wakeLoop();
            }),
        });
        this._signals.push({
            obj: global.display,
            id: global.display.connect('window-created', () => {
                this._trackWorkspaceWindows();
                this._scheduleRebuild();
                this._wakeLoop();
            }),
        });

        this._signals.push({
            obj: global.workspace_manager,
            id: global.workspace_manager.connect('active-workspace-changed', () => {
                this._trackWorkspaceWindows();
                this._wakeLoop();
            }),
        });

        this._signals.push({
            obj: Main.layoutManager,
            id: Main.layoutManager.connect('monitors-changed', () => {
                this._syncGeometry();
                this._layoutItems();
            }),
        });

        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('showing', () => {
                this._launcher?.close();
                this._closeContextMenu();
                this._setTooltip(null);
                if (this._dockStage)
                    this._dockStage.visible = false;
            }),
        });
        this._signals.push({
            obj: Main.overview,
            id: Main.overview.connect('hiding', () => {
                if (this._dockStage && this._settings?.get_boolean('dock-enabled'))
                    this._dockStage.visible = true;
                this._wakeLoop();
            }),
        });

        this._trackWorkspaceWindows();
    }

    _trackWorkspaceWindows() {
        this._clearWindowSignals();
        const ws = global.workspace_manager?.get_active_workspace();
        if (!ws)
            return;

        for (const win of ws.list_windows()) {
            if (win.skip_taskbar)
                continue;
            const ids = [
                win.connect('position-changed', () => this._wakeLoop()),
                win.connect('size-changed', () => this._wakeLoop()),
                win.connect('notify::minimized', () => this._wakeLoop()),
                win.connect('notify::maximized-vertically', () => this._wakeLoop()),
                win.connect('notify::maximized-horizontally', () => this._wakeLoop()),
                win.connect('unmanaging', () => {
                    this._untrackWindow(win);
                    this._scheduleRebuild();
                    this._wakeLoop();
                }),
            ];
            this._windowSignals.set(win, ids);
        }
    }

    _untrackWindow(win) {
        const ids = this._windowSignals.get(win);
        if (!ids)
            return;
        for (const id of ids) {
            try {
                win.disconnect(id);
            } catch (_e) {
                // La ventana puede estar ya destruida.
            }
        }
        this._windowSignals.delete(win);
    }

    _clearWindowSignals() {
        for (const [win, ids] of this._windowSignals.entries()) {
            for (const id of ids) {
                try {
                    win.disconnect(id);
                } catch (_e) {
                    // Ignorar si ya fue destruida.
                }
            }
        }
        this._windowSignals.clear();
    }

    _initTrashMonitor() {
        try {
            this._trashFile = Gio.File.new_for_uri('trash:///');
            this._trashCancellable = new Gio.Cancellable();
            this._trashMonitor = this._trashFile.monitor_directory(
                Gio.FileMonitorFlags.NONE,
                this._trashCancellable
            );
            this._trashMonitorId = this._trashMonitor.connect('changed', () => {
                this._refreshTrashState();
            });
            this._refreshTrashState();
        } catch (e) {
            this._logDebug(`Monitor de Papelera no disponible: ${e.message}`);
        }
    }

    _refreshTrashState() {
        if (!this._trashFile || !this._trashCancellable || this._trashCancellable.is_cancelled())
            return;

        this._trashFile.enumerate_children_async(
            'standard::name',
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_LOW,
            this._trashCancellable,
            (file, res) => {
                if (!this._enabled || !this._trashCancellable || this._trashCancellable.is_cancelled())
                    return;
                try {
                    const enumerator = file.enumerate_children_finish(res);
                    const first = enumerator.next_file(null);
                    const isFull = first !== null;
                    enumerator.close(null);

                    if (isFull !== this._trashFull) {
                        this._trashFull = isFull;
                        this._updateTrashIcon();
                    }
                } catch (_e) {
                    // Operación cancelada o papelera no disponible.
                }
            }
        );
    }

    _updateTrashIcon() {
        const trashItem = this._items.find(it => it.kind === 'trash');
        if (trashItem?.iconActor && trashItem.iconActor instanceof St.Icon)
            trashItem.iconActor.icon_name = this._trashFull ? 'user-trash-full' : 'user-trash';
    }

    _emptyTrash() {
        if (!this._trashFile || !this._trashCancellable)
            return;

        this._trashFile.enumerate_children_async(
            'standard::name',
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            this._trashCancellable,
            (file, res) => {
                try {
                    const enumerator = file.enumerate_children_finish(res);
                    let info;
                    while ((info = enumerator.next_file(null)) !== null) {
                        const child = file.get_child(info.get_name());
                        child.delete_async(GLib.PRIORITY_DEFAULT, this._trashCancellable, (c, r) => {
                            try {
                                c.delete_finish(r);
                            } catch (_err) {
                                // Ignorar elementos bloqueados.
                            }
                        });
                    }
                    enumerator.close(null);
                    this._refreshTrashState();
                } catch (e) {
                    this._logDebug(`Error al vaciar la Papelera: ${e.message}`);
                }
            }
        );
    }

    _getConfig() {
        const baseSize = clamp(this._settings.get_int('dock-icon-size'), DOCK.minSize, DOCK.maxSize);
        const maxScale = clamp(this._settings.get_double('dock-max-scale'), DOCK.minScale, DOCK.maxScaleLimit);
        const bottomMargin = clamp(this._settings.get_int('dock-bottom-margin'), 0, 32);
        const hideMode = this._settings.get_string('dock-hide-mode') || 'always';
        const reduceMotion = this._settings.get_boolean('reduce-motion');
        const pillHeight = computeDockPillHeight(baseSize);
        const preferredRadius = this._settings.get_int('glass-border-radius');
        const pillRadius = computeDockPillRadius(pillHeight, preferredRadius);
        const hideDistance = pillHeight + bottomMargin + DOCK.hideExtraPx;

        return {
            enabled: this._settings.get_boolean('dock-enabled'),
            baseSize,
            maxScale: reduceMotion ? 1.0 : maxScale,
            bottomMargin,
            hideMode,
            reduceMotion,
            pillHeight,
            pillRadius,
            hideDistance,
            showStart: this._settings.get_boolean('dock-show-start'),
            startAction: this._settings.get_string('dock-start-action') || 'launcher',
            showAppsButton: this._settings.get_boolean('dock-show-apps-button'),
            showTrash: this._settings.get_boolean('dock-show-trash'),
            styleMode: this._settings.get_string('glass-style-mode') || 'clear',
            opacityPct: this._settings.get_int('glass-opacity'),
            liveBlurWanted: this._settings.get_boolean('glass-live-blur'),
            blurStrength: this._settings.get_int('glass-blur-strength'),
            rimEnabled: this._settings.get_boolean('glass-rim-enabled'),
        };
    }

    applySettings() {
        if (!this._enabled || !this._settings)
            return;

        const cfg = this._getConfig();

        if (!cfg.enabled) {
            this._launcher?.close();
            this._closeContextMenu();
            this._setTooltip(null);
            this._setStrutActive(false);
            if (this._dockStage)
                this._dockStage.visible = false;
            if (this._edgeTrigger)
                this._edgeTrigger.visible = false;
            this._frameLoop?.stop();
            return;
        }

        if (this._dockStage)
            this._dockStage.visible = !Main.overview.visible;

        // Estilo Liquid Glass sobre la cápsula del Dock (desenfoque recortado con SDF GLSL).
        const blurActive = this._pillBlur
            ? this._pillBlur.configure({
                enabled: cfg.liveBlurWanted,
                blurRadius: cfg.blurStrength,
                brightness: cfg.styleMode === 'default' ? 0.94 : 1.0,
                cornerRadius: cfg.pillRadius,
            })
            : false;
        if (cfg.liveBlurWanted) {
            this._logDebug(
                blurActive
                    ? `Desenfoque redondeado GLSL activo (radio=${cfg.blurStrength}, esquina=${cfg.pillRadius}).`
                    : `Desenfoque redondeado en respaldo CSS (${this._pillBlur?.lastError ?? 'no disponible'}).`
            );
        }
        const glassCss = buildGlassSurfaceStyle({
            variant: 'dock',
            styleMode: cfg.styleMode,
            opacityPct: cfg.opacityPct,
            radius: cfg.pillRadius,
            liveBlurActive: blurActive,
            rimEnabled: cfg.rimEnabled,
        });
        this._pill.set_style(glassCss);
        this._pillRim.configure({
            radius: cfg.pillRadius,
            opacity: 1.0,
            enabled: cfg.rimEnabled,
        });

        this._tooltip.set_style([
            `background-color: ${rgba(DOCK.tooltipRgb, DOCK.tooltipAlpha)};`,
            `border-radius: ${RADII.tooltip}px;`,
            `height: ${DOCK.tooltipHeight}px;`,
            `padding: 0 ${DOCK.tooltipPadX}px;`,
            fontFamilyCss(),
            'border: 1px solid rgba(255, 255, 255, 0.14);',
            'box-shadow: 0 4px 12px 0 rgba(0, 0, 0, 0.34);',
        ].join(' '));

        this._launcher?.applyStyle();
        this._rebuildItems();
        this._syncGeometry();
        this._layoutItems();
        this._wakeLoop();
    }

    _setStrutActive(active, monitor = null, height = 0) {
        if (!this._strutBox)
            return;

        if (active && monitor && height > 0) {
            this._strutBox.set_position(monitor.x, monitor.y + monitor.height - height);
            this._strutBox.set_size(monitor.width, height);
            if (!this._strutAdded) {
                Main.layoutManager.addChrome(this._strutBox, {
                    affectsStruts: true,
                    trackFullscreen: true,
                });
                this._strutAdded = true;
            }
        } else if (this._strutAdded) {
            Main.layoutManager.removeChrome(this._strutBox);
            this._strutAdded = false;
        }
    }

    _syncGeometry() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._dockStage)
            return;

        const cfg = this._getConfig();
        const maxIconH = Math.ceil(cfg.baseSize * Math.max(1.0, cfg.maxScale));
        const stageH = maxIconH + DOCK.tooltipHeight + DOCK.tooltipGapY + DOCK.padY + cfg.bottomMargin + 16;

        this._dockStage.set_position(monitor.x, monitor.y + monitor.height - stageH);
        this._dockStage.set_size(monitor.width, stageH);

        this._edgeTrigger.set_position(
            monitor.x,
            monitor.y + monitor.height - DOCK.autoHideEdgePx
        );
        this._edgeTrigger.set_size(monitor.width, DOCK.autoHideEdgePx);
        this._edgeTrigger.visible = cfg.enabled && cfg.hideMode !== 'always';

        const reserveStruts = cfg.enabled && cfg.hideMode === 'always';
        this._setStrutActive(reserveStruts, monitor, cfg.pillHeight + cfg.bottomMargin + 2);
    }

    _scheduleRebuild() {
        if (!this._enabled || this._rebuildIdleId)
            return;
        this._rebuildIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildIdleId = 0;
            this._rebuildItems();
            return GLib.SOURCE_REMOVE;
        });
    }

    _rebuildItems() {
        if (!this._enabled || !this._itemsLayer || !this._settings)
            return;

        const cfg = this._getConfig();
        const prevScales = new Map();
        for (const it of this._items)
            prevScales.set(it.key, it.scaleSpring);

        this._itemsLayer.destroy_all_children();
        this._items = [];
        this._separator = null;
        this._hoveredItem = null;
        this._setTooltip(null);

        const sourceSize = clamp(Math.ceil(cfg.baseSize * Math.max(1.0, cfg.maxScale)), 64, 128);
        const defs = [];

        if (cfg.showStart) {
            defs.push({
                key: 'special:start',
                kind: 'start',
                section: 0,
                label: 'Inicio',
                running: false,
            });
        }

        const seenIds = new Set();
        const favorites = AppFavorites.getAppFavorites().getFavorites();
        for (const app of favorites) {
            const id = app.get_id();
            if (!id || seenIds.has(id))
                continue;
            seenIds.add(id);
            defs.push({
                key: `app:${id}`,
                kind: 'app',
                section: 0,
                app,
                label: app.get_name() ?? id,
                running: this._getAppWindows(app).length > 0,
            });
        }

        const runningApps = Shell.AppSystem.get_default().get_running();
        for (const app of runningApps) {
            const id = app.get_id();
            if (!id || seenIds.has(id))
                continue;
            if (this._getAppWindows(app).length === 0)
                continue;
            seenIds.add(id);
            defs.push({
                key: `app:${id}`,
                kind: 'app',
                section: 0,
                app,
                label: app.get_name() ?? id,
                running: true,
            });
        }

        if (cfg.showAppsButton) {
            defs.push({
                key: 'special:apps',
                kind: 'apps',
                section: 1,
                label: 'Aplicaciones',
                running: false,
            });
        }

        if (cfg.showTrash) {
            defs.push({
                key: 'special:trash',
                kind: 'trash',
                section: 1,
                label: 'Papelera',
                running: false,
            });
        }

        let hasRightSection = false;
        for (let i = 0; i < defs.length; i++) {
            const def = defs[i];
            const sepBefore = i > 0 && defs[i - 1].section !== def.section;
            if (sepBefore)
                hasRightSection = true;

            const {visual, iconActor} = this._createItemVisual(def, sourceSize);
            visual.set_pivot_point(0.5, 1.0);
            this._itemsLayer.add_child(visual);

            const hitButton = new St.Button({
                reactive: true,
                can_focus: false,
                style_class: 'winos-dock-hit',
            });

            const item = {
                ...def,
                sepBefore,
                sourceSize,
                visual,
                iconActor,
                hitButton,
                dot: null,
                scaleSpring: prevScales.get(def.key) ?? new Spring(1.0),
                goalScale: 1.0,
                centerX: 0,
                topY: 0,
                drawSize: cfg.baseSize,
            };

            hitButton.connect('enter-event', () => {
                this._onDockPointerEnter();
                this._hoveredItem = item;
                this._setTooltip(item);
                return Clutter.EVENT_PROPAGATE;
            });
            hitButton.connect('motion-event', () => {
                this._onDockPointerEnter();
                return Clutter.EVENT_PROPAGATE;
            });
            hitButton.connect('leave-event', (_actor, event) => {
                if (this._hoveredItem === item) {
                    this._hoveredItem = null;
                    this._setTooltip(null);
                }
                this._onDockPointerLeave(event);
                return Clutter.EVENT_PROPAGATE;
            });
            hitButton.connect('button-press-event', (_actor, event) => {
                const btn = event.get_button();
                if (btn === Clutter.BUTTON_SECONDARY) {
                    this._openContextMenu(item);
                    return Clutter.EVENT_STOP;
                }
                if (btn === Clutter.BUTTON_PRIMARY) {
                    this._activateItem(item);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            this._itemsLayer.add_child(hitButton);

            if (def.running) {
                const dot = new St.Widget({
                    reactive: false,
                    style_class: 'winos-dock-running-dot',
                    width: DOCK.dotSize,
                    height: DOCK.dotSize,
                });
                this._itemsLayer.add_child(dot);
                item.dot = dot;
            }

            this._items.push(item);
        }

        if (hasRightSection) {
            this._separator = new St.Widget({
                reactive: false,
                style_class: 'winos-dock-separator',
                width: 1,
            });
            this._itemsLayer.add_child(this._separator);
        }

        this._syncGeometry();
        this._layoutItems();
    }

    _createItemVisual(def, sourceSize) {
        if (def.kind === 'app' && def.app) {
            const icon = def.app.create_icon_texture(sourceSize);
            icon.reactive = false;
            if (icon instanceof St.Widget)
                icon.set_style_class_name('winos-dock-icon');
            icon.set_size(sourceSize, sourceSize);
            return {visual: icon, iconActor: icon};
        }

        if (def.kind === 'start') {
            const innerSize = Math.round(sourceSize * 0.88);
            const innerRadius = Math.round(innerSize * 0.23);
            const wrapper = new St.Bin({
                reactive: false,
                width: sourceSize,
                height: sourceSize,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const tile = new St.Bin({
                reactive: false,
                style_class: 'winos-dock-start-tile',
                style: `border-radius: ${innerRadius}px;`,
                width: innerSize,
                height: innerSize,
            });
            const glyph = new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: Math.round(innerSize * 0.56),
                style_class: 'winos-dock-start-glyph',
            });
            tile.set_child(glyph);
            wrapper.set_child(tile);
            return {visual: wrapper, iconActor: glyph};
        }

        if (def.kind === 'apps') {
            const innerSize = Math.round(sourceSize * 0.88);
            const innerRadius = Math.round(innerSize * 0.23);
            const wrapper = new St.Bin({
                reactive: false,
                width: sourceSize,
                height: sourceSize,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const tile = new St.Bin({
                reactive: false,
                style_class: 'winos-dock-apps-tile',
                style: `border-radius: ${innerRadius}px;`,
                width: innerSize,
                height: innerSize,
            });
            const glyph = new St.Icon({
                icon_name: 'view-grid-symbolic',
                icon_size: Math.round(innerSize * 0.54),
                style_class: 'winos-dock-apps-glyph',
            });
            tile.set_child(glyph);
            wrapper.set_child(tile);
            return {visual: wrapper, iconActor: glyph};
        }

        // Papelera
        const trashIcon = new St.Icon({
            icon_name: this._trashFull ? 'user-trash-full' : 'user-trash',
            icon_size: sourceSize,
            reactive: false,
            style_class: 'winos-dock-icon',
        });
        trashIcon.set_size(sourceSize, sourceSize);
        return {visual: trashIcon, iconActor: trashIcon};
    }

    _getAppWindows(app) {
        if (!app)
            return [];
        return app.get_windows().filter(w => !w.skip_taskbar);
    }

    _getDockAnchorTopY() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._settings)
            return this._dockStage ? this._dockStage.y + this._pillRect.y : 380;
        const cfg = this._getConfig();
        return monitor.y + monitor.height - cfg.bottomMargin - cfg.pillHeight;
    }

    toggleStartLauncher() {
        if (!this._enabled || !this._settings || !this._settings.get_boolean('dock-enabled'))
            return;
        this._closeContextMenu();
        this._setTooltip(null);
        const cfg = this._getConfig();
        if (cfg.startAction === 'overview-apps') {
            Main.overview.showApps();
        } else {
            this._launcher?.toggle(this._getDockAnchorTopY());
            this._wakeLoop();
        }
    }

    _activateItem(item) {
        this._closeContextMenu();

        if (item.kind === 'start') {
            this.toggleStartLauncher();
            return;
        }

        if (item.kind === 'apps') {
            this._launcher?.close();
            Main.overview.showApps();
            return;
        }

        if (item.kind === 'trash') {
            this._launcher?.close();
            try {
                Gio.AppInfo.launch_default_for_uri(
                    'trash:///',
                    global.create_app_launch_context(0, -1)
                );
            } catch (e) {
                this._logDebug(`No se pudo abrir la Papelera: ${e.message}`);
            }
            return;
        }

        if (item.kind === 'app' && item.app) {
            this._launcher?.close();
            const windows = this._getAppWindows(item.app);
            if (windows.length === 0) {
                item.app.activate();
                return;
            }
            if (windows.length === 1) {
                const win = windows[0];
                if (win.has_focus() && !win.minimized)
                    win.minimize();
                else
                    Main.activateWindow(win);
                return;
            }

            // Alternar entre ventanas abiertas de la misma aplicación.
            const focusedIdx = windows.findIndex(w => w.has_focus());
            const nextWin = windows[(focusedIdx + 1) % windows.length];
            Main.activateWindow(nextWin);
        }
    }

    _closeContextMenu() {
        if (!this._contextMenu)
            return;
        try {
            this._menuManager?.removeMenu(this._contextMenu);
            if (this._contextMenu.box)
                clearLiveBlur(this._contextMenu.box);
            this._contextMenu.close(false);
            this._contextMenu.destroy();
        } catch (_e) {
            // Ignorar si ya fue destruido.
        }
        this._contextMenu = null;
    }

    _openContextMenu(item) {
        this._closeContextMenu();
        this._launcher?.close();
        this._setTooltip(null);

        const menu = new PopupMenu.PopupMenu(item.hitButton, 0.5, St.Side.BOTTOM);
        this._contextMenu = menu;
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        this._menuManager.addMenu(menu);

        const header = new PopupMenu.PopupMenuItem(item.label, {reactive: false});
        header.add_style_class_name('winos-menu-header');
        menu.addMenuItem(header);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        if (item.kind === 'app' && item.app) {
            const app = item.app;
            const appId = app.get_id();
            const favs = AppFavorites.getAppFavorites();
            const isFav = favs.isFavorite(appId);
            const windows = this._getAppWindows(app);

            if (app.can_open_new_window()) {
                const newWin = new PopupMenu.PopupMenuItem('Nueva ventana');
                newWin.add_style_class_name('winos-menu-item');
                newWin.connect('activate', () => app.open_new_window(-1));
                menu.addMenuItem(newWin);
            }

            const pinItem = new PopupMenu.PopupMenuItem(
                isFav ? 'Desanclar del Dock' : 'Anclar al Dock'
            );
            pinItem.add_style_class_name('winos-menu-item');
            pinItem.connect('activate', () => {
                if (isFav)
                    favs.removeFavorite(appId);
                else
                    favs.addFavorite(appId);
            });
            menu.addMenuItem(pinItem);

            if (windows.length > 0) {
                menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                const closeLabel = windows.length > 1
                    ? `Cerrar todas las ventanas (${windows.length})`
                    : 'Cerrar ventana';
                const closeItem = new PopupMenu.PopupMenuItem(closeLabel);
                closeItem.add_style_class_name('winos-menu-item');
                closeItem.connect('activate', () => {
                    const timestamp = global.get_current_time();
                    for (const win of windows)
                        win.delete(timestamp);
                });
                menu.addMenuItem(closeItem);
            }
        } else if (item.kind === 'trash') {
            const openTrash = new PopupMenu.PopupMenuItem('Abrir Papelera');
            openTrash.add_style_class_name('winos-menu-item');
            openTrash.connect('activate', () => this._activateItem(item));
            menu.addMenuItem(openTrash);

            if (this._trashFull) {
                const emptyItem = new PopupMenu.PopupMenuItem('Vaciar Papelera');
                emptyItem.add_style_class_name('winos-menu-item');
                emptyItem.connect('activate', () => this._emptyTrash());
                menu.addMenuItem(emptyItem);
            }
        } else if (item.kind === 'start') {
            const openLauncher = new PopupMenu.PopupMenuItem('Abrir menú Todas las apps');
            openLauncher.add_style_class_name('winos-menu-item');
            openLauncher.connect('activate', () => {
                this._launcher?.open(this._getDockAnchorTopY());
                this._wakeLoop();
            });
            menu.addMenuItem(openLauncher);

            const showGrid = new PopupMenu.PopupMenuItem('Abrir cuadrícula de GNOME');
            showGrid.add_style_class_name('winos-menu-item');
            showGrid.connect('activate', () => Main.overview.showApps());
            menu.addMenuItem(showGrid);
        }

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const prefsItem = new PopupMenu.PopupMenuItem('Preferencias del Dock…');
        prefsItem.add_style_class_name('winos-menu-item');
        prefsItem.connect('activate', () => this._extension?.openPreferences());
        menu.addMenuItem(prefsItem);

        stylePopupMenu(menu, this._settings);
        menu.connect('open-state-changed', (_m, isOpen) => {
            if (!isOpen && this._contextMenu === menu) {
                if (this._menuCloseIdleId) {
                    GLib.source_remove(this._menuCloseIdleId);
                    this._menuCloseIdleId = 0;
                }
                this._menuCloseIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._menuCloseIdleId = 0;
                    if (!this._enabled)
                        return GLib.SOURCE_REMOVE;
                    if (this._contextMenu === menu)
                        this._closeContextMenu();
                    this._scheduleHideGrace();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
        menu.open(true);
    }

    _onDockPointerEnter() {
        this._pointerInside = true;
        this._cancelLeaveTimer();
        this._wakeLoop();
    }

    _onDockPointerLeave(event) {
        const related = event?.get_related?.() ?? null;
        if (related && this._dockStage?.contains(related))
            return;
        this._pointerInside = false;
        this._smoothX = Number.NaN;
        this._setTooltip(null);
        this._scheduleHideGrace();
        this._wakeLoop();
    }

    _setTooltip(item) {
        if (!this._tooltip || !this._tooltipLabel)
            return;

        if (!item || this._launcher?.isOpen || this._contextMenu?.isOpen) {
            this._tooltip.hide();
            return;
        }

        this._tooltipLabel.text = item.label;
        this._tooltip.show();

        const [, natW] = this._tooltip.get_preferred_width(-1);
        const w = Math.max(40, Math.round(natW));
        const stageW = this._dockStage.width;
        const x = clamp(Math.round(item.centerX - w * 0.5), 6, Math.max(6, stageW - w - 6));
        const y = Math.max(2, Math.round(item.topY - DOCK.tooltipHeight - DOCK.tooltipGapY));
        this._tooltip.set_position(x, y);
    }

    _onEdgeEnter() {
        this._cancelLeaveTimer();
        if (this._edgeRevealed || this._edgeTimeoutId)
            return;
        this._edgeTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DOCK.autoHideDelayMs, () => {
            this._edgeTimeoutId = 0;
            this._edgeRevealed = true;
            this._wakeLoop();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelEdgeRevealTimer() {
        if (this._edgeTimeoutId) {
            GLib.source_remove(this._edgeTimeoutId);
            this._edgeTimeoutId = 0;
        }
    }

    _scheduleHideGrace() {
        this._cancelLeaveTimer();
        const cfg = this._getConfig();
        if (cfg.hideMode === 'always')
            return;
        if (this._pointerInside || this._launcher?.isOpen || this._contextMenu?.isOpen)
            return;

        this._leaveTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DOCK.autoHideLeaveGraceMs, () => {
            this._leaveTimeoutId = 0;
            if (!this._pointerInside && !this._launcher?.isOpen && !this._contextMenu?.isOpen) {
                this._edgeRevealed = false;
                this._wakeLoop();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelLeaveTimer() {
        if (this._leaveTimeoutId) {
            GLib.source_remove(this._leaveTimeoutId);
            this._leaveTimeoutId = 0;
        }
    }

    _hasOverlappingWindow() {
        const monitor = Main.layoutManager.primaryMonitor;
        const ws = global.workspace_manager?.get_active_workspace();
        if (!monitor || !ws)
            return false;

        const cfg = this._getConfig();
        const dockBandTop = monitor.y + monitor.height - cfg.pillHeight - cfg.bottomMargin - 2;

        for (const win of ws.list_windows()) {
            if (win.minimized || win.skip_taskbar)
                continue;
            const wtype = win.get_window_type();
            if (wtype !== Meta.WindowType.NORMAL && wtype !== Meta.WindowType.DIALOG)
                continue;
            if (win.get_monitor() !== monitor.index)
                continue;

            const isMax = Boolean(
                win.maximized_vertically ||
                win.maximized_horizontally ||
                (typeof win.get_maximized === 'function' && win.get_maximized() !== 0)
            );
            if (isMax)
                return true;

            const rect = win.get_frame_rect();
            const dockLeft = monitor.x + this._pillRect.x;
            const dockRight = dockLeft + this._pillRect.width;
            const horizOverlap = rect.x < dockRight && (rect.x + rect.width) > dockLeft;
            const vertOverlap = (rect.y + rect.height) > dockBandTop;
            if (horizOverlap && vertOverlap)
                return true;
        }
        return false;
    }

    _shouldHide(cfg) {
        if (!cfg.enabled || Main.overview.visible)
            return true;
        if (cfg.hideMode === 'always')
            return false;
        if (this._pointerInside || this._edgeRevealed || this._launcher?.isOpen || this._contextMenu?.isOpen)
            return false;
        if (cfg.hideMode === 'autohide')
            return true;
        return this._hasOverlappingWindow();
    }

    _wakeLoop() {
        if (this._enabled && this._frameLoop)
            this._frameLoop.start();
    }

    _stepFrame(dt) {
        if (!this._enabled || !this._settings || !this._dockStage)
            return false;

        const cfg = this._getConfig();
        const [gx, gy] = global.get_pointer();
        const localX = gx - this._dockStage.x;
        const localY = gy - this._dockStage.y;

        const stageW = this._dockStage.width;
        const stageH = this._dockStage.height;

        const hideGoal = this._shouldHide(cfg) ? 1.0 : 0.0;
        let busy = false;

        if (!cfg.reduceMotion && !this._hideSpring.isSettled(hideGoal, 0.003)) {
            this._hideSpring.step(hideGoal, SPRINGS.dockHide.omega, SPRINGS.dockHide.zeta, dt);
            busy = true;
        } else {
            this._hideSpring.snap(hideGoal);
        }

        const pillTop = stageH - cfg.bottomMargin - cfg.pillHeight;
        const magnifiedNow = this._items.some(it => it.scaleSpring.value > 1.02);
        const topReach = pillTop - (magnifiedNow ? (cfg.maxScale - 1) * cfg.baseSize + 8 : 6);
        const pointerOverPillArea = this._pointerInside &&
            this._hideSpring.value < 0.08 &&
            !this._launcher?.isOpen &&
            !this._contextMenu?.isOpen &&
            localX >= this._pillRect.x - 16 &&
            localX <= this._pillRect.x + this._pillRect.width + 16 &&
            localY >= topReach &&
            localY <= stageH;

        if (!pointerOverPillArea || cfg.reduceMotion || Number.isNaN(this._smoothX)) {
            this._smoothX = localX;
        } else {
            const alpha = 1 - Math.exp(-dt / DOCK.smoothTau);
            this._smoothX += (localX - this._smoothX) * alpha;
            if (Math.abs(this._smoothX - localX) > 0.2)
                busy = true;
            else
                this._smoothX = localX;
        }

        // Calcular centros de reposo para evaluar la curva cos² de forma estable.
        const {fitScale, restCenters} = this._computeRestingMetrics(cfg, stageW);
        const effectiveBase = cfg.baseSize * fitScale;

        for (let i = 0; i < this._items.length; i++) {
            const item = this._items[i];
            item.goalScale = pointerOverPillArea
                ? cosineMagnifyScale(
                    this._smoothX - restCenters[i],
                    effectiveBase,
                    cfg.maxScale,
                    DOCK.influenceRadiusFactor
                )
                : 1.0;

            if (!cfg.reduceMotion && !item.scaleSpring.isSettled(item.goalScale, 0.002)) {
                item.scaleSpring.step(
                    item.goalScale,
                    SPRINGS.dockMagnify.omega,
                    SPRINGS.dockMagnify.zeta,
                    dt
                );
                busy = true;
            } else {
                item.scaleSpring.snap(item.goalScale);
            }
        }

        this._layoutItems(fitScale);
        return busy;
    }

    _computeRestingMetrics(cfg, stageW) {
        const count = this._items.length;
        if (count === 0)
            return {fitScale: 1.0, restCenters: []};

        let sepCount = 0;
        for (const it of this._items) {
            if (it.sepBefore)
                sepCount++;
        }

        const gapsW = Math.max(0, count - 1) * DOCK.gap + sepCount * DOCK.groupGap;
        const rawIconsW = count * cfg.baseSize;
        const maxPillW = Math.max(180, stageW - 24);
        const availIconsW = Math.max(64, maxPillW - 2 * DOCK.padX - gapsW);
        const fitScale = rawIconsW > availIconsW ? availIconsW / rawIconsW : 1.0;
        const effBase = cfg.baseSize * fitScale;

        const restPillW = rawIconsW * fitScale + gapsW + 2 * DOCK.padX;
        let x = (stageW - restPillW) * 0.5 + DOCK.padX;
        const restCenters = [];

        for (let i = 0; i < count; i++) {
            if (i > 0)
                x += DOCK.gap + (this._items[i].sepBefore ? DOCK.groupGap : 0);
            restCenters.push(x + effBase * 0.5);
            x += effBase;
        }

        return {fitScale, restCenters};
    }

    _layoutItems(passedFitScale = null) {
        if (!this._dockStage || !this._pill)
            return;

        const cfg = this._getConfig();
        const stageW = this._dockStage.width;
        const stageH = this._dockStage.height;
        const count = this._items.length;

        const fitScale = passedFitScale ?? this._computeRestingMetrics(cfg, stageW).fitScale;
        const effBase = cfg.baseSize * fitScale;

        const sizes = [];
        let contentW = 0;
        for (let i = 0; i < count; i++) {
            const drawSize = effBase * this._items[i].scaleSpring.value;
            sizes.push(drawSize);
            contentW += drawSize;
            if (i > 0)
                contentW += DOCK.gap + (this._items[i].sepBefore ? DOCK.groupGap : 0);
        }

        const pillW = Math.round(contentW + 2 * DOCK.padX);
        const pillH = cfg.pillHeight;
        const hideOffset = Math.round(this._hideSpring.value * cfg.hideDistance);
        const pillX = Math.round((stageW - pillW) * 0.5);
        const pillY = Math.round(stageH - cfg.bottomMargin - pillH + hideOffset);

        this._pillRect = {x: pillX, y: pillY, width: pillW, height: pillH};
        this._pillBlur?.syncBounds(
            pillX,
            pillY,
            pillW,
            pillH,
            this._dockStage.x + pillX,
            this._dockStage.y + pillY,
            cfg.pillRadius
        );
        this._pill.set_position(pillX, pillY);
        this._pill.set_size(pillW, pillH);
        if (Math.abs(pillW - this._lastPillWidth) >= 1) {
            this._lastPillWidth = pillW;
            this._pillRim?.queue_repaint();
        }

        const baselineY = pillY + pillH - DOCK.padY;
        const dotY = pillY + pillH - DOCK.dotBottomOffset;
        let curX = pillX + DOCK.padX;

        for (let i = 0; i < count; i++) {
            const item = this._items[i];
            if (i > 0) {
                if (item.sepBefore && this._separator) {
                    const sepX = Math.round(curX + (DOCK.gap + DOCK.groupGap) * 0.5);
                    const sepH = Math.max(12, pillH - 2 * DOCK.sepInsetY);
                    this._separator.set_position(sepX, pillY + DOCK.sepInsetY);
                    this._separator.set_size(1, sepH);
                }
                curX += DOCK.gap + (item.sepBefore ? DOCK.groupGap : 0);
            }

            const drawSize = sizes[i];
            const centerX = curX + drawSize * 0.5;
            const scaleRatio = drawSize / item.sourceSize;

            item.centerX = centerX;
            item.drawSize = drawSize;
            item.topY = baselineY - drawSize;

            item.visual.set_scale(scaleRatio, scaleRatio);
            item.visual.set_position(
                Math.round(centerX - item.sourceSize * 0.5),
                Math.round(baselineY - item.sourceSize)
            );

            item.hitButton.set_position(Math.round(curX), Math.round(baselineY - drawSize));
            item.hitButton.set_size(Math.round(drawSize), Math.round(drawSize + DOCK.padY));

            if (item.dot) {
                item.dot.set_position(
                    Math.round(centerX - DOCK.dotSize * 0.5),
                    Math.round(dotY)
                );
            }

            curX += drawSize;
        }

        if (this._hoveredItem && this._tooltip?.visible)
            this._setTooltip(this._hoveredItem);
    }

    destroy() {
        this._enabled = false;
        if (this._keybindingAdded) {
            try {
                Main.wm.removeKeybinding('toggle-start-launcher');
            } catch (_e) {
                // Ignorar si ya fue eliminado por el gestor de ventanas.
            }
            this._keybindingAdded = false;
        }
        this._cancelEdgeRevealTimer();
        this._cancelLeaveTimer();

        if (this._rebuildIdleId) {
            GLib.source_remove(this._rebuildIdleId);
            this._rebuildIdleId = 0;
        }
        if (this._menuCloseIdleId) {
            GLib.source_remove(this._menuCloseIdleId);
            this._menuCloseIdleId = 0;
        }

        if (this._frameLoop) {
            this._frameLoop.destroy();
            this._frameLoop = null;
        }

        this._closeContextMenu();
        this._menuManager = null;

        if (this._launcher) {
            this._launcher.destroy();
            this._launcher = null;
        }

        if (this._trashCancellable) {
            this._trashCancellable.cancel();
            this._trashCancellable = null;
        }
        if (this._trashMonitor) {
            if (this._trashMonitorId) {
                this._trashMonitor.disconnect(this._trashMonitorId);
                this._trashMonitorId = 0;
            }
            this._trashMonitor.cancel();
            this._trashMonitor = null;
        }
        this._trashFile = null;

        this._clearWindowSignals();
        for (const {obj, id} of this._signals) {
            if (obj && id)
                obj.disconnect(id);
        }
        this._signals = [];

        this._setStrutActive(false);
        if (this._strutBox) {
            this._strutBox.destroy();
            this._strutBox = null;
        }

        if (this._edgeTrigger) {
            Main.layoutManager.removeChrome(this._edgeTrigger);
            this._edgeTrigger.destroy();
            this._edgeTrigger = null;
        }

        if (this._pillBlur) {
            this._pillBlur.destroy();
            this._pillBlur = null;
        }

        if (this._dockStage) {
            try {
                Main.layoutManager.removeChrome(this._dockStage);
            } catch (_e) {
                // Ya desconectado del gestor de diseño.
            }
            this._dockStage.destroy();
            this._dockStage = null;
        }

        this._pill = null;
        this._pillRim = null;
        this._itemsLayer = null;
        this._separator = null;
        this._tooltip = null;
        this._tooltipLabel = null;
        this._items = [];
        this._hoveredItem = null;
        this._settings = null;
        this._extension = null;
        this._logDebug = null;
    }
}
