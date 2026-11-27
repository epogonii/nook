// SPDX-License-Identifier: GPL-2.0-or-later

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

import * as Glyphs from '../lib/glyphs.js';
import * as Scenes from '../lib/scenes.js';
import {COOL, WARM} from './climate.js';
import {VERTICAL} from './text.js';

// ms after the last arrow key before the value it set is written.
const KEY_SETTLE = 700;

// Wheel scrolls the card instead of moving the slider and sending the new value.
export const CardSlider = GObject.registerClass(
class CardSlider extends Slider.Slider {
    _init(value) {
        super._init(value);
        // GNOME 51 sliders take the wheel in actions, which stop the event.
        for (const action of this.get_actions()) {
            if (Clutter.ScrollController && action instanceof Clutter.ScrollController)
                this.remove_action(action);
        }
    }

    vfunc_scroll_event() {
        return Clutter.EVENT_PROPAGATE;
    }

    // A drag is written on drag-end. Arrow keys emit no drag signals: their value goes out
    // once they stop. Values shown from the device are not input.
    _follow(preview, write) {
        this._dragging = false;
        this._showing = false;
        this._settle = 0;
        const settle = () => {
            if (this._settle)
                GLib.source_remove(this._settle);
            this._settle = 0;
        };
        this.connect('notify::value', () => {
            if (this._showing)
                return;
            preview();
            if (this._dragging)
                return;
            settle();
            this._settle = GLib.timeout_add(GLib.PRIORITY_DEFAULT, KEY_SETTLE, () => {
                this._settle = 0;
                write();
                return GLib.SOURCE_REMOVE;
            });
        });
        this.connect('drag-begin', () => {
            settle();
            this._dragging = true;
        });
        this.connect('drag-end', () => {
            this._dragging = false;
            write();
        });
        this.connect('destroy', () => {
            if (this._settle) {
                settle();
                write();
            }
        });
    }

    // Never over a drag or a value still to be written.
    _show(value) {
        if (this._dragging || this._settle)
            return;
        this._showing = true;
        // GNOME steps arrow keys from the value they last set, not from one set here.
        this._unsnappedValue = null;
        this.value = value;
        this._showing = false;
    }

    // [[r, g, b]] fills the done part in that colour; more colours paint the whole bar
    // as a gradient, with the colour under the handle in its middle.
    setPaint(colors) {
        this._paint = colors;
        const [r, g, b] = colors[0].map(v => Math.round(v * 255));
        this.style = colors.length === 1 ? `-barlevel-active-background-color: rgb(${r}, ${g}, ${b});` : null;
        this.queue_repaint();
    }

    vfunc_repaint() {
        if (!(this._paint?.length > 1)) {
            super.vfunc_repaint();
            return;
        }
        const cr = this.get_context();
        try {
            const node = this.get_theme_node();
            const [width, height] = this.get_surface_size();
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
            const bar = node.get_length('-barlevel-height') || 6;
            const radius = Math.round(2 * node.get_length('-slider-handle-radius')) / 2 || 10;
            const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;
            const share = this.value / (this.maximum_value || 1);
            const x = radius + (width - 2 * radius) * (rtl ? 1 - share : share);
            const y = height / 2;
            const colors = rtl ? [...this._paint].reverse() : this._paint;
            const gradient = new Cairo.LinearGradient(radius, 0, width - radius, 0);
            colors.forEach((color, i) => gradient.addColorStopRGB(i / (colors.length - 1), ...color));
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setLineWidth(bar);
            cr.setSource(gradient);
            cr.moveTo(radius, y);
            cr.lineTo(width - radius, y);
            cr.stroke();

            const step = share * (this._paint.length - 1);
            const at = Math.min(Math.floor(step), this._paint.length - 2);
            const under = Scenes.mix(this._paint[at], this._paint[at + 1], step - at);
            cr.setSourceRGBA(0, 0, 0, 0.25);
            cr.arc(x, y + scale, radius, 0, 2 * Math.PI);
            cr.fill();
            cr.setSourceRGB(1, 1, 1);
            cr.arc(x, y, radius, 0, 2 * Math.PI);
            cr.fill();
            cr.setSourceRGB(...under);
            cr.arc(x, y, radius * 0.55, 0, 2 * Math.PI);
            cr.fill();
        } finally {
            cr.$dispose();
        }
    }
});

