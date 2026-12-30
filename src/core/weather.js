// Servicio de clima asíncrono y sin telemetría para WinOs-linux (Fase 4).
// - Usa Soup 3.0 (gi://Soup?version=3.0) y Open-Meteo (sin API key), solo cuando
//   existe al menos un consumidor activo (widget «Tiempo» o ícono de Clima en barra).
// - Sin dependencias de St/Clutter/Shell para compartir búsqueda y utilidades con prefs.js.
// - Caché local en memoria y GSettings (weather-cache-json) con manejo limpio sin conexión.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

const TZ_DEFAULT_CITY = Object.freeze({
    'Europe/Madrid': {city: 'Madrid', lat: 40.42, lon: -3.70},
    'Atlantic/Canary': {city: 'Las Palmas', lat: 28.12, lon: -15.43},
    'America/Argentina/Buenos_Aires': {city: 'Buenos Aires', lat: -34.60, lon: -58.38},
    'America/Buenos_Aires': {city: 'Buenos Aires', lat: -34.60, lon: -58.38},
    'America/Argentina/Cordoba': {city: 'Córdoba', lat: -31.42, lon: -64.18},
    'America/Montevideo': {city: 'Montevideo', lat: -34.90, lon: -56.16},
    'America/Santiago': {city: 'Santiago', lat: -33.45, lon: -70.67},
    'America/Mexico_City': {city: 'Ciudad de México', lat: 19.43, lon: -99.13},
    'America/Bogota': {city: 'Bogotá', lat: 4.71, lon: -74.07},
    'America/Lima': {city: 'Lima', lat: -12.05, lon: -77.04},
    'America/Caracas': {city: 'Caracas', lat: 10.48, lon: -66.90},
    'America/Sao_Paulo': {city: 'São Paulo', lat: -23.55, lon: -46.63},
    'America/New_York': {city: 'Nueva York', lat: 40.71, lon: -74.01},
    'America/Los_Angeles': {city: 'Los Ángeles', lat: 34.05, lon: -118.24},
    'Europe/London': {city: 'Londres', lat: 51.51, lon: -0.13},
    'Europe/Paris': {city: 'París', lat: 48.86, lon: 2.35},
    'Europe/Berlin': {city: 'Berlín', lat: 52.52, lon: 13.41},
    'Europe/Rome': {city: 'Roma', lat: 41.90, lon: 12.50},
    'Asia/Tokyo': {city: 'Tokio', lat: 35.68, lon: 139.69},
});

export function defaultCityForLocalTimezone() {
    try {
        const tz = GLib.TimeZone.new_local();
        const id = tz?.get_identifier?.() ?? '';
        if (id && Object.prototype.hasOwnProperty.call(TZ_DEFAULT_CITY, id))
            return TZ_DEFAULT_CITY[id];
    } catch (_e) {
        // Usar respaldo Madrid.
    }
    return {city: 'Madrid', lat: 40.42, lon: -3.70};
}

/**
 * Descripción en español fiel al código WMO de Open-Meteo (IslandWeather.cs).
 */
export function weatherConditionEs(code) {
    const c = Number(code) || 0;
    if (c === 0)
        return 'Despejado';
    if (c <= 2)
        return 'Parcialmente nublado';
    if (c === 3)
        return 'Nublado';
    if (c <= 48)
        return 'Niebla';
    if (c <= 57)
        return 'Llovizna';
    if (c <= 67)
        return 'Lluvia';
    if (c <= 77)
        return 'Nieve';
    if (c <= 82)
        return 'Chubascos';
    if (c <= 86)
        return 'Chubascos de nieve';
    return 'Tormenta';
}

export function formatTemp(celsius, unit = 'c') {
    const v = Number(celsius);
    if (!Number.isFinite(v))
        return '--°';
    const val = unit === 'f' ? Math.round((v * 9) / 5 + 32) : Math.round(v);
    return `${val}°`;
}

