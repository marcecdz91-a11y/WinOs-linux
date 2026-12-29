import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class WinOsLinuxPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const signalCleanup = [];

        window.set_title('Preferencias de WinOs-linux');
        window.set_default_size(860, 600);
        window.set_search_enabled(true);

        window.add(this._buildGeneralPage(settings));
        window.add(this._buildDockPage(settings, signalCleanup));
        window.add(this._buildTopBarPage(settings));
        window.add(this._buildDynamicIslandPage(settings));
        window.add(this._buildWidgetsPage(settings));
        window.add(this._buildAppearancePage(settings, signalCleanup));

        const initialPage = GLib.getenv('WINOS_PREFS_PAGE');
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
            title: 'WinOs-linux · Fase 1',
            description: 'Barra superior Liquid Glass, Dock flotante con lupa cos² y coexistencia reversible con Ubuntu Dock.',
        });

        statusGroup.add(this._bindSwitch(
            settings,
            'show-indicator',
            'Indicador y menú rápido en la barra superior',
            'Muestra la cápsula WinOs en la barra superior con conmutadores rápidos y acceso directo a estas preferencias.'
        ));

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
            subtitle: `${this.metadata['version-name'] ?? '0.2.0'} · ${this.metadata.uuid}`,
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

    _buildTopBarPage(settings) {
        const page = new Adw.PreferencesPage({
            name: 'topbar',
            title: 'Barra superior',
            icon_name: 'preferences-desktop-display-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Barra superior Liquid Glass',
            description: 'Adapta la barra superior de GNOME Shell de forma reversible conservando reloj, red, audio y batería.',
        });

        group.add(this._bindSwitch(
            settings,
            'topbar-enabled',
            'Estilizar la barra superior',
            'Aplica el degradado Liquid Glass, línea inferior de 1 px y cápsulas de interacción.'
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
            'Opacidad superior del degradado (39 % por defecto, degradando a 31 % en el borde inferior).',
            15,
            95,
            3,
            0
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-show-app-title',
            'Mostrar nombre de la aplicación activa',
            'Muestra la app enfocada o «Escritorio» junto al botón de actividades con menú rápido.'
        ));

        group.add(this._bindSwitch(
            settings,
            'topbar-floating',
            'Modo flotante con márgenes',
            'Añade márgenes laterales y esquinas redondeadas a la barra superior.'
        ));

        page.add(group);
        return page;
    }

    _buildDynamicIslandPage(settings) {
        const page = new Adw.PreferencesPage({
            name: 'island',
            title: 'Dynamic Island',
            icon_name: 'starred-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Dynamic Island (Fase 2)',
            description: 'Configuración reservada para el módulo compacto superior en la Fase 2.',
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
            name: 'widgets',
            title: 'Widgets',
            icon_name: 'application-x-addon-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Widgets compactos (Fase 3)',
            description: 'Módulos translúcidos de escritorio (reloj Apple de 60 marcas, calendario y clima) previstos para Fase 3.',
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
            'Reloj compacto estilo Apple de 60 marcas y calendario en español.'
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
