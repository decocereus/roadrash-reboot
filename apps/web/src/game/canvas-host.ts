import * as THREE from "three";

export interface CanvasHostHooks {
  readonly onResize: () => void;
  readonly onContextLost: (event: Event) => void;
  readonly onContextRestored: () => void;
}

export const createWebGLRenderer = (
  canvas: HTMLCanvasElement
): THREE.WebGLRenderer => {
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    canvas,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.info.autoReset = false;
  return renderer;
};

export const mountCanvasHost = (
  canvas: HTMLCanvasElement,
  hooks: CanvasHostHooks
): (() => void) => {
  const observer = new ResizeObserver(hooks.onResize);
  observer.observe(canvas);
  canvas.addEventListener("webglcontextlost", hooks.onContextLost);
  canvas.addEventListener("webglcontextrestored", hooks.onContextRestored);
  hooks.onResize();
  return () => {
    observer.disconnect();
    canvas.removeEventListener("webglcontextlost", hooks.onContextLost);
    canvas.removeEventListener("webglcontextrestored", hooks.onContextRestored);
  };
};
