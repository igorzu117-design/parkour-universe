/**
 * Parkour Universe - PixiJS v8 WebGL 2D VFX & Motion Animation Engine
 * Synchronizes GPU-accelerated particles, crescent slashes, shockwave explosions,
 * movement speed-lines, bounce ripples, and combat effects with game.js's camera & loop.
 */
(function () {
    'use strict';

    const noop = () => {};
    const BIOME_PALETTES = {
        crystal:{ dust: 0x67e8f9, accent: 0xc084fc, spark: 0xfacc15 },
        night:  { dust: 0x94a3b8, accent: 0x38bdf8, spark: 0xfde047 },
        sky:    { dust: 0xf8fafc, accent: 0x38bdf8, spark: 0xfde047 },
        sakura: { dust: 0xfbcfe8, accent: 0xf472b6, spark: 0xfef08a },
        desert: { dust: 0xfde68a, accent: 0xf59e0b, spark: 0xfb923c },
        snow:   { dust: 0xe0f2fe, accent: 0x7dd3fc, spark: 0xffffff },
        nature: { dust: 0xd9f99d, accent: 0x4ade80, spark: 0xfef08a },
        lab:    { dust: 0xcbd5e1, accent: 0x38bdf8, spark: 0xa855f7 }
    };

    const EXPLOSION_PRESETS = {
        fire:     { core: 0xffffff, mid: 0xfbbf24, outer: 0xef4444, smoke: 0x475569, ring1: 0xfde047, ring2: 0xf97316, gravity: 0.14, count: 34 },
        rock:     { core: 0xfef3c7, mid: 0x94a3b8, outer: 0x64748b, smoke: 0x475569, ring1: 0xe2e8f0, ring2: 0x22c55e, gravity: 0.24, count: 30 },
        ice:      { core: 0xffffff, mid: 0xbae6fd, outer: 0x38bdf8, smoke: 0xe0f2fe, ring1: 0xffffff, ring2: 0x38bdf8, gravity: 0.16, count: 32 },
        sand:     { core: 0xfef9c3, mid: 0xfbbf24, outer: 0xd97706, smoke: 0xb45309, ring1: 0xfde047, ring2: 0xf59e0b, gravity: 0.18, count: 28 },
        solar:    { core: 0xffffff, mid: 0xfde047, outer: 0xf97316, smoke: 0xfef08a, ring1: 0xffffff, ring2: 0xf59e0b, gravity: 0.08, count: 38 },
        bamboo:   { core: 0xffffff, mid: 0x86efac, outer: 0x22c55e, smoke: 0xf9a8d4, ring1: 0x4ade80, ring2: 0xf472b6, gravity: 0.20, count: 26 },
        electric: { core: 0xffffff, mid: 0x7dd3fc, outer: 0x8b5cf6, smoke: 0xbae6fd, ring1: 0x38bdf8, ring2: 0xfde047, gravity: 0.06, count: 30 },
        arcane:   { core: 0xffffff, mid: 0xf472b6, outer: 0xa855f7, smoke: 0xfbcfe8, ring1: 0xf472b6, ring2: 0x38bdf8, gravity: 0.08, count: 34 },
        crystal:  { core: 0xffffff, mid: 0x22d3ee, outer: 0xa855f7, smoke: 0x0f172a, ring1: 0x67e8f9, ring2: 0xfacc15, gravity: 0.16, count: 30 }
    };

    const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
    const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);
    const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

    let app = null;
    let ready = false;
    let initializing = false;
    let isBackgroundPaused = false;
    let reducedMotion = false;

    let worldContainer = null;
    let screenContainer = null;
    let smokeContainer = null;
    let sparkContainer = null;
    let vfxGraphicsLayer = null;
    let flashOverlayGfx = null;
    let screenFlashAlpha = 0;
    let screenFlashColor = 0xffffff;

    let textures = {};
    let graphicsPool = null;
    let spritePool = null;

    const activeParticles = [];
    const activeSlashes = [];
    const activeRings = [];
    const activeBeams = [];
    const activeGhosts = [];
    const MAX_PARTICLES = 1800;

    function checkReducedMotionPreference() {
        try {
            if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
                const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
                reducedMotion = !!mq.matches;
                const onChange = (e) => { reducedMotion = !!e.matches; };
                if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
                else if (typeof mq.addListener === 'function') mq.addListener(onChange);
            }
        } catch (e) { /* ignore */ }
    }

    function setupBackgroundLifecycle() {
        try {
            const target = document.getElementById('app') || document.body;
            if (target) {
                target.addEventListener('contentvisibilityautostatechange', (event) => {
                    isBackgroundPaused = !!event.skipped;
                });
                if (!('contentVisibility' in document.documentElement.style) && typeof IntersectionObserver === 'function') {
                    const obs = new IntersectionObserver((entries) => {
                        for (const entry of entries) {
                            isBackgroundPaused = !entry.isIntersecting;
                        }
                    }, { rootMargin: '200px' });
                    obs.observe(target);
                }
            }
            document.addEventListener('visibilitychange', () => {
                isBackgroundPaused = document.hidden;
            });
        } catch (e) { /* ignore */ }
    }

    class GraphicsPool {
        constructor(parentLayer, initialSize = 24) {
            this.parent = parentLayer;
            this.available = [];
            this.active = [];
            for (let i = 0; i < initialSize; i++) {
                this.available.push(this._create());
            }
        }
        _create() {
            const g = new window.PIXI.Graphics();
            g.visible = false;
            this.parent.addChild(g);
            return g;
        }
        acquire() {
            const g = this.available.pop() || this._create();
            g.clear();
            g.alpha = 1;
            g.rotation = 0;
            g.scale.set(1);
            g.blendMode = 'normal';
            g.visible = true;
            this.active.push(g);
            return g;
        }
        release(g) {
            g.clear();
            g.visible = false;
            const idx = this.active.indexOf(g);
            if (idx > -1) {
                this.active.splice(idx, 1);
                this.available.push(g);
            }
        }
        releaseAll() {
            for (const g of this.active) {
                g.clear();
                g.visible = false;
                this.available.push(g);
            }
            this.active.length = 0;
        }
    }

    class SpritePool {
        constructor(parentLayer, texture, initialSize = 18) {
            this.parent = parentLayer;
            this.texture = texture;
            this.available = [];
            this.active = [];
            for (let i = 0; i < initialSize; i++) {
                this.available.push(this._create());
            }
        }
        _create() {
            const sp = new window.PIXI.Sprite(this.texture);
            sp.anchor.set(0.5);
            sp.visible = false;
            sp.blendMode = 'add';
            this.parent.addChild(sp);
            return sp;
        }
        acquire(texture) {
            const sp = this.available.pop() || this._create();
            if (texture && sp.texture !== texture) sp.texture = texture;
            sp.alpha = 1;
            sp.rotation = 0;
            sp.tint = 0xffffff;
            sp.scale.set(1);
            sp.visible = true;
            this.active.push(sp);
            return sp;
        }
        release(sp) {
            sp.visible = false;
            const idx = this.active.indexOf(sp);
            if (idx > -1) {
                this.active.splice(idx, 1);
                this.available.push(sp);
            }
        }
        releaseAll() {
            for (const sp of this.active) {
                sp.visible = false;
                this.available.push(sp);
            }
            this.active.length = 0;
        }
    }

    function buildBakedTextures() {
        const P = window.PIXI;
        const renderer = app.renderer;

        // 1. Soft radial glow orb (baked once with BlurFilter — zero runtime filter overhead)
        const orbGfx = new P.Graphics();
        orbGfx.circle(24, 24, 18).fill({ color: 0xffffff, alpha: 0.45 });
        orbGfx.circle(24, 24, 10).fill({ color: 0xffffff, alpha: 0.95 });
        const orbTex = renderer.generateTexture({
            target: orbGfx,
            frame: new P.Rectangle(0, 0, 48, 48),
            resolution: 2
        });
        orbGfx.destroy();

        // Bake subtle BlurFilter into glow texture once at startup
        const blurSprite = new P.Sprite(orbTex);
        blurSprite.filters = [new P.BlurFilter({ strength: 4, quality: 2 })];
        const glowOrbTex = renderer.generateTexture({
            target: blurSprite,
            frame: new P.Rectangle(0, 0, 48, 48),
            resolution: 2
        });
        blurSprite.filters = null;
        blurSprite.destroy();
        orbTex.destroy();

        // 2. Crisp 4-point star glint
        const starGfx = new P.Graphics();
        starGfx
            .moveTo(16, 1)
            .lineTo(19, 13)
            .lineTo(31, 16)
            .lineTo(19, 19)
            .lineTo(16, 31)
            .lineTo(13, 19)
            .lineTo(1, 16)
            .lineTo(13, 13)
            .closePath()
            .fill(0xffffff);
        starGfx.circle(16, 16, 4.5).fill({ color: 0xffffff, alpha: 0.95 });
        const starSparkTex = renderer.generateTexture({
            target: starGfx,
            frame: new P.Rectangle(0, 0, 32, 32),
            resolution: 2
        });
        starGfx.destroy();

        // 3. Tapered motion streak / spark line
        const streakGfx = new P.Graphics();
        streakGfx
            .moveTo(2, 8)
            .quadraticCurveTo(16, 2, 30, 8)
            .quadraticCurveTo(16, 14, 2, 8)
            .closePath()
            .fill(0xffffff);
        const streakTex = renderer.generateTexture({
            target: streakGfx,
            frame: new P.Rectangle(0, 0, 32, 16),
            resolution: 2
        });
        streakGfx.destroy();

        // 4. Soft dust / cloud puff
        const puffGfx = new P.Graphics();
        puffGfx.circle(16, 16, 13).fill({ color: 0xffffff, alpha: 0.35 });
        puffGfx.circle(16, 16, 9).fill({ color: 0xffffff, alpha: 0.72 });
        const puffTex = renderer.generateTexture({
            target: puffGfx,
            frame: new P.Rectangle(0, 0, 32, 32),
            resolution: 2
        });
        puffGfx.destroy();

        // 5. Teardrop petal / confetti ribbon shard
        const petalGfx = new P.Graphics();
        petalGfx
            .moveTo(10, 2)
            .bezierCurveTo(18, 6, 17, 16, 10, 18)
            .bezierCurveTo(3, 16, 2, 6, 10, 2)
            .closePath()
            .fill(0xffffff);
        const petalTex = renderer.generateTexture({
            target: petalGfx,
            frame: new P.Rectangle(0, 0, 20, 20),
            resolution: 2
        });
        petalGfx.destroy();

        textures = { glowOrbTex, starSparkTex, streakTex, puffTex, petalTex };
    }

    async function init() {
        if (ready || initializing) return;
        if (typeof window === 'undefined' || !window.PIXI || typeof document === 'undefined') return;
        const canvas = document.getElementById('pixiVfxCanvas');
        if (!canvas) return;

        initializing = true;
        checkReducedMotionPreference();
        setupBackgroundLifecycle();

        try {
            const P = window.PIXI;
            app = new P.Application();
            await app.init({
                canvas: canvas,
                width: window.innerWidth || 1280,
                height: window.innerHeight || 675,
                backgroundAlpha: 0,
                antialias: true,
                autoDensity: true,
                resolution: Math.min(window.devicePixelRatio || 1, 2),
                preference: 'webgl'
            });

            if (app.ticker) {
                app.ticker.autoStart = false;
                app.ticker.stop();
            }

            buildBakedTextures();

            worldContainer = new P.Container();
            screenContainer = new P.Container();

            smokeContainer = new P.ParticleContainer({
                dynamicProperties: { position: true, scale: true, rotation: true, color: true }
            });
            sparkContainer = new P.ParticleContainer({
                dynamicProperties: { position: true, scale: true, rotation: true, color: true }
            });
            sparkContainer.blendMode = 'add';

            vfxGraphicsLayer = new P.Container();

            worldContainer.addChild(smokeContainer);
            worldContainer.addChild(vfxGraphicsLayer);
            worldContainer.addChild(sparkContainer);

            flashOverlayGfx = new P.Graphics();
            screenContainer.addChild(flashOverlayGfx);

            app.stage.addChild(worldContainer);
            app.stage.addChild(screenContainer);

            graphicsPool = new GraphicsPool(vfxGraphicsLayer, 28);
            spritePool = new SpritePool(vfxGraphicsLayer, textures.glowOrbTex, 20);

            window.addEventListener('resize', () => {
                if (app && app.renderer) {
                    app.renderer.resize(window.innerWidth || 1280, window.innerHeight || 675);
                }
            });

            ready = true;
        } catch (err) {
            // WebGL context unavailable (e.g. headless test sandbox) -> stay cleanly dormant
            ready = false;
        } finally {
            initializing = false;
        }
    }

    function particleBudgetScale(count) {
        if (reducedMotion) return Math.max(1, Math.round(count * 0.35));
        return count;
    }

    function spawnParticle(opts) {
        if (!ready || isBackgroundPaused) return;
        if (activeParticles.length >= MAX_PARTICLES) {
            const oldest = activeParticles.shift();
            if (oldest) oldest.container.removeParticle(oldest.particle);
        }

        const P = window.PIXI;
        const container = opts.additive ? sparkContainer : smokeContainer;
        const particle = new P.Particle({
            texture: opts.texture || textures.glowOrbTex,
            x: opts.x,
            y: opts.y,
            anchorX: 0.5,
            anchorY: 0.5,
            scaleX: opts.scaleX || opts.scale || 0.5,
            scaleY: opts.scaleY || opts.scale || 0.5,
            rotation: opts.rotation || 0,
            tint: opts.tint !== undefined ? opts.tint : 0xffffff,
            alpha: opts.alpha !== undefined ? opts.alpha : 1
        });
        container.addParticle(particle);

        activeParticles.push({
            particle,
            container,
            vx: opts.vx || 0,
            vy: opts.vy || 0,
            ax: opts.ax || 0,
            ay: opts.ay !== undefined ? opts.ay : 0.08,
            drag: opts.drag !== undefined ? opts.drag : 0.96,
            rotSpeed: opts.rotSpeed || 0,
            alignToVelocity: !!opts.alignToVelocity,
            baseScaleX: opts.scaleX || opts.scale || 0.5,
            baseScaleY: opts.scaleY || opts.scale || 0.5,
            growRate: opts.growRate || 0,
            shrinkOnFade: opts.shrinkOnFade !== false,
            baseAlpha: opts.alpha !== undefined ? opts.alpha : 1,
            age: 0,
            maxAge: opts.life || 0.45
        });
    }

    function spawnShockRing(opts) {
        if (!ready || isBackgroundPaused || !graphicsPool) return;
        const gfx = graphicsPool.acquire();
        gfx.blendMode = opts.additive !== false ? 'add' : 'normal';
        activeRings.push({
            gfx,
            x: opts.x,
            y: opts.y,
            startR: opts.startR || 8,
            endR: opts.endR || 72,
            scaleY: opts.scaleY || 1,
            startWidth: opts.lineWidth || 5,
            color: opts.color !== undefined ? opts.color : 0xffffff,
            fillColor: opts.fillColor,
            fillAlpha: opts.fillAlpha || 0,
            age: 0,
            maxAge: opts.duration || 0.32
        });
    }

    function triggerScreenTint(color, alpha) {
        if (!ready || isBackgroundPaused) return;
        // WCAG 2.3.1: avoid harsh flashes and keep intensity strictly subtle & capped
        const cap = reducedMotion ? 0.08 : 0.16;
        screenFlashColor = color;
        screenFlashAlpha = Math.max(screenFlashAlpha, clamp(alpha, 0, cap));
    }

    // =========================================================================
    // PUBLIC VFX EMITTERS (Slashes, Explosions, Movements, Jumps, Parkour)
    // =========================================================================

    function slash(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const facing = opts.facing >= 0 ? 1 : -1;
        const comboDir = opts.comboDir >= 0 ? 1 : -1;
        const radius = opts.radius || 54;
        const colorCore = opts.colorCore !== undefined ? opts.colorCore : 0xffffff;
        const colorGlow = opts.colorGlow !== undefined ? opts.colorGlow : 0xf472b6;
        const power = opts.power || 1;

        const gfx = graphicsPool.acquire();
        gfx.blendMode = 'add';
        const halo = spritePool.acquire(textures.glowOrbTex);
        halo.tint = colorGlow;
        halo.position.set(x + facing * radius * 0.45, y);
        halo.scale.set(1.3 * power);
        halo.alpha = 0.65;

        activeSlashes.push({
            gfx,
            halo,
            x,
            y,
            facing,
            comboDir,
            radius,
            colorCore,
            colorGlow,
            thickness: (opts.thickness || 14) * power,
            age: 0,
            maxAge: opts.duration || 0.22
        });

        // Tangential blade sparks
        const sparkCount = particleBudgetScale(Math.round(10 * power));
        for (let i = 0; i < sparkCount; i++) {
            const ang = (-1.1 + (i / Math.max(1, sparkCount - 1)) * 2.2) * comboDir;
            const worldAng = facing > 0 ? ang : Math.PI - ang;
            const spd = (4 + Math.random() * 6) * power;
            spawnParticle({
                texture: textures.streakTex,
                x: x + Math.cos(worldAng) * radius * 0.72,
                y: y + Math.sin(worldAng) * radius * 0.72,
                vx: Math.cos(worldAng) * spd,
                vy: Math.sin(worldAng) * spd,
                ay: 0.05,
                drag: 0.92,
                scaleX: (0.45 + Math.random() * 0.45) * power,
                scaleY: 0.28 * power,
                rotation: worldAng,
                alignToVelocity: true,
                tint: i % 2 === 0 ? colorGlow : colorCore,
                additive: true,
                life: 0.24 + Math.random() * 0.14
            });
        }

        if (opts.petals) {
            const petalCount = particleBudgetScale(6);
            for (let i = 0; i < petalCount; i++) {
                spawnParticle({
                    texture: textures.petalTex,
                    x: x + facing * (18 + Math.random() * radius * 0.6),
                    y: y + (Math.random() - 0.5) * radius * 0.8,
                    vx: facing * (1.8 + Math.random() * 3.4),
                    vy: -1.5 + Math.random() * 2.5,
                    ay: 0.06,
                    drag: 0.97,
                    scale: 0.45 + Math.random() * 0.35,
                    rotation: Math.random() * Math.PI * 2,
                    rotSpeed: (Math.random() - 0.5) * 0.25,
                    tint: i % 2 === 0 ? 0xf9a8d4 : 0xfef08a,
                    additive: false,
                    life: 0.55 + Math.random() * 0.35
                });
            }
        }
    }

    function xSlash(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const facing = opts.facing >= 0 ? 1 : -1;

        slash({ x, y, facing, comboDir: 1, radius: 66, colorCore: 0xffffff, colorGlow: 0xef4444, power: 1.25, petals: true, duration: 0.30 });
        slash({ x, y, facing, comboDir: -1, radius: 66, colorCore: 0xfef08a, colorGlow: 0xf472b6, power: 1.25, duration: 0.30 });

        spawnShockRing({ x: x + facing * 12, y, startR: 12, endR: 92, lineWidth: 5, color: 0xfde047, duration: 0.34 });
        const starCount = particleBudgetScale(8);
        for (let i = 0; i < starCount; i++) {
            const ang = (i / Math.max(1, starCount)) * Math.PI * 2;
            const spd = 3 + Math.random() * 5;
            spawnParticle({
                texture: textures.starSparkTex,
                x: x + facing * 10,
                y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                ay: 0.02,
                scale: 0.5 + Math.random() * 0.45,
                rotSpeed: 0.2,
                tint: i % 2 === 0 ? 0xfef08a : 0xf472b6,
                additive: true,
                life: 0.36
            });
        }
    }

    function thousandCuts(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const ang = (Math.random() - 0.5) * 2.4;
        const ox = (Math.random() - 0.5) * 44;
        const oy = (Math.random() - 0.5) * 44;

        slash({
            x: x + ox,
            y: y + oy,
            facing: Math.random() < 0.5 ? 1 : -1,
            comboDir: Math.sin(ang) >= 0 ? 1 : -1,
            radius: 46 + Math.random() * 34,
            colorCore: 0xffffff,
            colorGlow: Math.random() < 0.5 ? 0xf472b6 : 0x38bdf8,
            power: 0.82,
            duration: 0.14
        });
    }

    function punch(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const facing = opts.facing >= 0 ? 1 : -1;
        const hit = !!opts.hit;
        const color = opts.color !== undefined ? opts.color : (hit ? 0xfbbf24 : 0x38bdf8);

        spawnShockRing({
            x: x + facing * 26,
            y,
            startR: 6,
            endR: hit ? 56 : 36,
            lineWidth: hit ? 5 : 3.5,
            color,
            duration: 0.22
        });

        const count = particleBudgetScale(hit ? 14 : 6);
        for (let i = 0; i < count; i++) {
            const ang = (facing > 0 ? 0 : Math.PI) + (Math.random() - 0.5) * 1.1;
            const spd = (hit ? 5 : 3.5) + Math.random() * 5.5;
            spawnParticle({
                texture: textures.streakTex,
                x: x + facing * 20,
                y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                ay: 0.04,
                drag: 0.90,
                scaleX: hit ? 0.65 : 0.42,
                scaleY: 0.25,
                alignToVelocity: true,
                tint: i % 2 === 0 ? 0xffffff : color,
                additive: true,
                life: 0.22
            });
        }
    }

    function hellSlashWave(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const dir = opts.dir >= 0 ? 1 : -1;
        const h = opts.h || 92;

        if (opts.launch) {
            slash({
                x: x - dir * 18,
                y: y - h * 0.5,
                facing: dir,
                comboDir: 1,
                radius: 78,
                colorCore: 0xfef08a,
                colorGlow: 0xef4444,
                power: 1.4,
                duration: 0.28
            });
            spawnShockRing({ x, y: y - h * 0.5, startR: 12, endR: 86, lineWidth: 5, color: 0xf97316, duration: 0.30 });
            return;
        }

        const count = particleBudgetScale(3);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: textures.streakTex,
                x: x + (Math.random() - 0.5) * 20,
                y: y - Math.random() * h,
                vx: -dir * (2.5 + Math.random() * 4),
                vy: (Math.random() - 0.5) * 2.4,
                ay: -0.02,
                scaleX: 0.55,
                scaleY: 0.28,
                alignToVelocity: true,
                tint: i % 2 === 0 ? 0xf97316 : 0xfde047,
                additive: true,
                life: 0.28
            });
        }
    }

    function fireVortex(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const radius = opts.radius || 82;
        const count = particleBudgetScale(5);
        for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const tang = ang + Math.PI * 0.5;
            spawnParticle({
                texture: i % 2 === 0 ? textures.glowOrbTex : textures.streakTex,
                x: x + Math.cos(ang) * radius,
                y: y + Math.sin(ang) * (radius * 0.38),
                vx: Math.cos(tang) * 5.2,
                vy: Math.sin(tang) * 2.2 - 1.2,
                ay: -0.05,
                scale: 0.45 + Math.random() * 0.35,
                alignToVelocity: i % 2 !== 0,
                tint: Math.random() < 0.5 ? 0xef4444 : 0xfbbf24,
                additive: true,
                life: 0.26
            });
        }
    }

    function mirrorFlash(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const dir = opts.dir >= 0 ? 1 : -1;
        const reflected = !!opts.reflected;

        spawnShockRing({
            x,
            y,
            startR: 10,
            endR: reflected ? 98 : 48,
            scaleY: 1.15,
            lineWidth: reflected ? 6 : 3.5,
            color: reflected ? 0x67e8f9 : 0xbae6fd,
            duration: reflected ? 0.38 : 0.24
        });

        if (reflected) {
            spawnShockRing({ x, y, startR: 6, endR: 70, lineWidth: 4, color: 0xfde047, duration: 0.30 });
            triggerScreenTint(0x67e8f9, 0.12);
        }

        const count = particleBudgetScale(reflected ? 22 : 9);
        for (let i = 0; i < count; i++) {
            const ang = reflected ? (Math.random() * Math.PI * 2) : ((dir > 0 ? 0 : Math.PI) + (Math.random() - 0.5) * 1.6);
            const spd = (reflected ? 4.5 : 2.5) + Math.random() * 6;
            spawnParticle({
                texture: i % 3 === 0 ? textures.starSparkTex : textures.streakTex,
                x: x + (Math.random() - 0.5) * 12,
                y: y + (Math.random() - 0.5) * 32,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                ay: 0.02,
                drag: 0.94,
                scale: (reflected ? 0.65 : 0.42) + Math.random() * 0.3,
                alignToVelocity: i % 3 !== 0,
                rotSpeed: i % 3 === 0 ? 0.18 : 0,
                tint: i % 2 === 0 ? 0x67e8f9 : 0xfde047,
                additive: true,
                life: reflected ? 0.45 : 0.26
            });
        }
    }

    function explosion(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const sc = opts.scale || 1;
        const preset = EXPLOSION_PRESETS[opts.preset || 'fire'] || EXPLOSION_PRESETS.fire;

        // Primary: Glowing additive flash core + dual shockwave rings
        spawnParticle({
            texture: textures.glowOrbTex,
            x,
            y,
            scale: 2.2 * sc,
            growRate: 0.08 * sc,
            ay: 0,
            drag: 0.9,
            tint: preset.core,
            alpha: 0.95,
            additive: true,
            life: 0.20
        });
        spawnParticle({
            texture: textures.glowOrbTex,
            x,
            y,
            scale: 1.5 * sc,
            growRate: 0.12 * sc,
            ay: 0,
            drag: 0.9,
            tint: preset.mid,
            alpha: 0.82,
            additive: true,
            life: 0.28
        });

        spawnShockRing({ x, y, startR: 8 * sc, endR: 96 * sc, lineWidth: 5.5 * sc, color: preset.ring1, duration: 0.34 });
        spawnShockRing({ x, y, startR: 4 * sc, endR: 62 * sc, lineWidth: 3.5 * sc, color: preset.ring2, duration: 0.25 });

        if (sc >= 1.15) {
            triggerScreenTint(preset.ring1, 0.10);
        }

        // Secondary: High-velocity radial streaks & star glints
        const count = particleBudgetScale(Math.round(preset.count * clamp(sc, 0.5, 1.4)));
        for (let i = 0; i < count; i++) {
            const ang = (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
            const spd = (3.5 + Math.random() * 8.5) * sc;
            const isStar = i % 4 === 0;
            spawnParticle({
                texture: isStar ? textures.starSparkTex : textures.streakTex,
                x: x + (Math.random() - 0.5) * 14 * sc,
                y: y + (Math.random() - 0.5) * 14 * sc,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 1.2 * sc,
                ay: preset.gravity,
                drag: 0.94,
                scaleX: (isStar ? 0.55 : 0.68) * sc,
                scaleY: (isStar ? 0.55 : 0.30) * sc,
                alignToVelocity: !isStar,
                rotSpeed: isStar ? (Math.random() - 0.5) * 0.25 : 0,
                tint: i % 3 === 0 ? preset.core : (i % 2 === 0 ? preset.mid : preset.outer),
                additive: true,
                life: 0.35 + Math.random() * 0.26
            });
        }

        // Ambient: Rising expanding smoke/dust plumes
        const smokeCount = particleBudgetScale(Math.round(10 * clamp(sc, 0.5, 1.4)));
        for (let i = 0; i < smokeCount; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = (1.2 + Math.random() * 3.5) * sc;
            spawnParticle({
                texture: textures.puffTex,
                x: x + (Math.random() - 0.5) * 20 * sc,
                y: y + (Math.random() - 0.5) * 16 * sc,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 1.5 * sc,
                ay: -0.03,
                drag: 0.94,
                scale: (0.65 + Math.random() * 0.65) * sc,
                growRate: 0.022 * sc,
                shrinkOnFade: false,
                tint: preset.smoke,
                alpha: 0.58,
                additive: false,
                life: 0.48 + Math.random() * 0.28
            });
        }
    }

    function beamFlash(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x1 = opts.x1 || 0;
        const x2 = opts.x2 || x1 + 600;
        const y = opts.y || 470;
        const h = opts.h || 46;
        const color = opts.color !== undefined ? opts.color : 0xfde047;

        const gfx = graphicsPool.acquire();
        gfx.blendMode = 'add';
        activeBeams.push({
            gfx,
            x1: Math.min(x1, x2),
            x2: Math.max(x1, x2),
            y,
            h,
            color,
            age: 0,
            maxAge: opts.duration || 0.38
        });

        const sparkCount = particleBudgetScale(18);
        const span = Math.max(100, Math.abs(x2 - x1));
        for (let i = 0; i < sparkCount; i++) {
            const sx = Math.min(x1, x2) + Math.random() * span;
            const sy = y + (Math.random() - 0.5) * h;
            spawnParticle({
                texture: textures.streakTex,
                x: sx,
                y: sy,
                vx: (Math.random() - 0.5) * 5,
                vy: (Math.random() - 0.5) * 5,
                ay: 0,
                drag: 0.93,
                scaleX: 0.65,
                scaleY: 0.25,
                alignToVelocity: true,
                tint: i % 2 === 0 ? 0xffffff : color,
                additive: true,
                life: 0.32
            });
        }
    }

    function jump(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const pal = BIOME_PALETTES[opts.biome || 'lab'] || BIOME_PALETTES.lab;

        spawnShockRing({ x, y: y - 2, startR: 6, endR: 34, scaleY: 0.32, lineWidth: 3.2, color: pal.accent, additive: true, duration: 0.26 });

        const dustCount = particleBudgetScale(7);
        for (let i = 0; i < dustCount; i++) {
            const side = i % 2 === 0 ? -1 : 1;
            spawnParticle({
                texture: textures.puffTex,
                x: x + side * (4 + Math.random() * 10),
                y: y - 2,
                vx: side * (1.2 + Math.random() * 2.2),
                vy: -(0.6 + Math.random() * 1.4),
                ay: -0.02,
                drag: 0.93,
                scale: 0.38 + Math.random() * 0.25,
                growRate: 0.015,
                shrinkOnFade: false,
                tint: pal.dust,
                alpha: 0.62,
                additive: false,
                life: 0.34
            });
        }

        const lineCount = particleBudgetScale(4);
        for (let i = 0; i < lineCount; i++) {
            spawnParticle({
                texture: textures.streakTex,
                x: x + (Math.random() - 0.5) * 20,
                y: y - 10,
                vx: (Math.random() - 0.5) * 1.2,
                vy: -(3.2 + Math.random() * 2.5),
                ay: 0.05,
                scaleX: 0.42,
                scaleY: 0.2,
                alignToVelocity: true,
                tint: pal.accent,
                additive: true,
                life: 0.22
            });
        }
    }

    function doubleJump(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = (opts.y || 0) - 12;

        spawnShockRing({ x, y, startR: 10, endR: 54, scaleY: 0.36, lineWidth: 4, color: 0x38bdf8, duration: 0.30 });
        spawnShockRing({ x, y, startR: 6, endR: 38, scaleY: 0.36, lineWidth: 2.8, color: 0xffffff, duration: 0.24 });

        const count = particleBudgetScale(14);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: i % 3 === 0 ? textures.starSparkTex : textures.streakTex,
                x: x + (Math.random() - 0.5) * 24,
                y,
                vx: (Math.random() - 0.5) * 6,
                vy: 2.8 + Math.random() * 4.2,
                ay: 0.08,
                drag: 0.93,
                scaleX: 0.5,
                scaleY: 0.28,
                alignToVelocity: i % 3 !== 0,
                tint: i % 2 === 0 ? 0x38bdf8 : 0xa855f7,
                additive: true,
                life: 0.30
            });
        }
    }

    function cloudBounce(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;

        spawnShockRing({ x, y: y + 2, startR: 16, endR: 76, scaleY: 0.35, lineWidth: 4.5, color: 0xfef08a, duration: 0.34 });
        spawnShockRing({ x, y: y + 4, startR: 10, endR: 54, scaleY: 0.35, lineWidth: 3.0, color: 0x7dd3fc, duration: 0.28 });

        const count = particleBudgetScale(16);
        for (let i = 0; i < count; i++) {
            const ang = -Math.PI * Math.random();
            const spd = 2.2 + Math.random() * 4.4;
            spawnParticle({
                texture: i % 3 === 0 ? textures.starSparkTex : textures.puffTex,
                x: x + (Math.random() - 0.5) * 56,
                y: y + 4,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 1.2,
                ay: 0.03,
                drag: 0.94,
                scale: 0.55 + Math.random() * 0.4,
                tint: i % 3 === 0 ? 0xfde047 : (i % 2 === 0 ? 0xffffff : 0xbae6fd),
                alpha: 0.85,
                additive: i % 3 === 0,
                life: 0.45
            });
        }
    }

    function land(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const intensity = clamp((opts.impactVy || 6) / 14, 0.45, 1.45);
        const pal = BIOME_PALETTES[opts.biome || 'lab'] || BIOME_PALETTES.lab;

        spawnShockRing({
            x,
            y: y - 2,
            startR: 6,
            endR: 38 * intensity,
            scaleY: 0.28,
            lineWidth: 3 * intensity,
            color: pal.dust,
            additive: false,
            duration: 0.28
        });

        const count = particleBudgetScale(Math.round(8 * intensity));
        for (let i = 0; i < count; i++) {
            const side = i % 2 === 0 ? -1 : 1;
            spawnParticle({
                texture: textures.puffTex,
                x: x + side * (4 + Math.random() * 8),
                y: y - 3,
                vx: side * (1.8 + Math.random() * 3.2) * intensity,
                vy: -(0.5 + Math.random() * 1.4),
                ay: 0.01,
                drag: 0.91,
                scale: (0.4 + Math.random() * 0.3) * intensity,
                growRate: 0.016,
                shrinkOnFade: false,
                tint: pal.dust,
                alpha: 0.62,
                additive: false,
                life: 0.34
            });
        }
    }

    function runStep(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const facing = opts.facing >= 0 ? 1 : -1;
        const pal = BIOME_PALETTES[opts.biome || 'lab'] || BIOME_PALETTES.lab;

        const count = particleBudgetScale(2);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: textures.puffTex,
                x: x - facing * (6 + Math.random() * 6),
                y: y - 3,
                vx: -facing * (0.8 + Math.random() * 1.5),
                vy: -(0.4 + Math.random() * 0.8),
                ay: -0.01,
                drag: 0.92,
                scale: 0.26 + Math.random() * 0.14,
                growRate: 0.01,
                shrinkOnFade: false,
                tint: pal.dust,
                alpha: 0.42,
                additive: false,
                life: 0.24
            });
        }
    }

    function dash(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = (opts.y || 0) - 34;
        const facing = opts.facing >= 0 ? 1 : -1;
        const color = opts.color !== undefined ? opts.color : 0x38bdf8;

        spawnShockRing({ x: x - facing * 10, y, startR: 10, endR: 54, scaleY: 1.25, lineWidth: 4, color, duration: 0.26 });

        const count = particleBudgetScale(14);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: textures.streakTex,
                x: x - facing * 8 + (Math.random() - 0.5) * 16,
                y: y + (Math.random() - 0.5) * 38,
                vx: -facing * (5 + Math.random() * 7),
                vy: (Math.random() - 0.5) * 1.8,
                ay: 0,
                drag: 0.93,
                scaleX: 0.65 + Math.random() * 0.4,
                scaleY: 0.24,
                alignToVelocity: true,
                tint: i % 2 === 0 ? 0xffffff : color,
                additive: true,
                life: 0.24
            });
        }
    }

    function dashGhost(opts = {}) {
        if (!ready || isBackgroundPaused || reducedMotion || !graphicsPool) return;
        const gfx = graphicsPool.acquire();
        gfx.blendMode = 'add';
        activeGhosts.push({
            gfx,
            x: opts.x || 0,
            y: opts.y || 0,
            facing: opts.facing >= 0 ? 1 : -1,
            color: opts.color !== undefined ? opts.color : 0x38bdf8,
            age: 0,
            maxAge: 0.22
        });
    }

    function roll(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const facing = opts.facing >= 0 ? 1 : -1;
        const pal = BIOME_PALETTES[opts.biome || 'lab'] || BIOME_PALETTES.lab;

        const count = particleBudgetScale(opts.burst ? 8 : 2);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: i % 3 === 0 ? textures.streakTex : textures.puffTex,
                x: x - facing * (6 + Math.random() * 12),
                y: y - 6 - Math.random() * 14,
                vx: -facing * (1.8 + Math.random() * 3.0),
                vy: -(0.5 + Math.random() * 1.4),
                ay: 0.02,
                drag: 0.92,
                scale: i % 3 === 0 ? 0.35 : 0.36 + Math.random() * 0.22,
                alignToVelocity: i % 3 === 0,
                tint: i % 3 === 0 ? pal.accent : pal.dust,
                alpha: 0.58,
                additive: i % 3 === 0,
                life: 0.26
            });
        }
    }

    function grab(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const kind = opts.kind || 'ledge';
        const color = kind === 'rope' ? 0xfbbf24 : (kind === 'turnik' ? 0x4ade80 : 0x38bdf8);

        spawnShockRing({ x, y, startR: 6, endR: 32, lineWidth: 2.8, color, duration: 0.22 });
        const count = particleBudgetScale(6);
        for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 1.6 + Math.random() * 2.8;
            spawnParticle({
                texture: textures.starSparkTex,
                x,
                y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                ay: 0.04,
                scale: 0.35 + Math.random() * 0.2,
                tint: i % 2 === 0 ? 0xffffff : color,
                additive: true,
                life: 0.25
            });
        }
    }

    function puff(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const tint = opts.color !== undefined ? opts.color : 0xc084fc;
        const count = particleBudgetScale(opts.count || 5);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: textures.puffTex,
                x: x + (Math.random() - 0.5) * 14,
                y: y - 2,
                vx: (Math.random() - 0.5) * 2.2,
                vy: -(0.4 + Math.random() * 1.4),
                ay: -0.01,
                drag: 0.93,
                scale: 0.32 + Math.random() * 0.25,
                growRate: 0.012,
                shrinkOnFade: false,
                tint,
                alpha: 0.5,
                additive: false,
                life: 0.32
            });
        }
    }

    function confetti(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const palette = [0x8b5cf6, 0x06b6d4, 0xf59e0b, 0x10b981, 0xf43f5e, 0xfde047];

        spawnShockRing({ x, y, startR: 12, endR: 120, lineWidth: 4.5, color: 0xfde047, duration: 0.45 });

        const count = particleBudgetScale(64);
        for (let i = 0; i < count; i++) {
            const ang = -Math.PI * Math.random() * 1.2 + (Math.random() - 0.5) * 0.8;
            const spd = 4 + Math.random() * 9;
            const isStar = i % 5 === 0;
            const col = palette[i % palette.length];
            spawnParticle({
                texture: isStar ? textures.starSparkTex : textures.petalTex,
                x: x + (Math.random() - 0.5) * 24,
                y: y + (Math.random() - 0.5) * 20,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 2.5,
                ay: 0.14,
                drag: 0.98,
                scale: isStar ? 0.55 : 0.48 + Math.random() * 0.35,
                rotation: Math.random() * Math.PI * 2,
                rotSpeed: (Math.random() - 0.5) * 0.32,
                tint: col,
                additive: isStar,
                life: 1.1 + Math.random() * 0.7
            });
        }
    }

    function healBurst(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const isWater = opts.kind === 'water';
        const c1 = isWater ? 0x38bdf8 : 0x34d399;
        const c2 = isWater ? 0xbae6fd : 0xfef08a;

        spawnShockRing({ x, y, startR: 8, endR: 58, lineWidth: 3.5, color: c1, duration: 0.35 });
        const count = particleBudgetScale(18);
        for (let i = 0; i < count; i++) {
            spawnParticle({
                texture: i % 2 === 0 ? textures.starSparkTex : textures.glowOrbTex,
                x: x + (Math.random() - 0.5) * 34,
                y: y + (Math.random() - 0.5) * 24,
                vx: (Math.random() - 0.5) * 2.5,
                vy: -(2.0 + Math.random() * 3.5),
                ay: -0.02,
                drag: 0.96,
                scale: 0.4 + Math.random() * 0.35,
                rotSpeed: 0.12,
                tint: i % 2 === 0 ? c1 : c2,
                additive: true,
                life: 0.55 + Math.random() * 0.25
            });
        }
    }

    function damageHit(opts = {}) {
        if (!ready || isBackgroundPaused) return;
        const x = opts.x || 0;
        const y = opts.y || 0;
        const src = String(opts.source || '');
        const col = src === 'skyHazard' ? 0xc084fc : (src.startsWith('sun') ? 0xf97316 : 0xef4444);

        spawnShockRing({ x, y, startR: 8, endR: 54, lineWidth: 4.5, color: col, duration: 0.26 });
        triggerScreenTint(col, 0.11);

        const count = particleBudgetScale(14);
        for (let i = 0; i < count; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 3 + Math.random() * 5.5;
            spawnParticle({
                texture: i % 3 === 0 ? textures.starSparkTex : textures.streakTex,
                x,
                y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 1,
                ay: 0.1,
                drag: 0.92,
                scaleX: 0.55,
                scaleY: 0.28,
                alignToVelocity: i % 3 !== 0,
                tint: i % 2 === 0 ? col : 0xfde047,
                additive: true,
                life: 0.32
            });
        }
    }

    function clearAll() {
        for (const p of activeParticles) {
            p.container.removeParticle(p.particle);
        }
        activeParticles.length = 0;

        if (graphicsPool) graphicsPool.releaseAll();
        if (spritePool) spritePool.releaseAll();
        activeSlashes.length = 0;
        activeRings.length = 0;
        activeBeams.length = 0;
        activeGhosts.length = 0;
        screenFlashAlpha = 0;
        if (flashOverlayGfx) flashOverlayGfx.clear();
        if (ready && app && app.renderer) {
            app.renderer.render(app.stage);
        }
    }

    // =========================================================================
    // FRAME UPDATE & LOCKSTEP RENDER WITH game.js
    // =========================================================================

    function updateAndDrawSlashes(dt) {
        for (let i = activeSlashes.length - 1; i >= 0; i--) {
            const s = activeSlashes[i];
            s.age += dt;
            const prog = clamp(s.age / s.maxAge, 0, 1);
            if (prog >= 1) {
                graphicsPool.release(s.gfx);
                spritePool.release(s.halo);
                activeSlashes.splice(i, 1);
                continue;
            }

            const sweep = easeOutExpo(prog);
            const alpha = (1 - easeOutCubic(prog));
            const startAng = s.facing > 0 ? -1.15 * s.comboDir : Math.PI + 1.15 * s.comboDir;
            const span = 2.25 * s.comboDir * s.facing;
            const headAng = startAng + span * sweep;
            const tailAng = startAng + span * Math.max(0, sweep - 0.55);

            const g = s.gfx;
            g.clear();
            g.alpha = alpha;

            const steps = 10;
            const ptsOuter = [];
            const ptsInner = [];
            for (let k = 0; k <= steps; k++) {
                const frac = k / steps;
                const ang = tailAng + (headAng - tailAng) * frac;
                const bell = Math.sin(frac * Math.PI);
                const rOut = s.radius + s.thickness * 0.55 * bell;
                const rIn = s.radius - s.thickness * 0.45 * bell;
                ptsOuter.push(s.x + Math.cos(ang) * rOut, s.y + Math.sin(ang) * rOut);
                ptsInner.push(s.x + Math.cos(ang) * rIn, s.y + Math.sin(ang) * rIn);
            }

            // Outer glowing blade trail
            g.moveTo(ptsOuter[0], ptsOuter[1]);
            for (let k = 2; k < ptsOuter.length; k += 2) {
                g.lineTo(ptsOuter[k], ptsOuter[k + 1]);
            }
            for (let k = ptsInner.length - 2; k >= 0; k -= 2) {
                g.lineTo(ptsInner[k], ptsInner[k + 1]);
            }
            g.closePath().fill({ color: s.colorGlow, alpha: 0.78 });

            // Crisp bright inner core ribbon
            g.moveTo(
                s.x + Math.cos(tailAng) * s.radius,
                s.y + Math.sin(tailAng) * s.radius
            );
            for (let k = 1; k <= steps; k++) {
                const frac = k / steps;
                const ang = tailAng + (headAng - tailAng) * frac;
                g.lineTo(s.x + Math.cos(ang) * s.radius, s.y + Math.sin(ang) * s.radius);
            }
            g.stroke({ width: Math.max(2, s.thickness * 0.28 * (1 - prog * 0.6)), color: s.colorCore, alpha: 0.95 });

            s.halo.alpha = alpha * 0.55;
            s.halo.position.set(s.x + Math.cos(headAng) * s.radius * 0.8, s.y + Math.sin(headAng) * s.radius * 0.8);
        }
    }

    function updateAndDrawRings(dt) {
        for (let i = activeRings.length - 1; i >= 0; i--) {
            const r = activeRings[i];
            r.age += dt;
            const prog = clamp(r.age / r.maxAge, 0, 1);
            if (prog >= 1) {
                graphicsPool.release(r.gfx);
                activeRings.splice(i, 1);
                continue;
            }
            const radius = r.startR + (r.endR - r.startR) * easeOutQuart(prog);
            const alpha = 1 - easeOutCubic(prog);
            const lw = Math.max(0.8, r.startWidth * (1 - prog * 0.8));
            const g = r.gfx;
            g.clear();
            g.alpha = alpha;
            g.ellipse(r.x, r.y, radius, radius * r.scaleY).stroke({ width: lw, color: r.color, alpha: 0.92 });
        }
    }

    function updateAndDrawBeams(dt) {
        for (let i = activeBeams.length - 1; i >= 0; i--) {
            const b = activeBeams[i];
            b.age += dt;
            const prog = clamp(b.age / b.maxAge, 0, 1);
            if (prog >= 1) {
                graphicsPool.release(b.gfx);
                activeBeams.splice(i, 1);
                continue;
            }
            const g = b.gfx;
            g.clear();
            const alpha = 1 - easeOutCubic(prog);
            const curH = b.h * (1 + prog * 0.45);
            g.alpha = alpha;
            g.rect(b.x1, b.y - curH * 0.5, b.x2 - b.x1, curH).fill({ color: b.color, alpha: 0.28 });
            g.rect(b.x1, b.y - curH * 0.18, b.x2 - b.x1, curH * 0.36).fill({ color: 0xffffff, alpha: 0.52 });
        }
    }

    function updateAndDrawGhosts(dt) {
        for (let i = activeGhosts.length - 1; i >= 0; i--) {
            const gh = activeGhosts[i];
            gh.age += dt;
            const prog = clamp(gh.age / gh.maxAge, 0, 1);
            if (prog >= 1) {
                graphicsPool.release(gh.gfx);
                activeGhosts.splice(i, 1);
                continue;
            }
            const g = gh.gfx;
            g.clear();
            g.alpha = (1 - prog) * 0.55;
            const f = gh.facing;
            // Stylized forward-leaning dash stickman afterimage
            g.circle(gh.x + f * 6, gh.y - 62, 7.5).fill(gh.color);
            g.moveTo(gh.x - f * 4, gh.y - 34).lineTo(gh.x + f * 5, gh.y - 54).stroke({ width: 4.5, color: gh.color });
            g.moveTo(gh.x + f * 3, gh.y - 49).lineTo(gh.x - f * 15, gh.y - 43).stroke({ width: 3.5, color: gh.color });
            g.moveTo(gh.x - f * 4, gh.y - 34).lineTo(gh.x - f * 20, gh.y - 10).stroke({ width: 4, color: gh.color });
            g.moveTo(gh.x - f * 4, gh.y - 34).lineTo(gh.x + f * 10, gh.y - 12).stroke({ width: 4, color: gh.color });
        }
    }

    function updateParticles(dt) {
        const dt60 = dt * 60;
        for (let i = activeParticles.length - 1; i >= 0; i--) {
            const p = activeParticles[i];
            p.age += dt;
            if (p.age >= p.maxAge) {
                p.container.removeParticle(p.particle);
                activeParticles.splice(i, 1);
                continue;
            }

            const prog = p.age / p.maxAge;
            p.vx = (p.vx + p.ax * dt60) * Math.pow(p.drag, dt60);
            p.vy = (p.vy + p.ay * dt60) * Math.pow(p.drag, dt60);
            p.particle.x += p.vx * dt60;
            p.particle.y += p.vy * dt60;

            if (p.alignToVelocity) {
                p.particle.rotation = Math.atan2(p.vy, p.vx);
            } else if (p.rotSpeed !== 0) {
                p.particle.rotation += p.rotSpeed * dt60;
            }

            if (p.growRate !== 0) {
                p.baseScaleX += p.growRate * dt60;
                p.baseScaleY += p.growRate * dt60;
            }
            const lifeFade = 1 - prog;
            const scaleMul = p.shrinkOnFade ? (0.35 + 0.65 * lifeFade) : 1;
            p.particle.scaleX = Math.max(0.01, p.baseScaleX * scaleMul);
            p.particle.scaleY = Math.max(0.01, p.baseScaleY * scaleMul);
            p.particle.alpha = Math.max(0, p.baseAlpha * lifeFade);
        }
    }

    function syncAndRender(cameraX, cameraY, scale, dt = 0.016) {
        if (!ready || isBackgroundPaused || !app || !app.renderer) return;

        const safeScale = scale || 1;
        worldContainer.scale.set(safeScale);
        worldContainer.position.set(-(cameraX || 0) * safeScale, -(cameraY || 0) * safeScale);

        updateParticles(dt);
        updateAndDrawSlashes(dt);
        updateAndDrawRings(dt);
        updateAndDrawBeams(dt);
        updateAndDrawGhosts(dt);

        if (flashOverlayGfx) {
            flashOverlayGfx.clear();
            if (screenFlashAlpha > 0.004) {
                flashOverlayGfx
                    .rect(0, 0, app.screen.width, app.screen.height)
                    .fill({ color: screenFlashColor, alpha: screenFlashAlpha });
                screenFlashAlpha *= 0.84;
            } else {
                screenFlashAlpha = 0;
            }
        }

        app.renderer.render(app.stage);
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init, { once: true });
        } else {
            init();
        }
    }

    if (typeof window !== 'undefined') {
        window.ParkourPixiVFX = {
            init,
            isReady: () => ready,
            isReducedMotion: () => reducedMotion,
            slash,
            xSlash,
            thousandCuts,
            punch,
            hellSlashWave,
            fireVortex,
            mirrorFlash,
            explosion,
            beamFlash,
            jump,
            doubleJump,
            cloudBounce,
            land,
            runStep,
            dash,
            dashGhost,
            roll,
            grab,
            puff,
            confetti,
            healBurst,
            damageHit,
            clearAll,
            syncAndRender
        };
    } else if (typeof globalThis !== 'undefined') {
        globalThis.ParkourPixiVFX = {
            init: noop, isReady: () => false, isReducedMotion: () => false,
            slash: noop, xSlash: noop, thousandCuts: noop, punch: noop,
            hellSlashWave: noop, fireVortex: noop, mirrorFlash: noop,
            explosion: noop, beamFlash: noop, jump: noop, doubleJump: noop,
            cloudBounce: noop, land: noop, runStep: noop, dash: noop,
            dashGhost: noop, roll: noop, grab: noop, puff: noop,
            confetti: noop, healBurst: noop, damageHit: noop,
            clearAll: noop, syncAndRender: noop
        };
    }
})();
