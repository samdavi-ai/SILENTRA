import { useRef, useImperativeHandle, forwardRef } from 'react';
import { useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { DEFAULT_ISOMETRIC_CAMERA } from '../../../utils/coordinateTransform3D';

export interface CameraControlsHandle {
  resetCamera: () => void;
  fitEntireFloor: () => void;
  setTopDownView: () => void;
  setIsometricView: () => void;
  setPresetView: (pos: [number, number, number], target: [number, number, number]) => void;
}

export const CameraControls3D = forwardRef<CameraControlsHandle>((_props, ref) => {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();

  useImperativeHandle(ref, () => ({
    resetCamera: () => {
      if (!controlsRef.current) return;
      controlsRef.current.target.set(0, 0, 0);
      camera.position.set(...DEFAULT_ISOMETRIC_CAMERA.position);
      camera.lookAt(0, 0, 0);
      controlsRef.current.update();
    },

    fitEntireFloor: () => {
      if (!controlsRef.current) return;
      controlsRef.current.target.set(0, 0, 0);
      camera.position.set(30, 27, 30);
      camera.lookAt(0, 0, 0);
      controlsRef.current.update();
    },

    setTopDownView: () => {
      if (!controlsRef.current) return;
      controlsRef.current.target.set(0, 0, 0);
      camera.position.set(0, 42, 0.001); // slight offset to avoid singular gimbal lock
      camera.lookAt(0, 0, 0);
      controlsRef.current.update();
    },

    setIsometricView: () => {
      if (!controlsRef.current) return;
      controlsRef.current.target.set(0, 0, 0);
      camera.position.set(...DEFAULT_ISOMETRIC_CAMERA.position);
      camera.lookAt(0, 0, 0);
      controlsRef.current.update();
    },

    setPresetView: (pos: [number, number, number], target: [number, number, number]) => {
      if (!controlsRef.current) return;
      controlsRef.current.target.set(...target);
      camera.position.set(...pos);
      camera.lookAt(...target);
      controlsRef.current.update();
    },
  }));

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={DEFAULT_ISOMETRIC_CAMERA.minDistance}
      maxDistance={DEFAULT_ISOMETRIC_CAMERA.maxDistance}
      minPolarAngle={DEFAULT_ISOMETRIC_CAMERA.minPolarAngle}
      maxPolarAngle={DEFAULT_ISOMETRIC_CAMERA.maxPolarAngle}
      target={new THREE.Vector3(0, 0, 0)}
    />
  );
});

CameraControls3D.displayName = 'CameraControls3D';
