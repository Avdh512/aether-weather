/* MapLibre GL globe: satellite base, NASA GIBS true colour, RainViewer radar,
   wind-speed heat image, and the AI forecast field image. (Animated wind
   particles live in windmap.js on a DOM canvas above the map.) */

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MERCATOR_COORDS } from './color.js';

const TRANSPARENT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export const ESRI_SAT =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const ESRI_LABELS =
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

const INITIAL_VIEW = { center: [12, 20], zoom: 1.42 };

export function createGlobe(container, { onLoad, onError } = {}) {
  const style = {
    version: 8,
    projection: { type: 'globe' },
    sky: {
      'sky-color': '#e1e9f1',
      'sky-horizon-blend': 0.55,
      'horizon-color': '#9dc0e2',
      'horizon-fog-blend': 0.72,
      'fog-color': '#f2efe7',
      'fog-ground-blend': 0.96,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4.5, 0.62, 8, 0.06],
    },
    sources: {
      sat: {
        type: 'raster',
        tiles: [ESRI_SAT],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Esri, Maxar, Earthstar Geographics',
      },
      truecolor: { type: 'raster', tiles: [TRANSPARENT], tileSize: 256, maxzoom: 9 },
      radar: { type: 'raster', tiles: [TRANSPARENT], tileSize: 256, maxzoom: 7 },
      imerg: { type: 'raster', tiles: [TRANSPARENT], tileSize: 256, maxzoom: 6 },
      windheat: { type: 'image', url: TRANSPARENT, coordinates: MERCATOR_COORDS },
      ai: { type: 'image', url: TRANSPARENT, coordinates: MERCATOR_COORDS },
      labels: {
        type: 'raster',
        tiles: [ESRI_LABELS],
        tileSize: 256,
        maxzoom: 13,
        attribution: 'Esri',
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#f2efe7' } },
      {
        id: 'sat',
        type: 'raster',
        source: 'sat',
        paint: { 'raster-opacity': 1, 'raster-fade-duration': 220, 'raster-resampling': 'linear' },
      },
      {
        id: 'truecolor',
        type: 'raster',
        source: 'truecolor',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.88, 'raster-fade-duration': 260, 'raster-resampling': 'linear' },
      },
      {
        id: 'imerg',
        type: 'raster',
        source: 'imerg',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 200, 'raster-resampling': 'linear' },
      },
      {
        id: 'radar',
        type: 'raster',
        source: 'radar',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.8, 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
      },
      {
        id: 'wind-heat',
        type: 'raster',
        source: 'windheat',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.96, 'raster-fade-duration': 180, 'raster-resampling': 'linear' },
      },
      {
        id: 'ai',
        type: 'raster',
        source: 'ai',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': 0.94, 'raster-fade-duration': 180, 'raster-resampling': 'linear' },
      },
      {
        id: 'labels',
        type: 'raster',
        source: 'labels',
        paint: {
          'raster-opacity': ['interpolate', ['linear'], ['zoom'], 2.1, 0, 3.4, 0.85],
          'raster-fade-duration': 200,
        },
      },
    ],
  };

  let map;
  try {
    map = new maplibregl.Map({
      container,
      style,
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      minZoom: 0.55,
      maxZoom: 10,
      attributionControl: false,
      renderWorldCopies: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      fadeDuration: 120,
      pixelRatio: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
    });
  } catch (err) {
    onError?.(err);
    throw err;
  }

  map.touchZoomRotate.disableRotation();
  map.keyboard.disable();

  const state = {
    mode: 'earth',
    radarAvailable: false,
    imergAvailable: false,
    tween: null,
    ready: false,
    userZoomed: false,
    baseZoom: INITIAL_VIEW.zoom,
    pinMarker: null,
  };

  /* Frame the globe in the free area left of the probe panel / above the dock. */
  function frame() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    const mobile = w <= 860;
    const padR = mobile ? 0 : Math.min(420, w * 0.3);
    const padT = mobile ? 56 : 0;
    const padB = mobile ? Math.min(372, h * 0.46) : 92;
    const freeW = Math.max(120, w - padR);
    const freeH = Math.max(120, h - padT - padB);
    const diameter = Math.min(freeW * 0.8, freeH * 0.84);
    const zoom = Math.max(0.55, Math.min(2.85, Math.log2((diameter * Math.PI) / 512)));
    state.baseZoom = zoom;
    map.setPadding({ top: padT, right: padR, bottom: padB, left: 0 });
    map.jumpTo({ zoom });
    return zoom;
  }

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.ready) return;
      frame();
      if (!state.userZoomed) map.jumpTo({ zoom: state.baseZoom });
    }, 140);
  });

  map.on('load', () => {
    state.ready = true;
    frame();
    onLoad?.();
  });
  map.on('wheel', () => {
    state.userZoomed = true;
  });
  map.on('zoomstart', (e) => {
    if (e.originalEvent) state.userZoomed = true;
  });
  map.on('error', (e) => {
    // tile 404s etc. are noisy; only surface real init failures
    if (e?.error?.message && /webgl|context/i.test(e.error.message)) onError?.(e.error);
  });

  const setVis = (id, visible) => {
    if (!map.getLayer(id)) return;
    map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  };

  function tweenSatOpacity(to, dur = 320) {
    const from = Number(map.getPaintProperty('sat', 'raster-opacity') ?? 1);
    if (Math.abs(from - to) < 0.005) return;
    cancelAnimationFrame(state.tween);
    const t0 = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      map.setPaintProperty('sat', 'raster-opacity', from + (to - from) * e);
      if (k < 1) state.tween = requestAnimationFrame(tick);
    };
    state.tween = requestAnimationFrame(tick);
  }

  function applyMode(mode) {
    state.mode = mode;
    if (!state.ready) return;
    const ai = mode.startsWith('ai-');
    const windObs = mode === 'wind';
    setVis('truecolor', mode === 'truecolor');
    const showRadar = mode === 'radar' && state.radarAvailable;
    const showImerg = mode === 'radar' && !state.radarAvailable && state.imergAvailable;
    setVis('radar', showRadar);
    setVis('imerg', showImerg);
    setVis('wind-heat', windObs);
    setVis('ai', ai);
    setVis('sat', mode !== 'truecolor');
    setVis('labels', !ai);
    tweenSatOpacity(ai ? 0.3 : windObs ? 0.42 : 1);
    map.triggerRepaint();
  }

  return {
    map,
    ready: () => state.ready,
    refit() {
      state.userZoomed = false;
      return frame();
    },
    applyMode,
    setTrueColor(urlTemplate) {
      const src = map.getSource('truecolor');
      if (src) src.setTiles([urlTemplate]);
    },
    setRadar(urlTemplate) {
      const was = state.radarAvailable;
      state.radarAvailable = true;
      const src = map.getSource('radar');
      if (src) src.setTiles([urlTemplate]);
      if (!was && state.mode === 'radar') applyMode('radar');
    },
    setImerg(urlTemplate) {
      const was = state.imergAvailable;
      state.imergAvailable = true;
      const src = map.getSource('imerg');
      if (src) src.setTiles([urlTemplate]);
      if (!was && state.mode === 'radar' && !state.radarAvailable) applyMode('radar');
    },
    setWindHeat(url) {
      const src = map.getSource('windheat');
      if (src?.updateImage) src.updateImage({ url, coordinates: MERCATOR_COORDS });
    },
    setAiImage(url) {
      const src = map.getSource('ai');
      if (src?.updateImage) src.updateImage({ url, coordinates: MERCATOR_COORDS });
    },
    setPin(lon, lat) {
      if (state.pinMarker) {
        state.pinMarker.remove();
        state.pinMarker = null;
      }
      if (lon == null || lat == null) return;
      const node = document.createElement('div');
      node.className = 'pin';
      node.setAttribute('aria-hidden', 'true');
      node.innerHTML = '<span class="pin__pulse"></span><span class="pin__ring"></span><span class="pin__dot"></span>';
      state.pinMarker = new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat([lon, lat]).addTo(map);
    },
    flyTo(lon, lat, zoom = 3.6) {
      map.flyTo({ center: [lon, lat], zoom, speed: 1.05, curve: 1.42, essential: true });
    },
    resize() {
      map.resize();
    },
  };
}
