"use client";

import { Canvas } from "@react-three/fiber";
import { OrbitControls, Sky, Box, Cylinder, Plane, TransformControls } from "@react-three/drei";
import { useMemo, useState, useEffect, useRef } from "react";
import * as THREE from "three";
import type { TransformControls as TransformControlsImpl } from "three-stdlib";

import type {
  NearShadingSceneConfiguration,
  NearShadingPvField,
  SceneObstacle,
} from "./shading";
import {
  calculateDualAxisOperatingOrientation,
  calculateSingleAxisOperatingOrientation,
  type PlantConfiguration,
} from "./plant";
import type { ProjectLocation } from "./climate-types";
import { terrainElevationAt, type SceneTerrain } from "./terrain";

/**
 * `dragging-changed` é evento real do TransformControls e a tipagem do
 * three-stdlib não o declara: a classe estende `Object3D` sem mapa de eventos
 * próprio, então `addEventListener` só aceita `keyof Object3DEventMap`. É
 * lacuna da biblioteca, não do app.
 *
 * A asserção fica confinada a este par de funções, com a forma do evento
 * escrita, em vez de espalhar `as any` pelo componente e perder o tipo do
 * `event.value` junto.
 */
type DraggingChangedEvent = { value: boolean };

type DraggingEmitter = {
  addEventListener: (type: "dragging-changed", listener: (event: DraggingChangedEvent) => void) => void;
  removeEventListener: (type: "dragging-changed", listener: (event: DraggingChangedEvent) => void) => void;
};

const asDraggingEmitter = (controls: TransformControlsImpl): DraggingEmitter =>
  controls as unknown as DraggingEmitter;

type Scene3DProps = {
  scene: NearShadingSceneConfiguration;
  plantConfiguration?: PlantConfiguration;
  location?: ProjectLocation;
  solar: {
    elevationDeg: number;
    azimuthDeg: number;
  };
  onObstacleMove?: (id: string, x: number, y: number) => void;
  onFieldMove?: (id: string, eastM: number, northM: number) => void;
  onInverterMove?: (x: number, y: number) => void;
  selectedItemId?: string | null;
  onSelectItem?: (id: string | null) => void;
};

function degToRad(degrees: number) {
  return degrees * (Math.PI / 180);
}

function previewFieldOrientation(
  field: NearShadingPvField,
  plant: PlantConfiguration | undefined,
  solar: { elevationDeg: number; azimuthDeg: number },
) {
  const subarray = plant?.subarrays.find(
    (candidate) => candidate.id === field.subarrayId,
  );
  if (!subarray || subarray.orientation.kind === "fixed") return field;
  const zenithDeg = 90 - solar.elevationDeg;
  const orientation =
    subarray.orientation.kind === "single-axis"
      ? calculateSingleAxisOperatingOrientation(
          zenithDeg,
          solar.azimuthDeg,
          0,
          subarray.orientation,
        )
      : calculateDualAxisOperatingOrientation(
          zenithDeg,
          solar.azimuthDeg,
          0,
          subarray.orientation,
        );
  return orientation
      ? {
        ...field,
        tiltDeg: orientation.surfaceTiltDeg,
        azimuthDeg: orientation.surfaceAzimuthDeg,
        lowerEdgeHeightM: Math.max(
          0.05,
          field.centerHeightM -
            (field.moduleHeightM *
              Math.sin(degToRad(orientation.surfaceTiltDeg))) /
              2,
        ),
      }
    : field;
}


