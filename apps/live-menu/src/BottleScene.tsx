import { Canvas, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo } from 'react';
import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

function Controls() {
  const { camera, gl, invalidate } = useThree();
  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    const change = () => invalidate();
    controls.enablePan = false;
    controls.minDistance = 2.5;
    controls.maxDistance = 6;
    controls.target.set(0, 0, 0);
    controls.addEventListener('change', change);
    controls.update();
    return () => {
      controls.removeEventListener('change', change);
      controls.dispose();
    };
  }, [camera, gl, invalidate]);
  return null;
}
function Bottle({ url }: { url: string }) {
  const gltf = useLoader(GLTFLoader, url);
  const model = useMemo(() => {
    const scene = gltf.scene.clone(true);
    const box = new Box3().setFromObject(scene);
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    const scale = 2.8 / Math.max(size.x, size.y, size.z);
    scene.scale.setScalar(scale);
    scene.position.copy(center.multiplyScalar(-scale));
    return scene;
  }, [gltf]);
  return <primitive object={model} />;
}
export default function BottleScene({ url }: { url: string }) {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 1.5]}
      camera={{ position: [0, 0, 4.5], fov: 42 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
      fallback={<p>3D is unavailable on this device. Switch to the photograph.</p>}
    >
      <ambientLight intensity={1.8} />
      <directionalLight position={[3, 4, 5]} intensity={3} />
      <directionalLight position={[-3, 1, -2]} intensity={1.2} />
      <Suspense fallback={null}>
        <Bottle url={url} />
      </Suspense>
      <Controls />
    </Canvas>
  );
}