export function formatWind(kmh, unit = 'c') {
    const v = Number(kmh);
    if (!Number.isFinite(v))
        return '--';
    if (unit === 'f')
        return `${Math.round(v * 0.621371)} mph`;
    return `${Math.round(v)} km/h`;
}

function fetchJsonAsync(session, url, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        if (!msg) {
            reject(new Error(`URL inválida: ${url}`));
            return;
        }
        msg.get_request_headers().append('Accept', 'application/json');
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (_sess, res) => {
            try {
                const bytes = session.send_and_read_finish(res);
                const status = msg.get_status();
                if (status < 200 || status >= 300) {
                    reject(new Error(`HTTP ${status}`));
                    return;
                }
                const data = bytes ? bytes.get_data() : null;
                if (!data || data.length === 0) {
                    reject(new Error('Respuesta vacía'));
                    return;
                }
                const text = new TextDecoder('utf-8').decode(data);
                resolve(JSON.parse(text));
            } catch (e) {
                reject(e);
            }
        });
    });
}

/**
 * Busca ciudades en español vía Open-Meteo Geocoding (sin API key).
 * Retorna [{ name, subtitle, lat, lon }].
 */
export async function searchCitiesOpenMeteo(query, cancellable = null) {
    const trimmed = String(query ?? '').trim();
    if (trimmed.length < 2)
        return [];

    const session = new Soup.Session({timeout: 8});
    session.set_user_agent('WinOs-linux/1.0.0');
    try {
        const url = `https://geocoding-api.open-meteo.com/v1/search?count=6&language=es&format=json&name=${encodeURIComponent(trimmed)}`;
        const json = await fetchJsonAsync(session, url, cancellable);
        const results = Array.isArray(json?.results) ? json.results : [];
        return results
            .filter(r => r && typeof r.name === 'string' && Number.isFinite(r.latitude) && Number.isFinite(r.longitude))
            .map(r => {
                const parts = [];
                if (r.admin1)
                    parts.push(r.admin1);
                if (r.country)
                    parts.push(r.country);
                return {
                    name: r.name,
                    subtitle: parts.join(', '),
                    lat: Math.round(r.latitude * 1000) / 1000,
                    lon: Math.round(r.longitude * 1000) / 1000,
                };
            });
    } finally {
        session.abort();
    }
}

export class WeatherService {
    constructor(settings, logDebug) {
        this._settings = settings;
        this._logDebug = logDebug ?? (() => {});

        this._session = null;
        this._cancellable = null;
        this._timerId = 0;
        this._subscribers = new Set();
        this._consumers = new Set();

        this._data = null;
        this._status = 'idle'; // 'idle' | 'loading' | 'ok' | 'offline' | 'error'
        this._inFlight = false;
        this._destroyed = false;

        this._loadCache();
    }

    getSnapshot() {
        const unit = this._settings?.get_string('weather-unit') === 'f' ? 'f' : 'c';
        return {
            data: this._data,
            status: this._status,
            unit,
            place: this._resolvePlace(),
        };
    }

    subscribe(callback) {
        this._subscribers.add(callback);
        return () => {
            this._subscribers.delete(callback);
        };
    }

    /**
     * Registra o retira un consumidor activo ('widget' | 'topbar' | 'screensaver').
     * Solo se realizan peticiones de red cuando hay al menos 1 consumidor activo.
     */
    setConsumerActive(consumerId, active) {
        if (this._destroyed)
            return;
        const had = this._consumers.size > 0;
        if (active)
            this._consumers.add(consumerId);
        else
            this._consumers.delete(consumerId);
        const hasNow = this._consumers.size > 0;

        if (hasNow && !had) {
            this._syncTimer();
            this.ensureFresh(false);
        } else if (!hasNow && had) {
            this._stopTimer();
        }
    }

