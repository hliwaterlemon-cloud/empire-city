// Sky, sun/moon lighting, clouds, stars, fog, weather and environment reflections.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const tmpC = new THREE.Color();

export class Environment {
  constructor(renderer, scene, Q) {
    this.renderer = renderer; this.scene = scene; this.Q = Q;
    this.sky = new Sky(); this.sky.scale.setScalar(30000); scene.add(this.sky);
    this.skyU = this.sky.material.uniforms;
    this.skyU.mieCoefficient.value = 0.004; this.skyU.mieDirectionalG.value = 0.82;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = Q.shadows > 0;
    this.applyShadowQuality(Q);
    scene.add(this.sun); scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x5a5348, 0.6); scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0x404858, 0.0); scene.add(this.ambient);

    // stars
    const N = 3500, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = 14000;
      const s = Math.sqrt(1 - u * u);
      pos[i * 3] = Math.cos(a) * s * r; pos[i * 3 + 1] = Math.abs(u) * r; pos[i * 3 + 2] = Math.sin(a) * s * r;
      const b = 0.5 + Math.random() * 0.5; col[i * 3] = b; col[i * 3 + 1] = b; col[i * 3 + 2] = b * (0.9 + Math.random() * 0.2);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    scene.add(this.stars);
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(180, 24, 16), new THREE.MeshBasicMaterial({ color: 0xdfe6f0, fog: false }));
    scene.add(this.moon);
    this.nightDome = new THREE.Mesh(new THREE.SphereGeometry(25000, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
      uniforms: { uNight: { value: 0 }, uFog: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform float uNight; uniform vec3 uFog; varying vec3 vP; void main(){ float h = clamp(vP.y, 0.0, 1.0); vec3 top = vec3(0.006,0.01,0.028); vec3 hor = vec3(0.05,0.045,0.06) + uFog*0.4; gl_FragColor = vec4(mix(hor, top, pow(h, 0.45)), uNight); }',
    }));
    this.nightDome.renderOrder = -2; scene.add(this.nightDome);
    this.stars.renderOrder = -1; this.moon.renderOrder = -1;

    // clouds
    this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime: { value: 0 }, uCover: { value: 0.45 }, uSun: { value: new THREE.Color(1, 1, 1) }, uDark: { value: new THREE.Color(0.5, 0.55, 0.6) }, uCam: { value: new THREE.Vector2() } },
      vertexShader: `varying vec2 vW; varying vec2 vL; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xz; vL = position.xy; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uTime; uniform float uCover; uniform vec3 uSun; uniform vec3 uDark; varying vec2 vW; varying vec2 vL;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<6;i++){ v+=a*n(p); p*=2.03; a*=0.5; } return v; }
        void main(){
          vec2 p = vW * 0.00028 + vec2(uTime*0.004, uTime*0.0015);
          float d = fbm(p);
          float c = smoothstep(1.0 - uCover, 1.0 - uCover + 0.35, d);
          float shade = fbm(p * 1.7 + 3.0);
          vec3 col = mix(uDark, uSun, clamp(0.35 + shade * 0.9 - c * 0.3, 0.0, 1.0));
          float edge = 1.0 - smoothstep(9000.0, 19000.0, length(vL));
          gl_FragColor = vec4(col, c * edge * 0.92);
        }`,
    }));
    this.clouds.rotation.x = Math.PI / 2; this.clouds.position.y = 1400; this.clouds.renderOrder = -1;
    scene.add(this.clouds);

    // rain (GPU animated streaks)
    const RN = Q.rainDrops;
    const rp = new Float32Array(RN * 6), ro = new Float32Array(RN * 6), re = new Float32Array(RN * 2);
    for (let i = 0; i < RN; i++) {
      const x = Math.random() * 90, y = Math.random() * 50, z = Math.random() * 90;
      for (let k = 0; k < 2; k++) { ro.set([x, y, z], i * 6 + k * 3); re[i * 2 + k] = k; }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(rp, 3)); rg.setAttribute('aOff', new THREE.BufferAttribute(ro, 3)); rg.setAttribute('aEnd', new THREE.BufferAttribute(re, 1));
    this.rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uOpacity: { value: 0 } },
      vertexShader: `attribute vec3 aOff; attribute float aEnd; uniform float uTime; uniform vec3 uCam; varying float vA;
        void main(){ vec3 box = vec3(90.0, 50.0, 90.0);
          vec3 p = mod(aOff - vec3(uTime*2.0, uTime*28.0, uTime*1.0) - uCam, box) - box*0.5 + uCam;
          p += vec3(-0.07, 0.9, -0.035) * aEnd; vA = aEnd;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: `uniform float uOpacity; varying float vA; void main(){ gl_FragColor = vec4(0.75,0.8,0.88, uOpacity * (0.25 + vA*0.5)); }`,
    }));
    this.rain.frustumCulled = false; this.rain.visible = false; scene.add(this.rain);

    scene.fog = new THREE.FogExp2(0xb7c4cf, 0.0011);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envSky = new Sky(); this.envSky.scale.setScalar(1000); this.envScene.add(this.envSky);
    const groundEnv = new THREE.Mesh(new THREE.CircleGeometry(900, 16), new THREE.MeshBasicMaterial({ color: 0x3a3c40 }));
    groundEnv.rotation.x = -Math.PI / 2; groundEnv.position.y = -20; this.envScene.add(groundEnv); this.envGround = groundEnv;
    this.envRT = null; this.envTimer = 0;

    this.weather = 'clear'; this.wet = 0; this.rainAmt = 0; this.fogAmt = 0; this.cloudAmt = 0.35;
    this.flash = 0; this.night = 0; this.sunDir = new THREE.Vector3(0, 1, 0);
    this.onThunder = null;
  }

  applyShadowQuality(Q) {
    this.Q = Q;
    const s = this.sun;
    s.castShadow = Q.shadows > 0;
    if (!s.castShadow) return;
    if (s.shadow.map && s.shadow.mapSize.x !== Q.shadows) { s.shadow.map.dispose(); s.shadow.map = null; }
    s.shadow.mapSize.set(Q.shadows, Q.shadows);
    const e = Q.shadowExtent;
    Object.assign(s.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 10, far: 1400 });
    s.shadow.camera.updateProjectionMatrix();
    s.shadow.bias = -0.0004; s.shadow.normalBias = Q.shadows >= 4096 ? 0.04 : 0.08;
    s.shadow.radius = 2;
  }

  setWeather(w) { this.weather = w; }

  update(dayFrac, dt, focus, camera, time) {
    // targets by weather
    const W = this.weather;
    const tRain = W === 'rain' ? 1 : 0, tFog = W === 'fog' ? 1 : 0, tCloud = W === 'rain' ? 0.85 : W === 'cloudy' ? 0.68 : W === 'fog' ? 0.6 : 0.35;
    const k = 1 - Math.exp(-dt * 0.25);
    this.rainAmt += (tRain - this.rainAmt) * k; this.fogAmt += (tFog - this.fogAmt) * k; this.cloudAmt += (tCloud - this.cloudAmt) * k;
    this.wet += ((tRain > 0 ? 1 : 0) - this.wet) * (tRain > 0 ? k : k * 0.35);

    // sun path
    const ang = (dayFrac - 0.25) * Math.PI * 2;
    const elev = Math.sin(ang) * 1.13; // radians-ish, peak ~65deg
    const az = dayFrac * Math.PI * 2 + 0.6;
    this.sunDir.set(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)).normalize();
    const sunUp = THREE.MathUtils.clamp(this.sunDir.y / 0.12 + 0.15, 0, 1);
    const night = 1 - THREE.MathUtils.smoothstep(this.sunDir.y, -0.12, 0.06);
    this.night = night;
    const overcast = Math.max(this.cloudAmt - 0.35, 0) / 0.5;

    this.skyU.sunPosition.value.copy(this.sunDir).multiplyScalar(1000);
    this.skyU.turbidity.value = 2.5 + overcast * 8 + this.fogAmt * 6;
    this.skyU.rayleigh.value = 1.2 + (1 - sunUp) * 1.5 - overcast * 0.8;
    this.envSky.material.uniforms.sunPosition.value.copy(this.skyU.sunPosition.value);
    this.envSky.material.uniforms.turbidity.value = this.skyU.turbidity.value;
    this.envSky.material.uniforms.rayleigh.value = this.skyU.rayleigh.value;

    // sun / moon light
    const lowSun = 1 - THREE.MathUtils.smoothstep(this.sunDir.y, 0.0, 0.35);
    const dim = 1 - overcast * 0.65 - this.fogAmt * 0.3;
    const lightDir = this.sunDir.y > -0.05 ? this.sunDir : this._moonDir();
    if (this.sunDir.y > -0.05) {
      this.sun.color.setRGB(1, 0.92 - lowSun * 0.35, 0.82 - lowSun * 0.55);
      this.sun.intensity = 3.2 * sunUp * dim;
    } else {
      this.sun.color.setRGB(0.55, 0.65, 0.95);
      this.sun.intensity = 0.22 * night * (1 - overcast * 0.7);
    }
    // shadow camera follows focus, snapped to texels
    const ext = this.Q.shadowExtent || 150;
    const texel = (ext * 2) / (this.Q.shadows || 1024);
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + lightDir.x * 600, Math.max(30, lightDir.y * 600), fz + lightDir.z * 600);
    this.sun.target.updateMatrixWorld();

    // hemisphere / ambient
    const hemiDay = (0.75 * dim + 0.1) * sunUp;
    this.hemi.intensity = hemiDay + night * 0.12 + 0.05 + this.flash * 4;
    this.hemi.color.setRGB(0.72 - night * 0.45, 0.82 - night * 0.5, 1 - night * 0.55);
    this.hemi.groundColor.setRGB(0.36 + night * 0.1, 0.33, 0.3 - night * 0.1);
    this.ambient.intensity = night * 0.08;
    this.ambient.color.setRGB(0.55, 0.42, 0.3);

    // fog
    const day = new THREE.Color(0.7, 0.78, 0.86), dusk = new THREE.Color(0.85, 0.58, 0.42), nite = new THREE.Color(0.035, 0.045, 0.07), grey = new THREE.Color(0.48, 0.5, 0.53);
    tmpC.copy(day).lerp(dusk, lowSun * (1 - night)).lerp(nite, night).lerp(grey.clone().multiplyScalar(1 - night * 0.85), Math.max(overcast, this.fogAmt) * 0.85);
    this.scene.fog.color.copy(tmpC);
    const base = this.Q.fogDensity;
    this.scene.fog.density = base * (1 + this.rainAmt * 1.4 + this.fogAmt * 6 + night * 0.2);

    // stars & moon
    this.stars.material.opacity = night * (1 - overcast * 0.9);
    this.stars.position.copy(camera.position);
    const md = this._moonDir();
    this.moon.position.copy(camera.position).addScaledVector(md, 12000);
    this.moon.visible = night > 0.05;
    this.moon.material.color.setScalar(0.9 * night);

    // clouds
    const cu = this.clouds.material.uniforms;
    cu.uTime.value = time; cu.uCover.value = this.cloudAmt;
    const sc = this.sun.color;
    cu.uSun.value.setRGB(sc.r, sc.g, sc.b).multiplyScalar(0.25 + sunUp * 0.85 * dim).lerp(new THREE.Color(0.06, 0.07, 0.1), night);
    cu.uDark.value.copy(cu.uSun.value).multiplyScalar(0.45);
    this.clouds.position.x = camera.position.x; this.clouds.position.z = camera.position.z;

    // rain
    this.rain.visible = this.rainAmt > 0.02;
    this.rain.material.uniforms.uTime.value = time;
    this.rain.material.uniforms.uCam.value.copy(camera.position);
    this.rain.material.uniforms.uOpacity.value = this.rainAmt * 0.6;
    // lightning
    this.flash = Math.max(0, this.flash - dt * 3);
    if (this.rainAmt > 0.7 && Math.random() < dt * 0.05) { this.flash = 1; if (this.onThunder) this.onThunder(); }

    // exposure
    this.renderer.toneMappingExposure = this.Q.exposure * (1 + night * 0.15) * (1 - overcast * 0.08);
    this.nightDome.material.uniforms.uNight.value = Math.min(0.97, night * 1.05);
    this.nightDome.material.uniforms.uFog.value.copy(this.scene.fog.color);
    this.nightDome.position.copy(camera.position);

    // environment map refresh
    this.envTimer -= dt;
    if (this.envTimer <= 0 && this.Q.envMap) {
      this.envTimer = this.Q.envRefresh;
      this.envGround.material.color.setRGB(0.22, 0.22, 0.24).multiplyScalar(1 - night * 0.85);
      const old = this.envRT;
      this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 2000);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = (0.12 + 0.88 * (1 - night)) * (1 - overcast * 0.3);
      if (old) old.dispose();
    }
    return night;
  }

  _moonDir() { return new THREE.Vector3(-this.sunDir.x, Math.max(0.25, -this.sunDir.y), -this.sunDir.z).normalize(); }
}