export const TemperatureSlider = GObject.registerClass(
class TemperatureSlider extends CardSlider {
    _init([min, max, step], preview, set) {
        super._init(0);
        this._min = min;
        this._max = max;
        this._step = step;
        this.x_expand = true;
        this._follow(() => preview(this.temperature), () => set(this.temperature));
    }

    get temperature() {
        const raw = this._min + this.value * (this._max - this._min);
        const snapped = Math.round(Math.round(raw / this._step) * this._step * 10) / 10;
        return Math.min(this._max, Math.max(this._min, snapped));
    }

    showTemperature(temperature) {
        this._show((temperature - this._min) / (this._max - this._min));
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const node = this.get_theme_node();
        const [width, height] = this.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        const bar = node.get_length('-barlevel-height') || 6;
        const radius = node.get_length('-slider-handle-radius') || 10;
        const handleX = radius + (width - 2 * radius) * this.value / (this.maximum_value || 1);
        const y = height * 0.42;
        const gradient = new Cairo.LinearGradient(radius, 0, width - radius, 0);
        gradient.addColorStopRGB(0, ...COOL);
        gradient.addColorStopRGB(1, ...WARM);

        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(bar);
        cr.setSource(gradient);
        cr.moveTo(radius, y);
        cr.lineTo(width - radius, y);
        cr.pushGroup();
        cr.stroke();
        cr.popGroupToSource();
        cr.paintWithAlpha(0.3);
        cr.setSource(gradient);
        cr.moveTo(radius, y);
        cr.lineTo(handleX, y);
        cr.stroke();

        cr.setLineWidth(scale);
        cr.setSourceRGBA(1, 1, 1, 0.35);
        for (let degree = Math.ceil(this._min); degree <= this._max; degree++) {
            const x = radius + (width - 2 * radius) * (degree - this._min) / (this._max - this._min);
            const long = degree % 5 === 0;
            cr.moveTo(x, y + bar / 2 + 3 * scale);
            cr.lineTo(x, y + bar / 2 + (long ? 7 : 5) * scale);
        }
        cr.stroke();

        cr.setSourceRGBA(0, 0, 0, 0.25);
        cr.arc(handleX, y + scale, radius, 0, 2 * Math.PI);
        cr.fill();
        cr.setSourceRGB(1, 1, 1);
        cr.arc(handleX, y, radius, 0, 2 * Math.PI);
        cr.fill();
        const t = this.value / (this.maximum_value || 1);
        cr.setSourceRGB(...COOL.map((cool, i) => cool + (WARM[i] - cool) * t));
        cr.arc(handleX, y, radius * 0.38, 0, 2 * Math.PI);
        cr.fill();
        cr.$dispose();
    }
});

export const VolumeSlider = GObject.registerClass(
class VolumeSlider extends CardSlider {
    // knob: the handle has the bar's colour, so outline it while hovered or dragged.
    _init(preview, set, knob = false) {
        super._init(0);
        this.x_expand = true;
        this._knob = knob;
        // GNOME 46 sliders don't track hover.
        if (knob)
            this.track_hover = true;
        this._follow(() => preview(this.value), () => set(this.value));
        this.connect('drag-end', () => this.queue_repaint());
    }

    showLevel(level) {
        this._show(level);
    }

    vfunc_repaint() {
        super.vfunc_repaint();
        if (!this._knob || !(this.hover || this._dragging))
            return;
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const radius = Math.round(2 * this.get_theme_node().get_length('-slider-handle-radius')) / 2;
        let x = radius + (width - 2 * radius) * this.value / (this.maximum_value || 1);
        if (this.get_text_direction() === Clutter.TextDirection.RTL)
            x = width - x;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        cr.setSourceRGBA(0, 0, 0, 0.12);
        cr.arc(x, height / 2, radius, 0, 2 * Math.PI);
        cr.fill();
        cr.setSourceRGBA(0, 0, 0, 0.2);
        cr.arc(x, height / 2, radius - scale, 0, 2 * Math.PI);
        cr.fill();
        cr.setSourceColor(this.get_theme_node().get_foreground_color());
        cr.arc(x, height / 2, radius - 2 * scale, 0, 2 * Math.PI);
        cr.fill();
        cr.$dispose();
    }
});