function Field3D({
  field,
  terrain,
  isSelected,
  onSelect,
  onMove,
  setOrbitEnabled
}: {
  field: NearShadingPvField;
  terrain: SceneTerrain;
  isSelected: boolean;
  onSelect: () => void;
  onMove: (eastM: number, northM: number) => void;
  setOrbitEnabled: (v: boolean) => void;
}) {
  const transformRef = useRef<TransformControlsImpl>(null);
  const groupRef = useRef<THREE.Group>(null);
  
  useEffect(() => {
    if (transformRef.current) {
      const controls = transformRef.current;
      const callback = (event: DraggingChangedEvent) =>
        setOrbitEnabled(!event.value);
      const emitter = asDraggingEmitter(controls);
      emitter.addEventListener("dragging-changed", callback);
      return () => emitter.removeEventListener("dragging-changed", callback);
    }
  }, [setOrbitEnabled, isSelected]);

  const handleDragEnd = () => {
    if (groupRef.current) {
      const dx = groupRef.current.position.x;
      const dz = groupRef.current.position.z;
      // Z in threejs is -North
      onMove(field.originEastM + dx, field.originNorthM - dz);
      // reset local offset because parent will re-render with new origin
      groupRef.current.position.set(0, 0, 0);
    }
  };

  const content = (
    <group ref={groupRef} onClick={(e) => { e.stopPropagation(); onSelect(); }}>
      {Array.from({ length: field.rows }).map((_, rowIndex) => {
        const geom = {
          widthM: field.moduleWidthM,
          heightM: field.moduleHeightM,
        };
        const azimuthRad = degToRad(-field.azimuthDeg);
        const tiltRad = degToRad(field.tiltDeg);
        const facingDirX = Math.sin(degToRad(field.azimuthDeg));
        const facingDirY = Math.cos(degToRad(field.azimuthDeg)); 
        const rowOffset = ((field.rows - 1) / 2 - rowIndex) * field.rowPitchM;
        const rowCenterEnuX = field.originEastM + facingDirX * rowOffset;
        const rowCenterEnuY = field.originNorthM + facingDirY * rowOffset;
        
        const cx = rowCenterEnuX;
        const terrainElevation = terrainElevationAt(terrain, rowCenterEnuX, rowCenterEnuY) ?? 0;
        const cy = terrainElevation + field.lowerEdgeHeightM + (Math.sin(tiltRad) * geom.heightM) / 2;
        const cz = -rowCenterEnuY;
        
        const moduleWidth = geom.widthM;
        const moduleHeight = geom.heightM;
        const moduleGap = field.moduleGapM;
        const totalWidth = field.modulesPerRow * moduleWidth + Math.max(0, field.modulesPerRow - 1) * moduleGap;
        const modulePositions: [number, number, number][] = [];
        for (let i = 0; i < field.modulesPerRow; i++) {
          const localX = -totalWidth / 2 + (moduleWidth / 2) + i * (moduleWidth + moduleGap);
          modulePositions.push([localX, 0, 0]);
        }

        return (
          <group
            key={`${field.subarrayId}-row-${rowIndex}`}
            position={[cx, cy, cz]}
            rotation={[tiltRad, azimuthRad, 0]}
          >
            {modulePositions.map((pos, idx) => (
              <Box
                key={`mod-${idx}`}
                receiveShadow
                castShadow
                args={[moduleWidth, 0.05, moduleHeight]}
                position={pos}
              >
                <meshStandardMaterial color={isSelected ? "#3b82f6" : "#1e3a8a"} roughness={0.2} metalness={0.8} />
                <lineSegments>
                  <edgesGeometry attach="geometry" args={[new THREE.BoxGeometry(moduleWidth, 0.051, moduleHeight)]} />
                  <lineBasicMaterial attach="material" color={isSelected ? "#60a5fa" : "#d1d5db"} linewidth={2} />
                </lineSegments>
              </Box>
            ))}
          </group>
        );
      })}
    </group>
  );

  return isSelected ? (
    <TransformControls
      ref={transformRef}
      mode="translate"
      showY={false}
      onMouseUp={handleDragEnd}
    >
      {content}
    </TransformControls>
  ) : content;
}

