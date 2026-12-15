import type { NavigationEntry } from "../../domain/navigation/navigation-history";

/** ContentRegion-owned snapshot of the active editor caret + document identity. */
export type NavigationSnapshotGetter = () => NavigationEntry | null;
