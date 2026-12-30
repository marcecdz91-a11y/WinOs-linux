// Motor Liquid Glass: desenfoque en vivo (Shell.BlurEffect con respaldo seguro),
// capas translúcidas Clear/Default y borde especular direccional GlassRim en Cairo.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {GLASS_RIM, GLASS_SURFACES, MENU, clamp, fontFamilyCss, rgba} from './tokens.js';

const BLUR_EFFECT_NAME = 'winos-live-blur';
const CORNER_CLIP_EFFECT_NAME = 'winos-rounded-corner-clip';

function interpolateCurve(xs, ys, value) {
    if (value <= xs[0])
        return ys[0];
    for (let i = 1; i < xs.length; i++) {
        if (value <= xs[i]) {
            const t = (value - xs[i - 1]) / (xs[i] - xs[i - 1]);
            return ys[i - 1] + (ys[i] - ys[i - 1]) * t;
        }
    }
    return ys[ys.length - 1];
}

function roundedRectPath(cr, x, y, w, h, r) {
    const rad = clamp(r, 0, Math.min(w, h) * 0.5);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI * 0.5, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI * 0.5);
    cr.arc(x + rad, y + h - rad, rad, Math.PI * 0.5, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

/**
 * Superficie Cairo no reactiva que dibuja el borde especular direccional GlassRim
 * siguiendo el perfil angular de docs/design-reference.md (intenso arriba y abajo,
 * desvanecido hacia los laterales).
 */
export const GlassRimOverlay = GObject.registerClass(
class GlassRimOverlay extends St.DrawingArea {
    _init(options = {}) {
        super._init({
            reactive: false,
            can_focus: false,
            x_expand: true,
            y_expand: true,
        });

        this._radius = options.radius ?? 16;
        this._rimOpacity = options.opacity ?? 1.0;
        this._light = options.light ?? false;
        this._enabled = options.enabled ?? true;
        this._repaintId = this.connect('repaint', () => this._onRepaint());
    }

    configure({radius, opacity, light, enabled}) {
        let changed = false;
        if (typeof radius === 'number' && Math.abs(radius - this._radius) > 0.25) {
            this._radius = radius;
            changed = true;
        }
        if (typeof opacity === 'number' && Math.abs(opacity - this._rimOpacity) > 0.01) {
            this._rimOpacity = clamp(opacity, 0, 1);
            changed = true;
        }
        if (typeof light === 'boolean' && light !== this._light) {
            this._light = light;
            changed = true;
        }
        if (typeof enabled === 'boolean' && enabled !== this._enabled) {
            this._enabled = enabled;
            this.visible = enabled;
            changed = true;
        }
        if (changed && this._enabled)
            this.queue_repaint();
    }

    _onRepaint() {
        const cr = this.get_context();
        try {
            if (!this._enabled || this._rimOpacity <= 0.01)
                return;

            const [w, h] = this.get_surface_size();
            if (w < 8 || h < 8)
                return;

            const r = clamp(this._radius, 1, Math.min(w, h) * 0.5);
            const depthTable = this._light ? GLASS_RIM.lightDepth : GLASS_RIM.darkDepth;
            const whiteTable = this._light ? GLASS_RIM.lightWhite : GLASS_RIM.darkWhite;
            const turnTable = this._light ? GLASS_RIM.lightTurn : GLASS_RIM.darkTurn;
            const per = this._light ? GLASS_RIM.lightPer : GLASS_RIM.darkPer;

            // Recorte al contorno redondeado para mantener el brillo interior nítido.
            roundedRectPath(cr, 0.5, 0.5, w - 1, h - 1, Math.max(1, r - 0.5));
            cr.clip();

            // Capas concéntricas de profundidad (0.5, 1.5, 2.5, 4.0 px lógicos) con caída angular.
            const depths = [0.5, 1.4, 2.4, 3.8];
            const cornerSegments = 8;

            for (const logicalDepth of depths) {
                const sampleStrength = interpolateCurve(depthTable, whiteTable, logicalDepth * per);
                const baseAlpha = sampleStrength * this._rimOpacity;
                if (baseAlpha <= 0.008)
                    continue;

                const inset = logicalDepth;
                const iw = w - inset * 2;
                const ih = h - inset * 2;
                if (iw < 4 || ih < 4)
                    break;

                const ir = clamp(r - inset, 0.5, Math.min(iw, ih) * 0.5);
                const x0 = inset;
                const y0 = inset;
                const x1 = w - inset;
                const y1 = h - inset;

                // Tramos rectos superior e inferior (ángulo = 0° => intensidad máxima 1.0).
                const topAlpha = baseAlpha * interpolateCurve(GLASS_RIM.angle, turnTable, 0);
                const bottomAlpha = topAlpha * 0.72;
                cr.setLineWidth(logicalDepth < 1 ? 1.15 : 1.0);

                if (x1 - ir > x0 + ir) {
                    cr.setSourceRGBA(1, 1, 1, clamp(topAlpha, 0, 1));
                    cr.moveTo(x0 + ir, y0);
                    cr.lineTo(x1 - ir, y0);
                    cr.stroke();

                    cr.setSourceRGBA(1, 1, 1, clamp(bottomAlpha, 0, 1));
                    cr.moveTo(x0 + ir, y1);
                    cr.lineTo(x1 - ir, y1);
                    cr.stroke();
                }

                // Arcos de las 4 esquinas divididos por ángulo (0° vertical -> 90° lateral).
                const corners = [
                    {cx: x1 - ir, cy: y0 + ir, start: -Math.PI * 0.5, end: 0, bottom: false},
                    {cx: x1 - ir, cy: y1 - ir, start: 0, end: Math.PI * 0.5, bottom: true},
                    {cx: x0 + ir, cy: y1 - ir, start: Math.PI * 0.5, end: Math.PI, bottom: true},
                    {cx: x0 + ir, cy: y0 + ir, start: Math.PI, end: Math.PI * 1.5, bottom: false},
                ];

                for (const c of corners) {
                    const step = (c.end - c.start) / cornerSegments;
                    for (let s = 0; s < cornerSegments; s++) {
                        const a0 = c.start + step * s;
                        const a1 = a0 + step;
                        const mid = (a0 + a1) * 0.5;
                        // Distancia angular en grados respecto a la vertical pura (arriba/abajo).
                        const degFromVertical = Math.atan2(
                            Math.abs(Math.cos(mid)),
                            Math.abs(Math.sin(mid))
                        ) * (180 / Math.PI);
                        const turn = interpolateCurve(GLASS_RIM.angle, turnTable, degFromVertical);
                        const segAlpha = baseAlpha * turn * (c.bottom ? 0.72 : 1.0);
                        if (segAlpha <= 0.008)
                            continue;

                        cr.setSourceRGBA(1, 1, 1, clamp(segAlpha, 0, 1));
                        cr.newSubPath();
                        cr.arc(c.cx, c.cy, ir, a0, a1);
                        cr.stroke();
                    }
                }
            }

            // Borde sutil exterior para legibilidad en fondos muy claros u oscuros.
            cr.resetClip();
            roundedRectPath(cr, 0.5, 0.5, w - 1, h - 1, Math.max(1, r - 0.5));
            cr.setLineWidth(1.0);
            if (this._light)
                cr.setSourceRGBA(0, 0, 0, 0.14 * this._rimOpacity);
            else
                cr.setSourceRGBA(1, 1, 1, 0.12 * this._rimOpacity);
            cr.stroke();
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
 * Aplica o actualiza Shell.BlurEffect en modo BACKGROUND con protección try/catch.
 * Retorna true si el blur en vivo quedó activo en el actor.
 */
export function setLiveBlur(actor, enabled, radius = 18, brightness = 0.88) {
    if (!actor)
        return false;

    const existing = actor.get_effect(BLUR_EFFECT_NAME);
    const safeRadius = clamp(Math.round(radius), 0, 40);

    if (!enabled || safeRadius <= 0) {
        if (existing)
            actor.remove_effect(existing);
        return false;
    }

    try {
        if (existing) {
            existing.radius = safeRadius;
            existing.brightness = clamp(brightness, 0.5, 1.0);
            return true;
        }

        if (!Shell.BlurEffect || Shell.BlurMode === undefined)
            return false;

        const effect = new Shell.BlurEffect({
            mode: Shell.BlurMode.BACKGROUND,
            radius: safeRadius,
            brightness: clamp(brightness, 0.5, 1.0),
        });
        actor.add_effect_with_name(BLUR_EFFECT_NAME, effect);
        return true;
    } catch (_e) {
        if (existing)
            actor.remove_effect(existing);
        return false;
    }
}

export function clearLiveBlur(actor) {
    if (!actor)
        return;
    try {
        const existing = actor.get_effect(BLUR_EFFECT_NAME);
        if (existing)
            actor.remove_effect(existing);
    } catch (_e) {
        // Ignorar si el actor ya está en proceso de destrucción.
    }
}

/**
 * Efecto GLSL de recorte con esquinas redondeadas (SDF suavizado con antialiasing)
 * siguiendo exactamente la convención de Shell.GLSLEffect en GNOME Shell 50
 * (is_replace = true, uniform sampler2D tex, cogl_tex_coord_in[0].xy, uniformes
 * escalares float y sincronización en vfunc_paint_target).
 */
export const RoundedCornerClipEffect = GObject.registerClass(
class RoundedCornerClipEffect extends Shell.GLSLEffect {
    _init(width = 0, height = 0, radius = 16) {
        super._init();
        this._width = width;
        this._height = height;
        this._radius = radius;
        this._widthLoc = this.get_uniform_location('u_width');
        this._heightLoc = this.get_uniform_location('u_height');
        this._radiusLoc = this.get_uniform_location('u_radius');
        this._applyUniforms(width, height, radius);
    }

    vfunc_build_pipeline() {
        const decl = `
            uniform sampler2D tex;
            uniform float u_width;
            uniform float u_height;
            uniform float u_radius;

            float winos_rounded_rect_sdf(vec2 p, vec2 half_size, float r) {
                vec2 q = abs(p) - half_size + vec2(r);
                return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
            }
        `;
        const code = `
            vec4 c = cogl_color_in * texture2D(tex, cogl_tex_coord_in[0].xy);
            if (u_width > 1.0 && u_height > 1.0 && u_radius > 0.0) {
                float r = min(u_radius, min(u_width, u_height) * 0.5);
                vec2 pos = cogl_tex_coord_in[0].xy * vec2(u_width, u_height);
                vec2 half_size = vec2(u_width, u_height) * 0.5;
                float dist = winos_rounded_rect_sdf(pos - half_size, half_size, r);
                float mask = 1.0 - smoothstep(-0.75, 0.75, dist);
                c *= mask;
            }
            cogl_color_out = c;
        `;
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, decl, code, true);
    }

    vfunc_paint_target(node, paintContext) {
        const actor = this.get_actor();
        const w = this._width > 1 ? this._width : (actor ? actor.width : 0);
        const h = this._height > 1 ? this._height : (actor ? actor.height : 0);
        this._applyUniforms(w, h, this._radius);
        super.vfunc_paint_target(node, paintContext);
    }

    setGeometry(width, height, radius) {
        const w = Math.max(0, width);
        const h = Math.max(0, height);
        const r = Math.max(0, radius);
        if (
            Math.abs(w - this._width) < 0.5 &&
            Math.abs(h - this._height) < 0.5 &&
            Math.abs(r - this._radius) < 0.25
        )
            return;
        this._width = w;
        this._height = h;
        this._radius = r;
        this._applyUniforms(w, h, r);
        this.queue_repaint();
    }

    _applyUniforms(w, h, r) {
        if (this._widthLoc >= 0)
            this.set_uniform_float(this._widthLoc, 1, [w]);
        if (this._heightLoc >= 0)
            this.set_uniform_float(this._heightLoc, 1, [h]);
        if (this._radiusLoc >= 0)
            this.set_uniform_float(this._radiusLoc, 1, [r]);
    }
});

/**
 * Fondo de desenfoque en vivo recortado exactamente a esquinas redondeadas:
 * clona el plano de fondo/ventanas (global.window_group), aplica Shell.BlurEffect
 * en modo ACTOR con margen de muestreo para evitar bordes oscuros y recorta el
 * resultado final con RoundedCornerClipEffect (SDF GLSL).
 */
export class RoundedBlurBackdrop {
    constructor() {
        this.actor = new St.Widget({
            reactive: false,
            can_focus: false,
            clip_to_allocation: true,
            visible: false,
        });

        this._inner = new St.Widget({
            reactive: false,
            can_focus: false,
            clip_to_allocation: true,
        });
        this.actor.add_child(this._inner);

        this._clone = null;
        this._cloneSource = null;
        this._cornerEffect = null;
        this._active = false;
        this._blurRadius = 18;
        this._brightness = 1.0;
        this._cornerRadius = 16;
        this._bounds = null;
        this.lastError = null;
    }

    configure({enabled = true, blurRadius = 18, brightness = 1.0, cornerRadius = 16, sourceActor = null}) {
        const safeBlur = clamp(Math.round(blurRadius), 0, 40);
        const safeBright = clamp(brightness, 0.5, 1.0);
        const safeCorner = Math.max(0, cornerRadius);

        this._blurRadius = safeBlur;
        this._brightness = safeBright;
        this._cornerRadius = safeCorner;

        if (!enabled || safeBlur <= 0) {
            this._deactivate();
            return false;
        }

        try {
            if (!Shell.BlurEffect || Shell.BlurMode === undefined || !Shell.GLSLEffect) {
                this._deactivate();
                return false;
            }

            const source = sourceActor ?? global.window_group ?? Main.layoutManager?._backgroundGroup ?? null;
            if (!source) {
                this._deactivate();
                return false;
            }

            if (this._clone && this._cloneSource !== source) {
                this._clone.destroy();
                this._clone = null;
                this._cloneSource = null;
            }

            if (!this._clone) {
                this._clone = new Clutter.Clone({
                    source,
                    reactive: false,
                });
                this._cloneSource = source;
                this._inner.add_child(this._clone);
            }

            const existingBlur = this._inner.get_effect(BLUR_EFFECT_NAME);
            if (existingBlur) {
                existingBlur.radius = safeBlur;
                existingBlur.brightness = safeBright;
            } else {
                const blur = new Shell.BlurEffect({
                    mode: Shell.BlurMode.ACTOR,
                    radius: safeBlur,
                    brightness: safeBright,
                });
                this._inner.add_effect_with_name(BLUR_EFFECT_NAME, blur);
            }

            if (!this._cornerEffect) {
                this._cornerEffect = new RoundedCornerClipEffect(
                    this._bounds?.width ?? 0,
                    this._bounds?.height ?? 0,
                    safeCorner
                );
                this.actor.add_effect_with_name(CORNER_CLIP_EFFECT_NAME, this._cornerEffect);
            } else {
                this._cornerEffect.setGeometry(
                    this._bounds?.width ?? 0,
                    this._bounds?.height ?? 0,
                    safeCorner
                );
            }

            this.lastError = null;
            this._active = true;
            this.actor.visible = true;
            if (this._bounds) {
                const b = this._bounds;
                this.syncBounds(b.localX, b.localY, b.width, b.height, b.screenX, b.screenY, safeCorner);
            }
            return true;
        } catch (e) {
            this.lastError = e?.message ?? String(e);
            this._deactivate();
            return false;
        }
    }

    syncBounds(localX, localY, width, height, screenX, screenY, cornerRadius = null) {
        const radius = cornerRadius ?? this._cornerRadius;
        this._cornerRadius = radius;
        const w = Math.max(1, Math.round(width));
        const h = Math.max(1, Math.round(height));
        this._bounds = {localX, localY, width: w, height: h, screenX, screenY};

        if (!this._active || !this.actor || !this._inner)
            return;

        const pad = clamp(Math.ceil(this._blurRadius), 4, 28);

        this.actor.set_position(Math.round(localX), Math.round(localY));
        this.actor.set_size(w, h);

        this._inner.set_position(-pad, -pad);
        this._inner.set_size(w + 2 * pad, h + 2 * pad);

        if (this._clone) {
            const stageW = global.stage?.width ?? 0;
            const stageH = global.stage?.height ?? 0;
            if (stageW > 0 && stageH > 0)
                this._clone.set_size(stageW, stageH);
            this._clone.set_position(Math.round(-(screenX - pad)), Math.round(-(screenY - pad)));
        }

        if (this._cornerEffect)
            this._cornerEffect.setGeometry(w, h, radius);
    }

    _deactivate() {
        this._active = false;
        if (this._inner)
            clearLiveBlur(this._inner);
        if (this.actor && this._cornerEffect) {
            try {
                this.actor.remove_effect(this._cornerEffect);
            } catch (_e) {
                // Ignorar si ya fue eliminado.
            }
            this._cornerEffect = null;
        }
        if (this._clone) {
            this._clone.destroy();
            this._clone = null;
        }
        this._cloneSource = null;
        if (this.actor)
            this.actor.visible = false;
    }

    destroy() {
        this._deactivate();
        if (this._inner) {
            this._inner.destroy();
            this._inner = null;
        }
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
        }
        this._bounds = null;
    }
}

/**
 * Construye el estilo CSS St compatible (sin var() ni backdrop-filter ni halo negro externo)
 * para una superficie Liquid Glass cristalina.
 */
export function buildGlassSurfaceStyle({
    variant = 'dock',
    styleMode = 'clear',
    opacityPct = 65,
    radius = 16,
    liveBlurActive = false,
    rimEnabled = true,
}) {
    const spec = GLASS_SURFACES[variant] ?? GLASS_SURFACES.dock;
    const isClear = styleMode !== 'default';
    const rgb = isClear ? spec.clearBlurRgb : spec.defaultBlurRgb;

    // 65 % es el punto neutro en GSettings (factor 1.0); permite ajustar suavemente al gusto.
    const factor = clamp(opacityPct / 65.0, 0.35, 1.45);
    const baseAlpha = isClear
        ? (liveBlurActive ? spec.clearBlurAlpha : spec.clearFallbackAlpha)
        : (liveBlurActive ? spec.defaultBlurAlpha : spec.defaultFallbackAlpha);

    const topAlpha = clamp(baseAlpha * factor + (isClear ? 0.03 : 0.04), 0.06, 0.94);
    const bottomAlpha = clamp(baseAlpha * factor, 0.05, 0.92);
    const borderAlpha = rimEnabled ? 0.16 : (isClear ? 0.24 : 0.20);

    return [
        'background-gradient-direction: vertical;',
        `background-gradient-start: ${rgba(rgb, topAlpha)};`,
        `background-gradient-end: ${rgba(rgb, bottomAlpha)};`,
        `border-radius: ${Math.max(0, Math.round(radius))}px;`,
        `border: 1px solid rgba(255, 255, 255, ${borderAlpha.toFixed(3)});`,
        'box-shadow: none;',
    ].join(' ');
}

/**
 * Crea y vincula un GlassRimOverlay encima de targetActor dentro de parentActor,
 * sincronizando posición y tamaño automáticamente mediante Clutter.BindConstraint.
 */
export function attachGlassRim(parentActor, targetActor, options = {}) {
    const rim = new GlassRimOverlay(options);
    rim.add_constraint(new Clutter.BindConstraint({
        source: targetActor,
        coordinate: Clutter.BindCoordinate.POSITION,
    }));
    rim.add_constraint(new Clutter.BindConstraint({
        source: targetActor,
        coordinate: Clutter.BindCoordinate.SIZE,
    }));
    parentActor.add_child(rim);
    return rim;
}

/**
 * Estiliza un PopupMenu de GNOME Shell con estética Liquid Glass (Radius = 10px,
 * ItemHeight = 24px, borde especular suave Soft = 0.35 y blur en vivo opcional).
 */
export function stylePopupMenu(menu, settings) {
    if (!menu || !menu.box)
        return;

    const styleMode = settings ? settings.get_string('glass-style-mode') : 'clear';
    const opacityPct = settings ? settings.get_int('glass-opacity') : 65;
    const liveBlurWanted = settings ? settings.get_boolean('glass-live-blur') : true;
    const blurRadius = settings ? settings.get_int('glass-blur-strength') : 18;
    const rimEnabled = settings ? settings.get_boolean('glass-rim-enabled') : true;

    const isClear = styleMode !== 'default';
    const blurActive = setLiveBlur(menu.box, liveBlurWanted, Math.min(blurRadius, 20), isClear ? 0.98 : 0.90);
    const baseStyle = buildGlassSurfaceStyle({
        variant: 'menu',
        styleMode,
        opacityPct,
        radius: MENU.radius,
        liveBlurActive: blurActive,
        rimEnabled,
    });

    menu.box.add_style_class_name('winos-glass-menu');
    menu.box.set_style(`${baseStyle} ${fontFamilyCss()}`);
}