export default function Scene3D({ scene, plantConfiguration, solar, onObstacleMove, onInverterMove, onFieldMove, selectedItemId, onSelectItem }: Scene3DProps) {
  const isNight = solar.elevationDeg <= 0;
  const [orbitEnabled, setOrbitEnabled] = useState(true);

  const sunPosition = useMemo(() => {
    if (isNight) return [0, -100, 0];
    const r = 100;
    const phi = degToRad(90 - solar.elevationDeg); 
    
    // ENU to Three.js conversion
    // Azimuth 0 = North (ENU +Y). Azimuth 90 = East (ENU +X).
    // Three.js: +X is East, +Y is Up, +Z is South.
    // So North is -Z. East is +X.
    
    // Convert azimuth to standard polar angle (counterclockwise from East)
    // Azimuth 0 (North) -> 90 degrees
    // Azimuth 90 (East) -> 0 degrees
    const theta = degToRad(90 - solar.azimuthDeg);
    
    const x = r * Math.sin(phi) * Math.cos(theta); // East-West
    const y = r * Math.cos(phi);                   // Up-Down
    const z = -(r * Math.sin(phi) * Math.sin(theta)); // North-South
    
    return [x, y, z];
  }, [solar.elevationDeg, solar.azimuthDeg, isNight]);

  return (
    <div style={{ width: "100%", height: "100%", position: "relative", minHeight: "500px", borderRadius: "12px", overflow: "hidden", border: "1px solid var(--border-color)" }}>
      <Canvas shadows camera={{ position: [0, 20, 30], fov: 45 }} onPointerMissed={() => onSelectItem?.(null)}>
        <color attach="background" args={["#87CEEB"]} />
        {!isNight && <Sky sunPosition={sunPosition as [number, number, number]} turbidity={0.3} rayleigh={0.5} mieCoefficient={0.005} />}
        
        <ambientLight intensity={isNight ? 0.1 : 0.4} />
        {!isNight && (
          <directionalLight
            castShadow
            position={sunPosition as [number, number, number]}
            intensity={1.5}
            shadow-mapSize={[4096, 4096]}
            shadow-camera-left={-100}
            shadow-camera-right={100}
            shadow-camera-top={100}
            shadow-camera-bottom={-100}
            shadow-bias={-0.0005}
          />
        )}

        <Terrain3D terrain={scene.terrain} />
        
        <gridHelper args={[200, 40, "#ffffff", "#ffffff"]} position={[0, 0, 0]} material-opacity={0.1} material-transparent />

        {/* PV Field representation */}
        <group>
          {scene.pvFields.map((storedField) => {
            const field = previewFieldOrientation(storedField, plantConfiguration, solar);
            return (
              <Field3D
                key={field.id}
                field={field}
                terrain={scene.terrain}
                isSelected={selectedItemId === field.id}
                onSelect={() => onSelectItem?.(field.id)}
                onMove={(eastM, northM) => onFieldMove?.(field.id, eastM, northM)}
                setOrbitEnabled={setOrbitEnabled}
              />
            );
          })}
        </group>

        {/* Central Inverter representation */}
        <Inverter3D
          x={scene.inverterPositionM?.eastM ?? 0}
          z={-(scene.inverterPositionM?.northM ?? 0)}
          isSelected={selectedItemId === "inverter"}
          onSelect={() => onSelectItem?.("inverter")}
          onMove={(x, z) => onInverterMove?.(x, -z)}
        />

        {/* Trunk cables (from each row to the inverter) */}
        <group>
          {scene.pvFields.flatMap((storedField) => {
            const field = previewFieldOrientation(
              storedField,
              plantConfiguration,
              solar,
            );
            return Array.from({ length: field.rows }).map((_, rowIndex) => {
            const geom = { widthM: field.moduleWidthM };
            const moduleWidth = geom.widthM;
            const moduleGap = field.moduleGapM;
            const totalWidth = field.modulesPerRow * moduleWidth + Math.max(0, field.modulesPerRow - 1) * moduleGap;
            
            const facingDirX = Math.sin(degToRad(field.azimuthDeg));
            const facingDirY = Math.cos(degToRad(field.azimuthDeg)); 
            
            const rowOffset = ((field.rows - 1) / 2 - rowIndex) * field.rowPitchM;
            const rowCenterEnuX = field.originEastM + facingDirX * rowOffset;
            const rowCenterEnuY = field.originNorthM + facingDirY * rowOffset;
            
            const cx = rowCenterEnuX;
            const cz = -rowCenterEnuY;
            
            // First module local X position before rotation
            const firstModuleLocalX = -totalWidth / 2 + (moduleWidth / 2);
            
            // Apply azimuth rotation to the first module local position to get global position
            const rotAngle = degToRad(-field.azimuthDeg);
            const rotatedX = firstModuleLocalX * Math.cos(rotAngle);
            const rotatedZ = firstModuleLocalX * -Math.sin(rotAngle); // Z is inverted in ENU->ThreeJS

            const startP = new THREE.Vector3(cx + rotatedX, 0, cz + rotatedZ);
            const invX = scene.inverterPositionM?.eastM ?? 0;
            const invZ = -(scene.inverterPositionM?.northM ?? 0);
            const endP = new THREE.Vector3(invX, 0, invZ); // Inverter base
            const distance = startP.distanceTo(endP);
            const midPoint = startP.clone().lerp(endP, 0.5);

            // Angle for the cylinder to point from start to end in the XZ plane
            const angle = Math.atan2(endP.z - startP.z, endP.x - startP.x);

            return (
              <Cylinder
                key={`${field.subarrayId}-trunk-${rowIndex}`}
                args={[0.05, 0.05, distance, 8]}
                position={[midPoint.x, 0, midPoint.z]}
                rotation={[0, -angle, Math.PI / 2]}
                castShadow
              >
                <meshStandardMaterial color="#1e40af" />
              </Cylinder>
            );
            });
          })}
        </group>

        {/* Obstacles */}
        {scene.obstacles.map((obs) => {
          return (
            <Obstacle3D
              key={obs.id}
              obs={obs}
              baseElevationM={terrainElevationAt(scene.terrain, obs.xM, obs.yM) ?? 0}
              isSelected={selectedItemId === obs.id}
              onSelect={() => onSelectItem?.(obs.id)}
              onMove={(x, y) => onObstacleMove?.(obs.id, x, y)}
              setOrbitEnabled={setOrbitEnabled}
            />
          );
        })}        <OrbitControls makeDefault enabled={orbitEnabled} maxPolarAngle={Math.PI / 2 - 0.05} />
      </Canvas>
    </div>
  );
}

