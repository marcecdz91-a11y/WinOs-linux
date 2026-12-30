import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    CC_CONTROLS_CATALOG,
    CC_DEFAULT_CONTROLS,
    normalizeCcControls,
} from './src/core/ccCatalog.js';
import {
    TOPBAR_CATEGORIES,
    TOPBAR_DEFAULT_ITEMS,
    normalizeTopBarItems,
} from './src/core/topBarCatalog.js';
import {
    WIDGET_CATALOG,
    WIDGET_SIZES,
    buildDefaultWidgetsLayout,
    nextWidgetId,
    parseWidgetsLayout,
    serializeWidgetsLayout,
} from './src/core/widgetsCatalog.js';

export default class WinOsLinuxPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const signalCleanup = [];

        window.set_title('Preferencias de WinOs-linux');
        window.set_default_size(860, 600);
        window.set_search_enabled(true);

        window.add(this._buildGeneralPage(settings));
        window.add(this._buildDockPage(settings, signalCleanup));
        window.add(this._buildTopBarPage(settings, signalCleanup));
        window.add(this._buildDynamicIslandPage(settings, signalCleanup));
        window.add(this._buildWidgetsPage(settings, signalCleanup));
        window.add(this._buildAppearancePage(settings, signalCleanup));

        let initialPage = GLib.getenv('WINOS_PREFS_PAGE');
        if (!initialPage) {
            initialPage = settings.get_string('prefs-initial-page');
            if (initialPage)
                settings.set_string('prefs-initial-page', '');
        }
        if (initialPage)
            window.set_visible_page_name(initialPage);

        window.connect('close-request', () => {
            for (const {obj, id} of signalCleanup) {
                if (id)
                    obj.disconnect(id);
            }
            signalCleanup.length = 0;
            return false;
        });
    }

    _bindSwitch(settings, key, title, subtitle) {
        const row = new Adw.SwitchRow({
            title,
            subtitle,
        });
        settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _bindSpin(settings, key, title, subtitle, min, max, step, digits = 0) {
        const adjustment = new Gtk.Adjustment({
            lower: min,
            upper: max,
            step_increment: step,
            page_increment: step * 2,
        });
        const row = new Adw.SpinRow({
            title,
            subtitle,
            adjustment,
            digits,
        });
        settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        return row;
    }

    _bindCombo(settings, key, title, subtitle, options, signalCleanup) {
        const labels = options.map(opt => opt.label);
        const values = options.map(opt => opt.value);

        const row = new Adw.ComboRow({
            title,
            subtitle,
            model: Gtk.StringList.new(labels),
        });

        const syncFromSettings = () => {
            const current = settings.get_string(key);
            const idx = values.indexOf(current);
            const safeIdx = idx >= 0 ? idx : 0;
            if (row.selected !== safeIdx)
                row.selected = safeIdx;
        };

        syncFromSettings();

        row.connect('notify::selected', () => {
            const chosen = values[row.selected];
            if (chosen && settings.get_string(key) !== chosen)
                settings.set_string(key, chosen);
        });

        const settingsId = settings.connect(`changed::${key}`, syncFromSettings);
        signalCleanup.push({obj: settings, id: settingsId});

        return row;
    }

    _buildGeneralPage(settings) {
        const page = new Adw.PreferencesPage({
            name: 'general',
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });

        const statusGroup = new Adw.PreferencesGroup({
            title: 'WinOs-linux · Fase 3',
            description: 'Barra superior, Dock flotante, Dynamic Island, Centro de Control flotante y Widgets de escritorio.',
        });

        const menuHintRow = new Adw.ActionRow({
            title: 'Accesos rápidos desde la barra superior',
            subtitle: 'Usa el logotipo WinOs (izquierda) o clic derecho sobre la barra para gestionar íconos y ajustes.',
        });
        menuHintRow.add_prefix(new Gtk.Image({
            icon_name: 'view-grid-symbolic',
        }));
        statusGroup.add(menuHintRow);

        statusGroup.add(this._bindSwitch(
            settings,
            'reduce-motion',
            'Reducir animaciones',
            'Desactiva la lupa del Dock y minimiza las transiciones visuales en toda la extensión.'
        ));

        statusGroup.add(this._bindSwitch(
            settings,
            'debug-logging',
            'Registro de depuración local',
            'Escribe trazas locales en journalctl para diagnosticar la extensión sin salir del equipo.'
        ));

        page.add(statusGroup);

        const privacyGroup = new Adw.PreferencesGroup({
            title: 'Privacidad y reversibilidad',
            description: 'Diseño limpio sin telemetría ni archivos fuera de ~/.local.',
        });

        const infoRow = new Adw.ActionRow({
            title: 'Sin telemetría y activación 100 % reversible',
            subtitle: 'Desactivar o desinstalar restaura automáticamente la barra superior original y Ubuntu Dock.',
        });
        infoRow.add_prefix(new Gtk.Image({
            icon_name: 'security-high-symbolic',
        }));
        privacyGroup.add(infoRow);

        const versionRow = new Adw.ActionRow({
            title: 'Versión instalada',
            subtitle: `${this.metadata['version-name'] ?? '0.4.0'} · ${this.metadata.uuid}`,
        });
        versionRow.add_prefix(new Gtk.Image({
            icon_name: 'dialog-information-symbolic',
        }));
        privacyGroup.add(versionRow);

        page.add(privacyGroup);
        return page;
    }

    _buildDockPage(settings, signalCleanup) {
        const page = new Adw.PreferencesPage({
            name: 'dock',
            title: 'Dock',
            icon_name: 'view-app-grid-symbolic',
        });

        const mainGroup = new Adw.PreferencesGroup({
            title: 'Dock flotante Liquid Glass',
            description: 'Todos los cambios se aplican en vivo sobre el Dock sin reiniciar sesión.',
        });

        mainGroup.add(this._bindSwitch(
            settings,
            'dock-enabled',
            'Activar Dock flotante',
            'Muestra la cápsula flotante inferior con favoritos y aplicaciones activas.'
        ));

        mainGroup.add(this._bindSwitch(
            settings,
            'hide-ubuntu-dock',
            'Ocultar Ubuntu Dock automáticamente',
            'Desactiva temporalmente el dock nativo de Ubuntu mientras WinOs-linux esté activo y lo restaura al desactivar.'
        ));

        mainGroup.add(this._bindCombo(
            settings,
            'dock-hide-mode',
            'Modo de visibilidad',
            'Controla si el Dock reserva espacio fijo o se oculta al haber ventanas.',
            [
                {value: 'always', label: 'Siempre visible'},
                {value: 'intellihide', label: 'Esquivar ventanas'},
                {value: 'autohide', label: 'Ocultación automática'},
            ],
            signalCleanup
        ));

        mainGroup.add(this._bindSpin(
            settings,
            'dock-icon-size',
            'Tamaño base de iconos (px)',
            'Referencia WinOs: 48 px (cápsula de 64 px).',
            28,
            88,
            2,
            0
        ));

        mainGroup.add(this._bindSpin(
            settings,
            'dock-max-scale',
            'Lupa / magnificación máxima',
            'Aumento suave con curva cos² al pasar el puntero (1.75× por defecto; 1.00× desactiva la lupa).',
            1.0,
            2.2,
            0.05,
            2
        ));

        mainGroup.add(this._bindSpin(
            settings,
            'dock-bottom-margin',
            'Margen inferior (px)',
            'Separación flotante respecto al borde inferior de la pantalla (8 px por defecto).',
            0,
            32,
            2,
            0
        ));

        page.add(mainGroup);

        const itemsGroup = new Adw.PreferencesGroup({
            title: 'Accesos del Dock',
            description: 'Configura el botón Inicio y la sección derecha separada del Dock.',
        });

        itemsGroup.add(this._bindSwitch(
            settings,
            'dock-show-start',
            'Mostrar botón Inicio',
            'Muestra el botón de lanzamiento en el extremo izquierdo del Dock.'
        ));

        itemsGroup.add(this._bindCombo(
            settings,
            'dock-start-action',
            'Acción del botón Inicio',
            'Elige qué abrir al pulsar el botón Inicio del Dock.',
            [
                {value: 'launcher', label: 'Menú Liquid Glass'},
                {value: 'overview-apps', label: 'Cuadrícula de GNOME'},
            ],
            signalCleanup
        ));

        itemsGroup.add(this._bindSwitch(
            settings,
            'dock-show-apps-button',
            'Mostrar botón Aplicaciones adicional',
            'Opcional (desactivado por defecto): añade un segundo acceso a la cuadrícula de GNOME junto a la Papelera.'
        ));

        itemsGroup.add(this._bindSwitch(
            settings,
            'dock-show-trash',
            'Mostrar Papelera',
            'Incluye la Papelera en el extremo derecho con estado lleno/vacío y menú contextual.'
        ));

        page.add(itemsGroup);
        return page;
    }

    _buildTopBarPage(settings, signalCleanup) {
        const page = new Adw.PreferencesPage({
            name: 'topbar',
            title: 'Barra superior',
            icon_name: 'preferences-desktop-display-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Barra superior Liquid Glass',
            description: 'Estética fiel a WinOs, 100 % reversible al desactivar la extensión.',
        });

        group.add(this._bindSwitch(
            settings,
            'topbar-enabled',
            'Activar barra superior WinOs',
            'Aplica cristal translúcido, menú izquierdo de 4 cuadros e íconos derechos configurables.'
        ));

        group.add(this._bindSpin(
            settings,
            'topbar-height',
            'Altura de la barra (px)',
            'Altura en píxeles de la barra superior (30 px según referencia WinOs).',
            24,
            48,
            1,
            0
        ));

        group.add(this._bindSpin(
            settings,
            'topbar-opacity',
            'Opacidad de la barra (%)',
            'Densidad base del cristal de la barra superior (39 % por defecto).',
            15,
            95,
            3,
            0
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-show-app-title',
            'Mostrar aplicación activa',
            'Muestra el nombre de la ventana enfocada o «Escritorio» junto al logotipo izquierdo.'
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-autohide',
            'Ocultar barra automáticamente',
            'Desliza la barra fuera de la pantalla y la muestra al acercar el puntero arriba.'
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-lock-icons',
            'Bloquear íconos de la barra',
            'Impide quitar los íconos activos desde el menú contextual o este panel.'
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-floating',
            'Modo flotante con márgenes',
            'Separa la barra de los bordes con márgenes laterales y esquinas redondeadas.'
        ));

        group.add(this._bindSwitch(
            settings,
            'compact-calendar-enabled',
            'Calendario compacto Liquid Glass',
            'Abre un calendario compacto al pulsar el reloj (desactívalo para usar el menú nativo).'
        ));

        page.add(group);

        // Íconos de la barra sincronizados en vivo con clic derecho -> «Añadir ícono a la barra >»
        const iconsGroup = new Adw.PreferencesGroup({
            title: 'Íconos de la barra superior',
            description: 'Sincronizado en vivo con el menú de clic derecho de la barra superior.',
        });

        const rowEntries = [];
        const categoryMeta = [];
        let syncingItems = false;

        const syncAllItemSwitches = () => {
            syncingItems = true;
            try {
                const enabledSet = new Set(normalizeTopBarItems(settings.get_strv('topbar-enabled-items')));
                const locked = settings.get_boolean('topbar-lock-icons');

                for (const entry of rowEntries) {
                    const isOn = enabledSet.has(entry.id);
                    if (entry.row.active !== isOn)
                        entry.row.active = isOn;
                    entry.row.sensitive = !(locked && isOn);
                }

                for (const cm of categoryMeta) {
                    let count = 0;
                    for (const item of cm.items) {
                        if (enabledSet.has(item.id))
                            count += 1;
                    }
                    cm.expander.subtitle = `${count} de ${cm.items.length} activos`;
                }
            } finally {
                syncingItems = false;
            }
        };

        for (const cat of TOPBAR_CATEGORIES) {
            const expander = new Adw.ExpanderRow({
                title: cat.title,
                subtitle: '',
            });
            expander.add_prefix(new Gtk.Image({
                icon_name: cat.icon,
            }));

            for (const item of cat.items) {
                const switchRow = new Adw.SwitchRow({
                    title: item.label,
                });
                switchRow.add_prefix(new Gtk.Image({
                    icon_name: item.icon,
                }));

                switchRow.connect('notify::active', () => {
                    if (syncingItems)
                        return;
                    const desired = switchRow.active;
                    if (!desired && settings.get_boolean('topbar-lock-icons')) {
                        syncAllItemSwitches();
                        return;
                    }
                    const current = new Set(normalizeTopBarItems(settings.get_strv('topbar-enabled-items')));
                    if (desired)
                        current.add(item.id);
                    else
                        current.delete(item.id);
                    settings.set_strv('topbar-enabled-items', normalizeTopBarItems([...current]));
                });

                expander.add_row(switchRow);
                rowEntries.push({id: item.id, row: switchRow});
            }

            categoryMeta.push({expander, items: cat.items});
            iconsGroup.add(expander);
        }

        const resetRow = new Adw.ActionRow({
            title: 'Restaurar íconos predeterminados',
            subtitle: 'Vuelve al conjunto por defecto de WinOs (Batería, Pulso, Red, Rendimiento, Buscar, Control, Campana, Reloj, Cuenta).',
        });
        const resetBtn = new Gtk.Button({
            label: 'Restaurar',
            valign: Gtk.Align.CENTER,
        });
        resetBtn.connect('clicked', () => {
            settings.set_strv('topbar-enabled-items', [...TOPBAR_DEFAULT_ITEMS]);
        });
        resetRow.add_suffix(resetBtn);
        iconsGroup.add(resetRow);

        syncAllItemSwitches();
        signalCleanup.push({
            obj: settings,
            id: settings.connect('changed::topbar-enabled-items', syncAllItemSwitches),
        });
        signalCleanup.push({
            obj: settings,
            id: settings.connect('changed::topbar-lock-icons', syncAllItemSwitches),
        });

        page.add(iconsGroup);
        return page;
    }

    _buildDynamicIslandPage(settings, signalCleanup) {
        const page = new Adw.PreferencesPage({
            name: 'island',
            title: 'Dynamic Island',
            icon_name: 'starred-symbolic',
        });

        const islandGroup = new Adw.PreferencesGroup({
            title: 'Dynamic Island Liquid Glass',
            description: 'Cápsula superior para multimedia MPRIS2, energía, volumen y avisos con resortes suaves.',
        });

        islandGroup.add(this._bindSwitch(
            settings,
            'island-enabled',
            'Activar Dynamic Island',
            'Muestra la cápsula superior centrada y permite expandirla con clic o Super+Alt+I.'
        ));

        islandGroup.add(this._bindSpin(
            settings,
            'island-size',
            'Escala de la isla (%)',
            'Ajusta el tamaño proporcional de la cápsula y el panel expandido (100 % por defecto).',
            80,
            150,
            5,
            0
        ));

        islandGroup.add(this._bindSwitch(
            settings,
            'island-reposition-clock',
            'Desplazar reloj a la derecha',
            'Evita solapamientos moviendo el reloj de GNOME a la derecha (se restaura al desactivar).'
        ));

        islandGroup.add(this._bindSwitch(
            settings,
            'island-show-media',
            'Controles multimedia (MPRIS2)',
            'Muestra ecualizador, pista, carátula local y botones de reproducción en vivo.'
        ));

        islandGroup.add(this._bindSwitch(
            settings,
            'island-show-notifications',
            'Avisos de notificaciones',
            'Refleja las notificaciones entrantes en un banner compacto de Dynamic Island.'
        ));

        islandGroup.add(this._bindSwitch(
            settings,
            'island-show-power',
            'Avisos de energía y batería',
            'Notifica al conectar o desconectar el cargador y en niveles bajos de batería.'
        ));

        islandGroup.add(this._bindSwitch(
            settings,
            'island-show-volume',
            'Aviso compacto de volumen',
            'Muestra el nivel de sonido en la isla al subir, bajar o silenciar el volumen.'
        ));

        islandGroup.add(this._bindSwitch(
            settings,
            'island-show-clipboard',
            'Aviso discreto de portapapeles',
            'Confirma brevemente al copiar contenido sin leer ni guardar texto sensible.'
        ));

        page.add(islandGroup);

        const ccGroup = new Adw.PreferencesGroup({
            title: 'Centro de Control flotante Liquid Glass',
            description: 'Cápsulas flotantes individuales accesibles desde la barra superior o Super+Alt+C.',
        });

        ccGroup.add(this._bindSwitch(
            settings,
            'control-center-enabled',
            'Activar Centro de Control',
            'Muestra las cápsulas flotantes Liquid Glass al pulsar el ícono de Control en la barra.'
        ));

        ccGroup.add(this._bindSwitch(
            settings,
            'cc-hide-unavailable-hardware',
            'Ocultar hardware no disponible',
            'Oculta Bluetooth, Modo avión o Brillo cuando el equipo o VM no expone ese hardware.'
        ));

        const ccExpander = new Adw.ExpanderRow({
            title: 'Controles visibles del Centro de Control',
            subtitle: '',
        });
        ccExpander.add_prefix(new Gtk.Image({
            icon_name: 'emblem-system-symbolic',
        }));

        const ccRows = [];
        let syncingCc = false;
        const syncCcSwitches = () => {
            syncingCc = true;
            try {
                const enabledSet = new Set(normalizeCcControls(settings.get_strv('cc-enabled-controls')));
                let count = 0;
                for (const entry of ccRows) {
                    const isOn = enabledSet.has(entry.id);
                    if (isOn)
                        count += 1;
                    if (entry.row.active !== isOn)
                        entry.row.active = isOn;
                }
                ccExpander.subtitle = `${count} de ${ccRows.length} controles activos`;
            } finally {
                syncingCc = false;
            }
        };

        for (const item of CC_CONTROLS_CATALOG) {
            const sw = new Adw.SwitchRow({
                title: item.label,
                subtitle: item.description,
            });
            sw.add_prefix(new Gtk.Image({icon_name: item.icon}));
            sw.connect('notify::active', () => {
                if (syncingCc)
                    return;
                const set = new Set(normalizeCcControls(settings.get_strv('cc-enabled-controls')));
                if (sw.active)
                    set.add(item.id);
                else
                    set.delete(item.id);
                settings.set_strv('cc-enabled-controls', normalizeCcControls([...set]));
            });
            ccExpander.add_row(sw);
            ccRows.push({id: item.id, row: sw});
        }

        syncCcSwitches();
        signalCleanup.push({
            obj: settings,
            id: settings.connect('changed::cc-enabled-controls', syncCcSwitches),
        });
        ccGroup.add(ccExpander);

        const ccResetRow = new Adw.ActionRow({
            title: 'Restaurar controles del Centro de Control',
            subtitle: 'Vuelve al conjunto por defecto de cápsulas y deslizadores.',
        });
        const ccResetBtn = new Gtk.Button({
            label: 'Restaurar',
            valign: Gtk.Align.CENTER,
        });
        ccResetBtn.connect('clicked', () => {
            settings.set_strv('cc-enabled-controls', [...CC_DEFAULT_CONTROLS]);
        });
        ccResetRow.add_suffix(ccResetBtn);
        ccGroup.add(ccResetRow);

        const shortcutsRow = new Adw.ActionRow({
            title: 'Atajos de teclado rápidos',
            subtitle: 'Dynamic Island: Super+Alt+I · Centro de Control: Super+Alt+C · Inicio: Super+Alt+A',
        });
        shortcutsRow.add_prefix(new Gtk.Image({
            icon_name: 'input-keyboard-symbolic',
        }));
        ccGroup.add(shortcutsRow);

        page.add(ccGroup);
        return page;
    }

    _buildWidgetsPage(settings, signalCleanup) {
        const page = new Adw.PreferencesPage({
            name: 'widgets',
            title: 'Widgets',
            icon_name: 'application-x-addon-symbolic',
        });

        const mainGroup = new Adw.PreferencesGroup({
            title: 'Widgets compactos de escritorio',
            description: 'Flotan en la capa de escritorio bajo las ventanas, sin robar foco y 100 % reversibles.',
        });

        mainGroup.add(this._bindSwitch(
            settings,
            'widgets-enabled',
            'Activar widgets de escritorio',
            'Muestra los widgets Liquid Glass sobre el fondo de pantalla.'
        ));

        mainGroup.add(this._bindSwitch(
            settings,
            'widgets-hidden',
            'Ocultar widgets temporalmente',
            'Esconde los widgets sin borrar sus posiciones ni tamaños guardados.'
        ));

        mainGroup.add(this._bindSwitch(
            settings,
            'widget-clock-enabled',
            'Reloj estilo Apple de 60 marcas',
            'Muestra los widgets de reloj con 60 marcas perimetrales de segundos.'
        ));

        mainGroup.add(this._bindCombo(
            settings,
            'widget-clock-24h',
            'Formato horario del reloj',
            'Elige entre el ajuste del sistema, 24 horas o 12 horas (AM/PM).',
            [
                {value: 'auto', label: 'Automático (sistema)'},
                {value: '24h', label: '24 horas'},
                {value: '12h', label: '12 horas (AM/PM)'},
            ],
            signalCleanup
        ));

        mainGroup.add(this._bindSwitch(
            settings,
            'widget-system-enabled',
            'Monitor de sistema y batería',
            'Anillos locales de CPU, memoria RAM y nivel de batería sin servicios externos.'
        ));

        page.add(mainGroup);

        const noteGroup = new Adw.PreferencesGroup({
            title: 'Nota rápida local',
            description: 'Se guarda solo en GSettings local (cero telemetría) y se refleja en vivo.',
        });

        const noteRow = new Adw.EntryRow({
            title: 'Texto de Nota rápida',
        });
        settings.bind('widget-quick-note-text', noteRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        noteGroup.add(noteRow);
        page.add(noteGroup);

        const galleryGroup = new Adw.PreferencesGroup({
            title: 'Añadir o restaurar widgets',
            description: 'También puedes pulsar «Editar widgets…» en el menú WinOs para arrastrar y redimensionar.',
        });

        const countRow = new Adw.ActionRow({
            title: 'Widgets en el escritorio',
            subtitle: '',
        });
        countRow.add_prefix(new Gtk.Image({icon_name: 'view-grid-symbolic'}));

        const syncWidgetSummary = () => {
            const items = parseWidgetsLayout(settings.get_string('widgets-layout'));
            countRow.subtitle = items.length === 0
                ? 'Sin widgets añadidos (usa los botones inferiores o «Restaurar»).'
                : `${items.length} widgets configurados en la cuadrícula de escritorio.`;
        };
        syncWidgetSummary();
        signalCleanup.push({
            obj: settings,
            id: settings.connect('changed::widgets-layout', syncWidgetSummary),
        });
        galleryGroup.add(countRow);

        for (const spec of WIDGET_CATALOG) {
            const row = new Adw.ActionRow({
                title: spec.title,
                subtitle: spec.description,
            });
            row.add_prefix(new Gtk.Image({icon_name: spec.icon}));

            const btnBox = new Gtk.Box({
                orientation: Gtk.Orientation.HORIZONTAL,
                spacing: 6,
                valign: Gtk.Align.CENTER,
            });
            for (const sz of spec.sizes) {
                const btn = new Gtk.Button({
                    label: `+ ${WIDGET_SIZES[sz].label}`,
                });
                btn.connect('clicked', () => {
                    const list = parseWidgetsLayout(settings.get_string('widgets-layout'));
                    const offset = list.length * 18;
                    list.push({
                        id: nextWidgetId(spec.type, list),
                        type: spec.type,
                        size: sz,
                        x: 20 + (offset % 240),
                        y: 44 + (offset % 180),
                    });
                    if (settings.get_boolean('widgets-hidden'))
                        settings.set_boolean('widgets-hidden', false);
                    settings.set_string('widgets-layout', serializeWidgetsLayout(list));
                });
                btnBox.append(btn);
            }
            row.add_suffix(btnBox);
            galleryGroup.add(row);
        }

        const resetRow = new Adw.ActionRow({
            title: 'Restaurar distribución predeterminada',
            subtitle: 'Coloca Calendario (1×1), Reloj 60 marcas (1×1) y Sistema y batería (2×1).',
        });
        const resetBtn = new Gtk.Button({
            label: 'Restaurar',
            valign: Gtk.Align.CENTER,
        });
        resetBtn.connect('clicked', () => {
            settings.set_boolean('widgets-hidden', false);
            settings.set_string('widgets-layout', serializeWidgetsLayout(buildDefaultWidgetsLayout()));
        });
        resetRow.add_suffix(resetBtn);
        galleryGroup.add(resetRow);

        page.add(galleryGroup);
        return page;
    }

    _buildAppearancePage(settings, signalCleanup) {
        const page = new Adw.PreferencesPage({
            name: 'appearance',
            title: 'Apariencia',
            icon_name: 'applications-graphics-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Material Liquid Glass',
            description: 'Controla el modo Transparente (Clear), desenfoque en vivo y borde especular GlassRim en vivo.',
        });

        group.add(this._bindCombo(
            settings,
            'glass-style-mode',
            'Modo de cristal',
            'Transparente (Clear) ofrece el acabado translúcido ligero de WinOs; Predeterminado aumenta el contraste.',
            [
                {value: 'clear', label: 'Transparente (Clear)'},
                {value: 'default', label: 'Predeterminado'},
            ],
            signalCleanup
        ));

        group.add(this._bindSwitch(
            settings,
            'glass-live-blur',
            'Desenfoque en vivo (Shell.BlurEffect)',
            'Difumina el fondo en tiempo real tras la barra, el Dock y los menús (con respaldo automático si no hay aceleración 3D).'
        ));

        group.add(this._bindSwitch(
            settings,
            'glass-rim-enabled',
            'Borde especular direccional (GlassRim)',
            'Dibuja el reflejo superior e inferior estilo Liquid Glass en Cairo.'
        ));

        group.add(this._bindCombo(
            settings,
            'glass-accent-style',
            'Paleta de acento',
            'Cambia el tono de acento aplicado al indicador y resaltados.',
            [
                {value: 'ice', label: 'Hielo (Ice)'},
                {value: 'aurora', label: 'Aurora'},
                {value: 'graphite', label: 'Grafito'},
                {value: 'auto', label: 'Acento del sistema'},
            ],
            signalCleanup
        ));

        group.add(this._bindSpin(
            settings,
            'glass-opacity',
            'Opacidad del cristal (%)',
            'Balance de densidad del cristal (65 % es el punto neutro de referencia).',
            15,
            95,
            5,
            0
        ));

        group.add(this._bindSpin(
            settings,
            'glass-blur-strength',
            'Intensidad de desenfoque (px)',
            'Radio en píxeles del desenfoque en vivo (18 px por defecto).',
            0,
            40,
            2,
            0
        ));

        group.add(this._bindSpin(
            settings,
            'glass-border-radius',
            'Radio de esquinas (px)',
            'Redondeo aplicado a la cápsula del Dock (16 px por defecto).',
            0,
            32,
            2,
            0
        ));

        page.add(group);
        return page;
    }
}