    onSettingsChanged(key) {
        if (this._destroyed)
            return;
        if (key === 'weather-unit') {
            this._emit();
            return;
        }
        if (key === 'weather-refresh-minutes') {
            this._syncTimer();
            return;
        }
        if (key === 'weather-refresh-trigger') {
            this.ensureFresh(true);
            return;
        }
        if (key === 'weather-city' || key === 'weather-lat' || key === 'weather-lon') {
            // Si cambió la ubicación, recargar inmediatamente si hay consumidores activos.
            const place = this._resolvePlace();
            if (this._data && this._data.key !== place.key)
                this._data = null;
            this._emit();
            if (this._consumers.size > 0)
                this.ensureFresh(true);
        }
    }

    _resolvePlace() {
        const fallback = defaultCityForLocalTimezone();
        if (!this._settings)
            return {...fallback, key: `${fallback.city}|${fallback.lat}|${fallback.lon}`};

        const city = (this._settings.get_string('weather-city') || '').trim();
        const lat = this._settings.get_double('weather-lat');
        const lon = this._settings.get_double('weather-lon');

        const validCoords = Number.isFinite(lat) && Number.isFinite(lon) &&
            Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
            !(lat === 0 && lon === 0 && city.length === 0);

        const finalCity = city.length > 0 ? city : fallback.city;
        const finalLat = validCoords ? Math.round(lat * 1000) / 1000 : fallback.lat;
        const finalLon = validCoords ? Math.round(lon * 1000) / 1000 : fallback.lon;

        return {
            city: finalCity,
            lat: finalLat,
            lon: finalLon,
            key: `${finalCity}|${finalLat}|${finalLon}`,
        };
    }