function Terrain3D({ terrain }: { terrain: SceneTerrain }) {
  const geometry = useMemo(() => {
    if (terrain.kind !== "triangulated") return null;
    const result = new THREE.BufferGeometry();
    const positions = new Float32Array(terrain.triangles.length * 9);
    terrain.triangles.forEach((triangle, triangleIndex) => {
      triangle.forEach((vertexIndex, cornerIndex) => {
        const vertex = terrain.vertices[vertexIndex];
        const offset = triangleIndex * 9 + cornerIndex * 3;
        positions[offset] = vertex.eastM;
        positions[offset + 1] = vertex.elevationM;
        positions[offset + 2] = -vertex.northM;
      });
    });
    result.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    result.computeVertexNormals();
    return result;
  }, [terrain]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (terrain.kind === "flat") {
    return <Plane receiveShadow args={[200, 200]} rotation={[-Math.PI / 2, 0, 0]} position={[0, terrain.elevationM - 0.01, 0]}><meshStandardMaterial color="#6a8759" roughness={1} /></Plane>;
  }
  return <mesh geometry={geometry ?? undefined} receiveShadow castShadow><meshStandardMaterial color="#6a8759" roughness={1} side={THREE.DoubleSide} /></mesh>;
}

function Inverter3D({
  x,
  z,
  isSelected,
  onSelect,
  onMove,
}: {
  x: number;
  z: number;
  isSelected: boolean;
  onSelect: () => void;
  onMove: (x: number, z: number) => void;
}) {
  type DragControls = {
    addEventListener(type: string, handler: (event: { value: boolean }) => void): void;
    removeEventListener(type: string, handler: (event: { value: boolean }) => void): void;
  };
  const transformRef = useRef<TransformControlsImpl | null>(null);

  useEffect(() => {
    if (transformRef.current) {
      const controls = transformRef.current;
      const dragControls = controls as unknown as DragControls;
      const callback = () => {
        const object = (controls as unknown as { object: THREE.Object3D }).object;
        onMove(object.position.x, object.position.z);
      };
      const handleDraggingChanged = (event: { value: boolean }) => {
        if (!event.value) {
          callback();
        }
      };
      dragControls.addEventListener("dragging-changed", handleDraggingChanged);
      return () =>
        dragControls.removeEventListener("dragging-changed", handleDraggingChanged);
    }
  }, [onMove]);

  const content = useMemo(() => {
    return (
      <Box
        receiveShadow
        castShadow
        args={[2, 2, 1]}
        position={[x, 1, z]}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <meshStandardMaterial color={isSelected ? "#d0df37" : "#374151"} roughness={0.5} />
      </Box>
    );
  }, [x, z, isSelected, onSelect]);

  if (!content) return null;

  if (isSelected) {
    return (
      <TransformControls ref={transformRef} mode="translate" showY={false}>
        {content}
      </TransformControls>
    );
  }

  return content;
}

function Obstacle3D({
  obs,
  baseElevationM,
  isSelected,
  onSelect,
  onMove,
  setOrbitEnabled,
}: {
  obs: SceneObstacle;
  baseElevationM: number;
  isSelected: boolean;
  onSelect: () => void;
  onMove: (x: number, y: number) => void;
  setOrbitEnabled: (enabled: boolean) => void;
}) {
  const meshRef = useRef<THREE.Object3D | null>(null);
  type DragControls = {
    addEventListener(type: string, handler: (event: { value: boolean }) => void): void;
    removeEventListener(type: string, handler: (event: { value: boolean }) => void): void;
  };
  const transformRef = useRef<TransformControlsImpl | null>(null);

  useEffect(() => {
    if (transformRef.current) {
      const controls = transformRef.current as unknown as DragControls;
      const callback = (event: { value: boolean }) => {
        setOrbitEnabled(!event.value);
        if (!event.value && meshRef.current) {
          // Drag ended, update state
          const pos = meshRef.current.position;
          // Map ThreeJS to ENU: ENU X = Three +X, ENU Y = Three -Z
          onMove(pos.x, -pos.z);
        }
      };
      controls.addEventListener("dragging-changed", callback);
      return () => controls.removeEventListener("dragging-changed", callback);
    }
  }, [onMove, setOrbitEnabled]);

  const x = obs.xM;
  const y = baseElevationM + obs.heightM / 2;
  const z = -obs.yM;
  const meshGeometry = useMemo(() => {
    if (obs.kind !== "mesh") return null;
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(obs.triangles.length * 9);
    obs.triangles.forEach((triangle, triangleIndex) => {
      triangle.forEach((vertexIndex, cornerIndex) => {
        const vertex = obs.vertices[vertexIndex];
        const offset = triangleIndex * 9 + cornerIndex * 3;
        positions[offset] = vertex.x;
        positions[offset + 1] = vertex.z;
        positions[offset + 2] = -vertex.y;
      });
    });
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return geometry;
  }, [obs]);
  useEffect(() => () => meshGeometry?.dispose(), [meshGeometry]);

  const content = useMemo(() => {
    if (obs.kind === "mesh") {
      return (
        <mesh
          ref={(object) => { meshRef.current = object; }}
          geometry={meshGeometry ?? undefined}
          position={[x, baseElevationM, z]}
          rotation={[0, -degToRad(obs.rotationDeg), 0]}
          castShadow
          receiveShadow
          onClick={(event) => { event.stopPropagation(); onSelect(); }}
        >
          <meshStandardMaterial color={isSelected ? "#d0df37" : "#94a3b8"} roughness={0.72} side={THREE.DoubleSide} />
        </mesh>
      );
    }
    if (obs.kind === "building" || obs.kind === "wall" || obs.kind === "parapet" || obs.kind === "chimney") {
      const rotY = degToRad(obs.rotationDeg || 0);
      let color = "#d1d5db";
      if (obs.kind === "wall") color = "#9ca3af";
      if (obs.kind === "parapet") color = "#cbd5e1";
      if (obs.kind === "chimney") color = "#f87171";

      return (
        <Box
          ref={(object) => {
            meshRef.current = object;
          }}
          castShadow
          receiveShadow
          args={[obs.widthM || 1, obs.heightM, obs.depthM || 1]}
          position={[x, y, z]}
          rotation={[0, -rotY, 0]}
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
        >
          <meshStandardMaterial color={isSelected ? "#d0df37" : color} roughness={0.7} />
        </Box>
      );
    } else if (obs.kind === "tree") {
      return (
        <group
          ref={(object) => {
            meshRef.current = object;
          }}
          position={[x, baseElevationM, z]}
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
        >
          <Cylinder castShadow receiveShadow args={[0.2, 0.3, obs.heightM / 2]} position={[0, obs.heightM / 4, 0]}>
            <meshStandardMaterial color={isSelected ? "#d0df37" : "#8b4513"} />
          </Cylinder>
          <Cylinder castShadow receiveShadow args={[0, obs.diameterM! / 2, obs.heightM / 2]} position={[0, (obs.heightM * 3) / 4, 0]}>
            <meshStandardMaterial color={isSelected ? "#d0df37" : "#22c55e"} roughness={0.9} />
          </Cylinder>
        </group>
      );
    }
    return null;
  }, [baseElevationM, meshGeometry, obs, isSelected, x, y, z, onSelect]);

  if (!content) return null;

  if (isSelected) {
    return (
      <TransformControls ref={transformRef} mode="translate" showY={false}>
        {content}
      </TransformControls>
    );
  }

  return content;
}
