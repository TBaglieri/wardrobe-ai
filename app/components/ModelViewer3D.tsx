"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Robust Three.js GLB/GLTF viewer used for completed Tripo 3D models.
 *
 * Why this exists: the old `<model-viewer>` web component reported "loaded" from
 * the mere presence of a URL and gave no real load/error signal, so a model that
 * failed to fetch (CORS / wrong URL) left an empty black viewer with a false
 * "loaded" caption. This component actually loads the model, lights it (a GLB
 * with no lights renders black/invisible), auto-centers + scales it, fits the
 * camera to its bounds, and reports real status so the UI can show the truth.
 *
 * `interactive` = orbit controls (main viewer). `interactive={false}` = a small
 * static preview (Job Details mini preview) with no controls.
 */
export type ModelViewerStatus = "idle" | "loading" | "loaded" | "error" | "unsupported";

const SUPPORTED_EXT = ["glb", "gltf"];

function extOf(url: string): string {
  const clean = url.split("?")[0].split("#")[0].toLowerCase();
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot + 1) : "";
}

export default function ModelViewer3D({
  src,
  interactive = true,
  autoRotate = false,
  className,
  onStatusChange,
}: {
  src: string;
  interactive?: boolean;
  autoRotate?: boolean;
  className?: string;
  onStatusChange?: (status: ModelViewerStatus) => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ModelViewerStatus>("idle");

  useEffect(() => {
    onStatusChange?.(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    if (!src) {
      setStatus("idle");
      return;
    }
    const ext = extOf(src);
    // Tripo GLBs are .glb (possibly with a signed query string). Allow data: and
    // extension-less signed URLs (we still try GLTFLoader). Reject clearly wrong
    // types like images so we show an honest "unsupported" instead of black.
    if (ext && !SUPPORTED_EXT.includes(ext) && !src.startsWith("data:")) {
      if (["png", "jpg", "jpeg", "webp", "gif", "obj", "fbx", "stl"].includes(ext)) {
        setStatus("unsupported");
        return;
      }
    }

    let disposed = false;
    let frame = 0;
    let cleanupResize: (() => void) | null = null;
    // Loosely typed because three is dynamically imported.
    let renderer: any = null;
    let controls: any = null;

    setStatus("loading");

    (async () => {
      const THREE = await import("three");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      const OrbitControlsMod = interactive
        ? await import("three/examples/jsm/controls/OrbitControls.js")
        : null;
      if (disposed || !mountRef.current) return;

      const el = mountRef.current;
      const width = el.clientWidth || 480;
      const height = el.clientHeight || 480;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 5000);
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);

      // Lighting — without this a PBR GLB renders black/invisible.
      scene.add(new THREE.AmbientLight(0xffffff, 0.85));
      scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.1));
      const key = new THREE.DirectionalLight(0xffffff, 1.3);
      key.position.set(3, 5, 4);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0xffffff, 0.55);
      fill.position.set(-4, 2, -3);
      scene.add(fill);

      if (interactive && OrbitControlsMod) {
        controls = new OrbitControlsMod.OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.enablePan = false;
      }

      const loader = new GLTFLoader();
      loader.load(
        src,
        (gltf: any) => {
          if (disposed) return;
          const model = gltf.scene || gltf.scenes?.[0];
          if (!model) {
            setStatus("error");
            return;
          }

          // Center + scale + fit camera to the model's bounding box.
          const box = new THREE.Box3().setFromObject(model);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          model.position.sub(center); // center at origin
          scene.add(model);

          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const fitDist = maxDim / 2 / Math.tan((camera.fov * Math.PI) / 180 / 2);
          const dist = fitDist * 1.5;
          camera.position.set(dist * 0.25, size.y * 0.12, dist);
          camera.near = dist / 100;
          camera.far = dist * 100;
          camera.updateProjectionMatrix();
          if (controls) {
            controls.target.set(0, 0, 0);
            controls.minDistance = dist * 0.4;
            controls.maxDistance = dist * 4;
            controls.update();
          } else {
            camera.lookAt(0, 0, 0);
          }

          setStatus("loaded");

          if (process.env.NODE_ENV !== "production") {
            console.log("[ModelViewer3D] loaded", {
              src: src.split("?")[0],
              ext: extOf(src) || "(none)",
              loader: "GLTFLoader",
              bbox: { x: +size.x.toFixed(3), y: +size.y.toFixed(3), z: +size.z.toFixed(3) },
              cameraDist: +dist.toFixed(3),
              interactive,
            });
          }
        },
        undefined,
        (error: unknown) => {
          if (disposed) return;
          console.error("[ModelViewer3D] failed to load model", src.split("?")[0], error);
          setStatus("error");
        }
      );

      const animate = () => {
        frame = requestAnimationFrame(animate);
        if (controls) controls.update();
        renderer.render(scene, camera);
      };
      animate();

      const onResize = () => {
        if (!mountRef.current) return;
        const w = mountRef.current.clientWidth;
        const h = mountRef.current.clientHeight;
        if (w && h) {
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        }
      };
      window.addEventListener("resize", onResize);
      cleanupResize = () => window.removeEventListener("resize", onResize);

      // Static preview: render once more after a tick, no need to spin.
      if (!interactive && !autoRotate) {
        // keep the rAF loop (cheap) so the first textured frame always paints
      }
    })();

    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      cleanupResize?.();
      try {
        controls?.dispose?.();
      } catch {
        /* ignore */
      }
      try {
        if (renderer) {
          renderer.dispose?.();
          const dom = renderer.domElement;
          if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
        }
      } catch {
        /* ignore */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, interactive, autoRotate]);

  return (
    <div className={className} style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={mountRef} style={{ width: "100%", height: "100%" }} />
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-xs font-black text-white/70">
          Loading generated 3D model…
        </div>
      )}
      {status === "error" && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-xs font-black text-white/70">
          3D model could not be loaded. Check the model URL or file format.
        </div>
      )}
      {status === "unsupported" && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-xs font-black text-white/70">
          3D model format is not supported by the viewer.
        </div>
      )}
    </div>
  );
}