export const Scene = GObject.registerClass(
class Scene extends St.DrawingArea {
    _init(name, styleClass, expand = true) {
        super._init({style_class: styleClass, x_expand: expand});
        this._name = name;
        this._state = {};
        this._timeline = null;
        this.connect('destroy', () => this.run(false));
    }

    show(state) {
        this._state = state;
        this.queue_repaint();
    }

    setScene(name, state) {
        this._name = name;
        this.show(state);
    }

    run(on) {
        if (on && !this._timeline) {
            this._timeline = new Clutter.Timeline({actor: this, duration: 1000, repeat_count: -1});
            let last = 0;
            this._timeline.connect('new-frame', () => {
                const now = GLib.get_monotonic_time();
                if (now - last < 1e6 / Scenes.framesPerSecond(this._name) - 4000)
                    return;
                last = now;
                this.queue_repaint();
            });
            this._timeline.start();
        } else if (!on && this._timeline) {
            this._timeline.stop();
            this._timeline = null;
            this.queue_repaint();
        }
    }

    // The device drawn, in this actor's coordinates. Not get_surface_size(): it only
    // works while repainting.
    body() {
        return Scenes.body(this._name, this.width, this.height, this._state);
    }

    // Dispose the context even if drawing throws, or every later frame leaks one.
    vfunc_repaint() {
        const cr = this.get_context();
        try {
            const [width, height] = this.get_surface_size();
            if (width <= 0 || height <= 0)
                return;
            const font = this.get_theme_node().get_font();
            Scenes.draw(cr, this._name, width, height, GLib.get_monotonic_time() / 1e6, {...this._state, font});
        } finally {
            cr.$dispose();
        }
    }
});

// Pressed on the device its scene draws, not anywhere on the stage around it.
export const SceneButton = GObject.registerClass(
class SceneButton extends St.Button {
    vfunc_pick(context) {
        const scene = this.child;
        const body = this.reactive ? scene.body() : null;
        if (!body)
            return;
        const [x, y, width, height] = body;
        const left = scene.x + x;
        const top = scene.y + y;
        this.pick_box(context, new Clutter.ActorBox({x1: left, y1: top, x2: left + width, y2: top + height}));
    }
});

export const Glyph = GObject.registerClass(
class Glyph extends St.DrawingArea {
    _init(name) {
        super._init({
            style_class: 'nook-glyph',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._name = name;
        this._color = null;
        this.connect('style-changed', () => this.queue_repaint());
    }

    setName(name) {
        if (name !== this._name) {
            this._name = name;
            this.queue_repaint();
        }
    }

    // [r, g, b] in 0-1, or null for the theme foreground.
    setColor(color) {
        this._color = color;
        this.queue_repaint();
    }

    _ink(cr) {
        const ink = this.get_theme_node().get_foreground_color();
        cr.setSourceRGBA(ink.red / 255, ink.green / 255, ink.blue / 255, ink.alpha / 255);
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        if (this._color)
            cr.setSourceRGB(...this._color);
        else
            this._ink(cr);
        cr.scale(width / 16, height / 16);
        try {
            Glyphs.draw(cr, this._name);
        } finally {
            cr.$dispose();
        }
    }
});

// Clutter drops transitions on unmapped actors, so the pulse starts on map.
// It stops on unmap: an endless ease holds off unredirection.
const Skeleton = GObject.registerClass(
class Skeleton extends St.Widget {
    _init(params = {}) {
        super._init({style_class: 'nook-skeleton', ...params});
        this.connect('notify::mapped', () => breathe(this));
    }
});

export function breathe(actor, on = true) {
    actor.remove_all_transitions();
    actor.opacity = 255;
    if (!on || !actor.mapped || !St.Settings.get().enable_animations)
        return;
    actor.ease({
        opacity: 80,
        duration: 750,
        mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
        repeatCount: -1,
        autoReverse: true,
    });
}

export function skeletonBar(width = '') {
    return new Skeleton({
        style_class: width ? `nook-skeleton nook-skeleton-${width}` : 'nook-skeleton',
        x_align: Clutter.ActorAlign.START,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

export function skeletonLines(widths = ['wide', 'mid', '']) {
    const box = new St.BoxLayout({...VERTICAL, style_class: 'nook-skeleton-lines'});
    for (const width of widths)
        box.add_child(skeletonBar(width));
    return box;
}

// Shows each pick at once; when no write is in flight any more, settles on the last one
// the device took.
export function optimistic(actor, initial, show) {
    let acked = initial, ackedAsk = 0, asks = 0, pending = 0, gone = false;
    actor.connect('destroy', () => {
        gone = true;
    });
    return (value, write) => {
        const ask = ++asks;
        pending++;
        show(value);
        write(value).then(() => {
            if (ask > ackedAsk) {
                acked = value;
                ackedAsk = ask;
            }
        }, () => {}).finally(() => {
            if (--pending === 0 && !gone)
                show(acked);
        });
    };
}

export function skeletonBlock(styleClass = '') {
    return new Skeleton({style_class: `nook-skeleton-block ${styleClass}`.trim(), x_expand: true, y_expand: true});
}

// A blank label under the bar keeps the line as tall as the text.
export function skeletonLine(textClass, width = '') {
    const line = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true});
    line.add_child(new St.Label({style_class: textClass, text: ' ', x_expand: true}));
    const bar = skeletonBar(width);
    bar.x_expand = true;
    line.add_child(bar);
    return line;
}
