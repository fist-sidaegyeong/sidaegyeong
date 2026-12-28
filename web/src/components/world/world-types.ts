import type { ResolvedGlbSelection } from "../../lib/id-validation.ts";
import type { WorldPlacementItem } from "../../types/sidaegyeong.ts";

export interface SelectedWorldObject {
  entity_id: string;
  placement_id: string;
  place_id: string | null;
  label_ko: string;
  scene_date: string;
  display_role: WorldPlacementItem["display_role"];
  clicked_node_name: string;
  resolved_via: ResolvedGlbSelection["resolved_via"];
}
