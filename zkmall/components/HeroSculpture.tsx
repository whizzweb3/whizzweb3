"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Procedural sculpture: a matte chocolate ceramic plinth (the signature), a vertical ceramic ring
 * (the relay gate) and a translucent peach glass capsule (the sealed intent) passing through it,
 * resting against a small ceramic sphere (settlement). Pure three.js, no external assets.
 */
export function HeroSculpture() {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const THREE = await import("three");
      const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
      const { RoundedBoxGeometry } = await import("three/examples/jsm/geometries/RoundedBoxGeometry.js");
      const el = host.current;
      if (!el || disposed) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      } catch { return; } // WebGL unavailable: static fallback stays visible
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      camera.position.set(5.2, 3.4, 7.6);
      camera.lookAt(0, 0.9, 0);

      const ceramic = new THREE.MeshPhysicalMaterial({ color: 0x382219, roughness: 0.62, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.5 });
      const glass = new THREE.MeshPhysicalMaterial({
        color: 0xf4b99e, roughness: 0.12, metalness: 0, transmission: 1, thickness: 1.4, ior: 1.45,
        attenuationColor: new THREE.Color(0xe98f68), attenuationDistance: 1.8, clearcoat: 1, clearcoatRoughness: 0.08,
      });

      const group = new THREE.Group();
      scene.add(group);
      const plinth = new THREE.Mesh(new RoundedBoxGeometry(4.2, 0.42, 1.7, 6, 0.16), ceramic);
      plinth.position.y = 0.21;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.2, 48, 160), ceramic);
      ring.position.set(0.2, 1.62, 0);
      ring.rotation.y = Math.PI / 2;
      const capsule = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.9, 16, 48), glass);
      capsule.rotation.z = Math.PI / 2;
      capsule.position.set(0.15, 1.62, 0);
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 64, 64), ceramic);
      orb.position.set(1.7, 0.76, 0.2);
      const seal = new THREE.Mesh(new RoundedBoxGeometry(0.6, 0.6, 0.6, 4, 0.1), ceramic);
      seal.position.set(-1.55, 0.72, -0.15);
      seal.rotation.y = 0.5;
      for (const m of [plinth, ring, capsule, orb, seal]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }

      const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: 0.11 }));
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);
      scene.add(new THREE.HemisphereLight(0xffffff, 0xf8f2ed, 1.1));
      const key = new THREE.DirectionalLight(0xffffff, 2.2);
      key.position.set(4, 8, 5);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.radius = 8;
      key.shadow.camera.left = -5; key.shadow.camera.right = 5; key.shadow.camera.top = 5; key.shadow.camera.bottom = -5;
      scene.add(key);

      const resize = () => {
        const { clientWidth: w, clientHeight: h } = el;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      let raf = 0;
      const t0 = performance.now();
      const tick = () => {
        const t = (performance.now() - t0) / 1000;
        group.rotation.y = -0.5 + Math.sin(t * 0.18) * 0.38;
        capsule.position.x = 0.15 + Math.sin(t * 0.6) * 0.32;
        renderer.render(scene, camera);
        raf = requestAnimationFrame(tick);
      };
      if (reduce) { group.rotation.y = -0.5; renderer.render(scene, camera); } else tick();
      setReady(true);
      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        renderer.dispose();
        pmrem.dispose();
        renderer.domElement.remove();
      };
    })();
    return () => { disposed = true; cleanup(); };
  }, []);

  return (
    <div className="sculpture" aria-hidden="true">
      <div className={`sculpture-fallback ${ready ? "hidden" : ""}`}>
        <div className="fb-ring" /><div className="fb-capsule" /><div className="fb-plinth" />
      </div>
      <div ref={host} className="sculpture-canvas" />
    </div>
  );
}
