import {
  BackSide,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from "three";

const NOOP_RAYCAST = () => {};
const OUTLINE_FLAG = "__sgOutlineOverlay";

export interface HoverOutlineHandle {
  dispose: () => void;
}

/**
 * Attaches a crisp, unmistakable yellow border (`노란색 테두리`) to every visible
 * mesh inside `targetMeshes`:
 *  1) Sharp yellow `EdgesGeometry` perimeter & crease lines (works cleanly on thin/flat
 *     books, posters, flyers, calendars, and signboards as well as 3D furniture).
 *  2) Subtle BackSide inverted-hull yellow contour mesh (gives an outer silhouette halo
 *     around curved/organic props such as jars, cauldrons, bicycles, and dishes).
 *
 * All overlay objects disable raycasting so they never cause hover flicker, and
 * `dispose()` releases every geometry and material cleanly.
 */
export function attachYellowOutlineToMeshes(
  targetMeshes: readonly Mesh[],
  mode: "hover" | "selected",
): HoverOutlineHandle {
  const createdObjects: Array<{ parent: Object3D; child: Object3D }> = [];
  const disposableGeometries: BufferGeometry[] = [];
  const disposableMaterials: Array<LineBasicMaterial | MeshBasicMaterial> = [];

  if (targetMeshes.length === 0) {
    return { dispose: () => {} };
  }

  const edgeColor = mode === "selected" ? "#ffcf33" : "#ffe44d";
  const hullColor = mode === "selected" ? "#ffb81c" : "#ffd83d";

  const edgeMat = new LineBasicMaterial({
    color: edgeColor,
    toneMapped: false,
    transparent: true,
    opacity: 0.98,
    depthTest: true,
    depthWrite: false,
  });
  disposableMaterials.push(edgeMat);

  const hullMat = new MeshBasicMaterial({
    color: hullColor,
    side: BackSide,
    toneMapped: false,
    transparent: true,
    opacity: mode === "selected" ? 0.88 : 0.78,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  disposableMaterials.push(hullMat);

  const center = new Vector3();
  const size = new Vector3();

  for (const mesh of targetMeshes) {
    if (!mesh.visible || !mesh.geometry) continue;
    if ((mesh.userData as Record<string, unknown> | undefined)?.[OUTLINE_FLAG]) {
      continue;
    }

    // 1) Crisp yellow edge outline (covers boxes, books, flyers, signs, frames, props)
    try {
      const edgesGeom = new EdgesGeometry(mesh.geometry, 20);
      if (edgesGeom.attributes.position && edgesGeom.attributes.position.count > 0) {
        disposableGeometries.push(edgesGeom);
        const lines = new LineSegments(edgesGeom, edgeMat);
        lines.name = "__sg_yellow_outline_edges";
        lines.userData = { [OUTLINE_FLAG]: true };
        lines.raycast = NOOP_RAYCAST;
        lines.renderOrder = 22;
        lines.scale.setScalar(1.008);
        mesh.add(lines);
        createdObjects.push({ parent: mesh, child: lines });
      } else {
        edgesGeom.dispose();
      }
    } catch {
      // Skip exotic non-indexed geometry edge errors gracefully
    }

    // 2) BackSide silhouette hull scaled gently around the mesh's own geometry center
    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox();
    }
    const bbox = mesh.geometry.boundingBox;
    if (bbox && !bbox.isEmpty()) {
      bbox.getCenter(center);
      bbox.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z);
      // Avoid bloated hulls on degenerate zero-size geometry
      if (maxDim > 0.002) {
        const expandFactor = maxDim < 0.25 ? 1.055 : maxDim < 1.2 ? 1.032 : 1.018;
        const hull = new Mesh(mesh.geometry, hullMat);
        hull.name = "__sg_yellow_outline_hull";
        hull.userData = { [OUTLINE_FLAG]: true };
        hull.raycast = NOOP_RAYCAST;
        hull.renderOrder = 21;
        hull.scale.setScalar(expandFactor);
        hull.position.set(
          center.x * (1 - expandFactor),
          center.y * (1 - expandFactor),
          center.z * (1 - expandFactor),
        );
        mesh.add(hull);
        createdObjects.push({ parent: mesh, child: hull });
      }
    }
  }

  return {
    dispose: () => {
      for (const { parent, child } of createdObjects) {
        parent.remove(child);
      }
      for (const g of disposableGeometries) {
        g.dispose();
      }
      for (const m of disposableMaterials) {
        m.dispose();
      }
    },
  };
}

export function isOutlineOverlayObject(obj: Object3D | null | undefined): boolean {
  return Boolean(
    obj &&
      (obj.userData as Record<string, unknown> | undefined)?.[OUTLINE_FLAG],
  );
}