    _loadCache() {
        if (!this._settings)
            return;
        try {
            const raw = this._settings.get_string('weather-cache-json');
            if (!raw || raw.trim().length === 0)
                return;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || !parsed.fetchedMs)
                return;
            const ageMs = Date.now() - Number(parsed.fetchedMs);
            if (ageMs >= 0 && ageMs < 12 * 3600 * 1000) {
                const place = this._resolvePlace();
                if (parsed.key === place.key) {
                    this._data = parsed;
                    this._status = 'ok';
                }
            }
        } catch (_e) {
            // Ignorar caché corrupta.
        }
    }

    _saveCache(data) {
        if (!this._settings || this._destroyed)
            return;
        try {
            this._settings.set_string('weather-cache-json', JSON.stringify(data));
        } catch (_e) {
            // Ignorar si no se puede persistir.
        }
    }

    _refreshMinutes() {
        const mins = this._settings?.get_int('weather-refresh-minutes') ?? 20;
        return Math.max(15, Math.min(60, mins));
    }

    _syncTimer() {
        this._stopTimer();
        if (this._destroyed || this._consumers.size === 0)
            return;
        const secs = this._refreshMinutes() * 60;
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, secs, () => {
            if (this._destroyed || this._consumers.size === 0) {
                this._timerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this.ensureFresh(false);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    async ensureFresh(force = false) {
        if (this._destroyed || this._inFlight)
            return;
        if (!force && this._consumers.size === 0)
            return;

        const place = this._resolvePlace();
        const maxAgeMs = this._refreshMinutes() * 60 * 1000;
        if (!force && this._data && this._data.key === place.key && (Date.now() - this._data.fetchedMs) < maxAgeMs) {
            this._status = 'ok';
            this._emit();
            return;
        }

        // Comprobar conectividad básica antes de abrir petición
        try {
            const netMon = Gio.NetworkMonitor.get_default();
            if (netMon && !netMon.get_network_available()) {
                this._status = 'offline';
                this._emit();
                return;
            }
        } catch (_e) {
            // Continuar e intentar petición.
        }

        this._inFlight = true;
        if (!this._data)
            this._status = 'loading';
        this._emit();

        if (!this._session) {
            this._session = new Soup.Session({timeout: 10});
            this._session.set_user_agent('WinOs-linux/1.0.0');
        }
        if (this._cancellable)
            this._cancellable.cancel();
        this._cancellable = new Gio.Cancellable();

        try {
            let targetLat = place.lat;
            let targetLon = place.lon;
            let targetCity = place.city;

            // Si el usuario escribió un nombre de ciudad pero dejó coordenadas 0,0 -> geocodificar una vez.
            if (targetLat === 0 && targetLon === 0 && targetCity.length > 0) {
                const hits = await searchCitiesOpenMeteo(targetCity, this._cancellable);
                if (this._destroyed)
                    return;
                if (hits.length > 0) {
                    targetCity = hits[0].name;
                    targetLat = hits[0].lat;
                    targetLon = hits[0].lon;
                }
            }

            const url = `https://api.open-meteo.com/v1/forecast?latitude=${targetLat}&longitude=${targetLon}` +
                '&timezone=auto' +
                '&current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m,wind_direction_10m,precipitation' +
                '&hourly=temperature_2m,weather_code,precipitation_probability,is_day&forecast_hours=24' +
                '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=6';

            const json = await fetchJsonAsync(this._session, url, this._cancellable);
            if (this._destroyed)
                return;

            const cur = json?.current ?? {};
            const hr = json?.hourly ?? {};
            const dy = json?.daily ?? {};

            const parsed = {
                key: place.key,
                place: targetCity,
                lat: targetLat,
                lon: targetLon,
                utcOffsetSec: Number(json?.utc_offset_seconds) || 0,
                fetchedMs: Date.now(),
                temp: Number(cur.temperature_2m),
                feels: Number(cur.apparent_temperature),
                humidity: Number(cur.relative_humidity_2m),
                wind: Number(cur.wind_speed_10m),
                windDir: Number(cur.wind_direction_10m),
                precipMm: Number(cur.precipitation) || 0,
                code: Number(cur.weather_code) || 0,
                isDay: Number(cur.is_day) > 0,
                hourlyTime: Array.isArray(hr.time) ? hr.time.slice(0, 24) : [],
                hourlyTemp: Array.isArray(hr.temperature_2m) ? hr.temperature_2m.slice(0, 24) : [],
                hourlyCode: Array.isArray(hr.weather_code) ? hr.weather_code.slice(0, 24) : [],
                hourlyRain: Array.isArray(hr.precipitation_probability) ? hr.precipitation_probability.slice(0, 24) : [],
                hourlyDay: Array.isArray(hr.is_day) ? hr.is_day.slice(0, 24) : [],
                dailyTime: Array.isArray(dy.time) ? dy.time.slice(0, 6) : [],
                dailyCode: Array.isArray(dy.weather_code) ? dy.weather_code.slice(0, 6) : [],
                dailyMax: Array.isArray(dy.temperature_2m_max) ? dy.temperature_2m_max.slice(0, 6) : [],
                dailyMin: Array.isArray(dy.temperature_2m_min) ? dy.temperature_2m_min.slice(0, 6) : [],
                dailyRain: Array.isArray(dy.precipitation_probability_max) ? dy.precipitation_probability_max.slice(0, 6) : [],
            };

            this._data = parsed;
            this._status = 'ok';
            this._saveCache(parsed);
            this._logDebug(`Tiempo actualizado para ${parsed.place}: ${Math.round(parsed.temp)}°C (WMO ${parsed.code}).`);
        } catch (e) {
            if (!this._destroyed && !e?.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                this._status = this._data ? 'offline' : 'error';
                this._logDebug(`Open-Meteo sin conexión o error: ${e?.message ?? e}`);
            }
        } finally {
            this._inFlight = false;
            if (!this._destroyed)
                this._emit();
        }
    }

    _emit() {
        const snap = this.getSnapshot();
        for (const cb of [...this._subscribers]) {
            try {
                cb(snap);
            } catch (_e) {
                // No romper otros suscriptores.
            }
        }
    }

    destroy() {
        this._destroyed = true;
        this._stopTimer();
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._session) {
            try {
                this._session.abort();
            } catch (_e) {
                // Ignorar.
            }
            this._session = null;
        }
        this._subscribers.clear();
        this._consumers.clear();
        this._data = null;
        this._settings = null;
        this._logDebug = null;
    }
}
