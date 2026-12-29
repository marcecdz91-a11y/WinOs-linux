import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class WinOsLinuxPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const signalCleanup = [];

        window.set_title('Preferencias de WinOs-linux');
        window.set_default_size(900, 620);
        window.set_search_enabled(true);

        window.add(this._buildGeneralPage(settings));
        window.add(this._buildDockPage(settings, signalCleanup));
        window.add(this._buildTopBarPage(settings));
        window.add(this._buildDynamicIslandPage(settings));
        window.add(this._buildWidgetsPage(settings));
        window.add(this._buildAppearancePage(settings, signalCleanup));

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

    _bindSpin(settings, key, title, subtitle, min, max, step) {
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
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });

        const statusGroup = new Adw.PreferencesGroup({
            title: 'WinOs-linux · Fase 0',
            description: 'Esqueleto base ESM para GNOME Shell 50 con configuración persistente en GSettings.',
        });

        statusGroup.add(this._bindSwitch(
            settings,
            'show-indicator',
            'Indicador de verificación en la barra superior',
            'Muestra la cápsula compacta de WinOs en la barra superior con acceso directo a estas preferencias.'
        ));

        statusGroup.add(this._bindSwitch(
            settings,
            'reduce-motion',
            'Reducir animaciones',
            'Minimiza las transiciones visuales en todos los módulos de la extensión.'
        ));

        statusGroup.add(this._bindSwitch(
            settings,
            'debug-logging',
            'Registro de depuración local',
            'Escribe trazas locales en journalctl para diagnosticar la extensión sin salir del equipo.'
        ));

        page.add(statusGroup);

        const privacyGroup = new Adw.PreferencesGroup({
            title: 'Privacidad y arquitectura',
            description: 'Diseño limpio sin telemetría ni archivos fuera de ~/.local.',
        });

        const infoRow = new Adw.ActionRow({
            title: 'Sin telemetría y activación reversible',
            subtitle: 'Toda la configuración se guarda en GSettings local; desactivar o desinstalar no deja residuos en el sistema.',
        });
        infoRow.add_prefix(new Gtk.Image({
            icon_name: 'security-high-symbolic',
        }));
        privacyGroup.add(infoRow);

        const versionRow = new Adw.ActionRow({
            title: 'Versión instalada',
            subtitle: `${this.metadata['version-name'] ?? '0.1.0'} · ${this.metadata.uuid}`,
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
            title: 'Dock',
            icon_name: 'view-app-grid-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Dock flotante',
            description: 'Preferencias base reservadas para el módulo del Dock flotante (se implementará en fases siguientes).',
        });

        group.add(this._bindSwitch(
            settings,
            'dock-enabled',
            'Activar Dock flotante',
            'Prepara la activación del Dock translúcido estilo WinOs.'
        ));

        group.add(this._bindCombo(
            settings,
            'dock-position',
            'Posición en pantalla',
            'Elige el borde donde se anclará el Dock flotante.',
            [
                {value: 'bottom', label: 'Inferior'},
                {value: 'left', label: 'Izquierda'},
                {value: 'right', label: 'Derecha'},
            ],
            signalCleanup
        ));

        group.add(this._bindSpin(
            settings,
            'dock-icon-size',
            'Tamaño de iconos (px)',
            'Dimensión base de cada lanzador dentro del Dock.',
            24,
            72,
            2
        ));

        group.add(this._bindSwitch(
            settings,
            'dock-autohide',
            'Ocultación inteligente',
            'Oculta el Dock cuando alguna ventana solapa su área.'
        ));

        page.add(group);
        return page;
    }

    _buildTopBarPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Barra superior',
            icon_name: 'preferences-desktop-display-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Barra superior Liquid Glass',
            description: 'Opciones base para personalizar la barra superior de GNOME Shell en próximas fases.',
        });

        group.add(this._bindSwitch(
            settings,
            'topbar-enabled',
            'Estilizar la barra superior',
            'Aplica el acabado translúcido y bordes suaves de WinOs-linux.'
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-floating',
            'Modo flotante con márgenes',
            'Separa la barra superior de los bordes con esquinas redondeadas.'
        ));

        group.add(this._bindSpin(
            settings,
            'topbar-height',
            'Altura de la barra (px)',
            'Ajusta la altura objetivo de la barra superior.',
            24,
            48,
            2
        ));

        page.add(group);
        return page;
    }

    _buildDynamicIslandPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Dynamic Island',
            icon_name: 'starred-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Dynamic Island',
            description: 'Configuración inicial del módulo compacto superior para multimedia y avisos.',
        });

        group.add(this._bindSwitch(
            settings,
            'island-enabled',
            'Activar Dynamic Island',
            'Habilita la cápsula interactiva en la zona superior central.'
        ));

        group.add(this._bindSwitch(
            settings,
            'island-show-media',
            'Controles multimedia',
            'Muestra información de reproducción y accesos rápidos MPRIS.'
        ));

        group.add(this._bindSwitch(
            settings,
            'island-show-notifications',
            'Avisos compactos',
            'Presenta notificaciones breves de forma discreta dentro de la cápsula.'
        ));

        page.add(group);
        return page;
    }

    _buildWidgetsPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Widgets',
            icon_name: 'application-x-addon-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Widgets compactos',
            description: 'Módulos informativos ligeros que se añadirán tras completar la base.',
        });

        group.add(this._bindSwitch(
            settings,
            'widgets-enabled',
            'Activar widgets compactos',
            'Permite mostrar widgets translúcidos en el escritorio o panel.'
        ));

        group.add(this._bindSwitch(
            settings,
            'widget-clock-enabled',
            'Widget de reloj y fecha',
            'Reloj compacto con fecha en español y estilo Liquid Glass.'
        ));

        group.add(this._bindSwitch(
            settings,
            'widget-system-enabled',
            'Widget de rendimiento local',
            'Indicador compacto de uso de CPU y memoria RAM sin servicios externos.'
        ));

        page.add(group);
        return page;
    }

    _buildAppearancePage(settings, signalCleanup) {
        const page = new Adw.PreferencesPage({
            title: 'Apariencia',
            icon_name: 'applications-graphics-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Estilo Liquid Glass',
            description: 'Parámetros visuales globales compartidos por el indicador, barra superior, Dock y widgets.',
        });

        group.add(this._bindCombo(
            settings,
            'glass-accent-style',
            'Paleta de acento',
            'Cambia el tono de acento aplicado a los detalles de la extensión (activo ya en el indicador de Fase 0).',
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
            'Nivel base de translucidez de las superficies Liquid Glass.',
            15,
            95,
            5
        ));

        group.add(this._bindSpin(
            settings,
            'glass-blur-strength',
            'Intensidad de desenfoque (px)',
            'Radio objetivo de desenfoque cuando el compositor lo soporte.',
            0,
            40,
            2
        ));

        group.add(this._bindSpin(
            settings,
            'glass-border-radius',
            'Radio de esquinas (px)',
            'Redondeo aplicado a superficies y paneles.',
            0,
            32,
            2
        ));

        page.add(group);
        return page;
    }
}
