"use client";

import { EntityInspectorPanel } from "../inspector/EntityInspectorPanel.tsx";
import { WorldShell } from "./WorldShell.tsx";

export function WorldExperience() {
  return (
    <WorldShell
      renderSidePanel={(selected, onClose, onRevoked) => (
        <EntityInspectorPanel
          selected={selected}
          onClose={onClose}
          onRevoked={onRevoked}
        />
      )}
    />
  );
}
